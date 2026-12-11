/**
 * stationDoorListPdf.js — PLU ARG
 *
 * Lista de respaldo del puesto de Seguridad (cuarta vía), si el sistema no
 * anda: un listado A4 que se imprime o se abre en el teléfono sin señal. Una
 * persona por renglón con casilla para marcar quién entró, ordenada por
 * nombre con la letra como separador, el encabezado de columnas repetido en
 * cada hoja y texto real (se busca con la lupa del lector de PDF).
 *
 * Los datos los arma el servidor (`GET /api/tickets/checkin/station/:slug/
 * door-list`): sólo habilitados de la zona del puesto, últimos cuatro del DNI,
 * sin mail ni teléfono. Cada descarga queda auditada.
 */
import { jsPDF } from 'jspdf'
import { apiGet } from '../lib/api.js'
import { maskGateCode } from '../lib/ticketGateCode.js'
import { formatScheduleTime } from '../lib/eventSchedule.js'
import { daysText, instantDayText } from './doorSheetExport.js'
import { downloadBlob } from './exportService.js'

// A4 vertical: se imprime tal cual y en el teléfono se lee con un pellizco.
const PAGE = Object.freeze({ width: 210, height: 297, margin: 12 })
const INK = '#16202b'
const MUTED = '#4a5868'
const RULE = '#d5dbe3'
const ZEBRA = '#f4f6f9'
const BAND = '#e6ebf1'
const ENTERED = '#8a4b00'
// Columnas en mm (suman el ancho útil, 186). La casilla va primero: es lo que
// se toca con la birome.
const COLUMNS = Object.freeze([
  { key: 'check', width: 11 },
  { key: 'name', width: 62 },
  { key: 'dni', width: 15 },
  { key: 'code', width: 20 },
  { key: 'type', width: 36 },
  { key: 'days', width: 42 },
])
const CELL_PAD = 1.6
const BODY_SIZE = 9.5
const SMALL_SIZE = 8

export function fetchStationDoorList(eventSlug) {
  return apiGet(`/api/tickets/checkin/station/${encodeURIComponent(eventSlug)}/door-list`)
}

/** Letra del separador: la inicial sin tilde, o # si no empieza con letra. */
export function listLetter(name) {
  const first = String(name ?? '')
    .trim()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .charAt(0)
    .toUpperCase()
  return /[A-Z]/.test(first) ? first : '#'
}

/**
 * Renglones del PDF, ya traducidos. Pura: es lo que se testea.
 * `detail` junta tipo, días y DNI en una línea (lo que se lee de corrido);
 * `type`, `days`, `dni` y `enteredShort` son las columnas del listado.
 * @returns {Array<{ letter: string, name: string, code: string, detail: string, entered: string,
 *   type: string, days: string, dni: string, enteredShort: string, hasEntered: boolean }>}
 */
export function stationDoorListRows(data, { locale = 'es', t }) {
  const days = data?.days ?? []
  return (data?.rows ?? []).map((row) => {
    const type = row.kind === 'registration' ? t('securityGate.station.list.competitor') : row.typeName || ''
    const dayText = daysText(row, days, locale, t)
    const detail = [
      type,
      dayText,
      row.documentLast4 ? t('securityGate.station.list.dni', { last4: row.documentLast4 }) : '',
    ]
      .filter(Boolean)
      .join(' · ')
    const at = row.entered?.at ?? null
    const when = [instantDayText(at, days, locale), formatScheduleTime(at, locale)].filter(Boolean).join(' ')
    const gate = row.entered?.gate || '—'
    const entered = row.entered ? t('securityGate.station.list.entered', { when, gate }) : ''
    return {
      letter: listLetter(row.name),
      name: row.name || t('securityGate.station.unnamed'),
      // El servidor ya lo manda recortado; esto cubre una respuesta vieja.
      code: maskGateCode(row.gateCode),
      detail,
      entered,
      type,
      days: dayText,
      dni: row.documentLast4 ? t('securityGate.station.list.dniShort', { last4: row.documentLast4 }) : '',
      enteredShort: row.entered ? t('securityGate.station.list.enteredShort', { when, gate }) : '',
      hasEntered: Boolean(row.entered),
    }
  })
}

function generatedText(iso, locale) {
  const date = new Date(iso ?? Date.now())
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(date)
}

export function stationDoorListFileName(eventSlug, now = new Date()) {
  const stamp = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(now)
    .replace(/[^0-9]/g, '')
  return `lista-puerta-${eventSlug}-${stamp}.pdf`
}

/** Arma el PDF. Devuelve el documento de jsPDF (el test lo lee sin bajarlo). */
export function buildStationDoorListPdf(data, { locale = 'es', t, compress = true }) {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress })
  const left = PAGE.margin
  const right = PAGE.width - PAGE.margin
  const width = right - left
  const bottom = PAGE.height - PAGE.margin - 6
  const rows = stationDoorListRows(data, { locale, t })
  const enteredCount = rows.filter((row) => row.hasEntered).length
  const lineHeight = (size) => size * 0.4
  let y = PAGE.margin

  const fit = (text, size, style, maxWidth) => {
    pdf.setFont('helvetica', style).setFontSize(size)
    return pdf.splitTextToSize(String(text ?? ''), maxWidth)
  }

  // Encabezado: qué lista es, de qué puesto, cuándo se generó y cómo se usa.
  pdf.setTextColor(INK).setFont('helvetica', 'bold').setFontSize(17)
  pdf.text(t('securityGate.station.list.title'), left, (y += 6))
  pdf.setFont('helvetica', 'normal').setFontSize(10).setTextColor(MUTED)
  const intro = [
    data?.event?.title || data?.event?.slug || '',
    data?.zoneName ? t('securityGate.station.list.zone', { zone: data.zoneName }) : '',
    t(`securityGate.station.list.${rows.length === 1 ? 'summaryOne' : 'summary'}`, {
      count: rows.length,
      entered: enteredCount,
    }),
  ].filter(Boolean)
  pdf.text(intro.join('  ·  '), left, (y += 5.5))
  pdf.text(
    t('securityGate.station.list.generatedAt', { when: generatedText(data?.generatedAt, locale) }),
    right,
    PAGE.margin + 6,
    { align: 'right' },
  )
  y += 2
  pdf.setFontSize(8.5).setTextColor(INK)
  for (const key of ['howTo1', 'howTo2', 'howTo3']) {
    for (const [index, text] of fit(`• ${t(`securityGate.station.list.${key}`)}`, 8.5, 'normal', width).entries()) {
      pdf.text(index === 0 ? text : `   ${text}`, left, (y += 3.9))
    }
  }
  pdf.setFont('helvetica', 'bold').setFontSize(8.5).setTextColor(MUTED)
  pdf.text(t('securityGate.station.list.private'), left, (y += 4.6))
  y += 4

  const header = () => {
    pdf.setFillColor(INK).rect(left, y, width, 7, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(8.5).setTextColor('#ffffff')
    let x = left
    for (const column of COLUMNS) {
      const label = t(`securityGate.station.list.columns.${column.key}`)
      if (column.key === 'check') pdf.text(label, x + column.width / 2, y + 4.7, { align: 'center' })
      else pdf.text(label, x + CELL_PAD, y + 4.7)
      x += column.width
    }
    y += 7
  }
  const newPage = () => {
    pdf.addPage('a4', 'portrait')
    y = PAGE.margin
    header()
  }

  if (rows.length === 0) {
    pdf.setFont('helvetica', 'normal').setFontSize(11).setTextColor(INK)
    pdf.text(t('securityGate.station.list.empty'), left, (y += 6))
  } else {
    header()
  }

  let letter = null
  let stripe = false
  for (const row of rows) {
    const cells = {
      name: fit(row.name, BODY_SIZE, 'bold', COLUMNS[1].width - CELL_PAD * 2),
      entered: row.enteredShort ? fit(row.enteredShort, SMALL_SIZE, 'bold', COLUMNS[1].width - CELL_PAD * 2) : [],
      type: fit(row.type, SMALL_SIZE + 0.5, 'normal', COLUMNS[4].width - CELL_PAD * 2),
      days: fit(row.days, SMALL_SIZE + 0.5, 'normal', COLUMNS[5].width - CELL_PAD * 2),
    }
    const nameBlock = cells.name.length * lineHeight(BODY_SIZE + 2) + cells.entered.length * lineHeight(SMALL_SIZE + 2)
    const sideBlock = Math.max(cells.type.length, cells.days.length) * lineHeight(SMALL_SIZE + 2.5)
    const height = Math.max(7.4, Math.max(nameBlock, sideBlock) + 3.2)
    const band = row.letter !== letter ? 6 : 0
    if (y + band + height > bottom) newPage()
    if (band) {
      letter = row.letter
      stripe = false
      pdf.setFillColor(BAND).rect(left, y, width, band, 'F')
      pdf.setFont('helvetica', 'bold').setFontSize(10).setTextColor(INK)
      pdf.text(letter, left + CELL_PAD, y + 4.3)
      y += band
    }
    if (stripe) pdf.setFillColor(ZEBRA).rect(left, y, width, height, 'F')
    stripe = !stripe

    const top = y + 2.2
    let x = left
    // Casilla para marcar con birome; si ya entró, va tildada.
    const box = 4.2
    const boxX = x + (COLUMNS[0].width - box) / 2
    const boxY = top + 0.2
    pdf.setDrawColor(MUTED).setLineWidth(0.3).rect(boxX, boxY, box, box)
    if (row.hasEntered) {
      pdf.setDrawColor(ENTERED).setLineWidth(0.6)
      pdf.line(boxX + 0.9, boxY + 2.2, boxX + 1.8, boxY + 3.2)
      pdf.line(boxX + 1.8, boxY + 3.2, boxX + 3.4, boxY + 1)
    }
    x += COLUMNS[0].width

    let lineY = top + lineHeight(BODY_SIZE) + 0.2
    pdf.setFont('helvetica', 'bold').setFontSize(BODY_SIZE).setTextColor(INK)
    for (const text of cells.name) {
      pdf.text(text, x + CELL_PAD, lineY)
      lineY += lineHeight(BODY_SIZE + 2)
    }
    if (cells.entered.length) {
      pdf.setFont('helvetica', 'bold').setFontSize(SMALL_SIZE).setTextColor(ENTERED)
      for (const text of cells.entered) {
        pdf.text(text, x + CELL_PAD, lineY - 0.3)
        lineY += lineHeight(SMALL_SIZE + 2)
      }
    }
    x += COLUMNS[1].width

    const firstLine = top + lineHeight(BODY_SIZE) + 0.2
    pdf.setFont('helvetica', 'bold').setFontSize(BODY_SIZE).setTextColor(INK)
    if (row.dni) pdf.text(row.dni, x + CELL_PAD, firstLine)
    x += COLUMNS[2].width
    if (row.code) {
      pdf.setFont('courier', 'bold').setFontSize(BODY_SIZE)
      pdf.text(row.code, x + CELL_PAD, firstLine)
    }
    x += COLUMNS[3].width
    pdf.setFont('helvetica', 'normal').setFontSize(SMALL_SIZE + 0.5).setTextColor(MUTED)
    for (const [index, text] of cells.type.entries()) pdf.text(text, x + CELL_PAD, firstLine + index * lineHeight(SMALL_SIZE + 2.5))
    x += COLUMNS[4].width
    for (const [index, text] of cells.days.entries()) pdf.text(text, x + CELL_PAD, firstLine + index * lineHeight(SMALL_SIZE + 2.5))

    y += height
    pdf.setDrawColor(RULE).setLineWidth(0.15).line(left, y, right, y)
  }

  const pages = pdf.getNumberOfPages()
  const footer = t('securityGate.station.list.footer', { when: generatedText(data?.generatedAt, locale) })
  for (let page = 1; page <= pages; page += 1) {
    pdf.setPage(page).setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(MUTED)
    pdf.text(footer, left, PAGE.height - PAGE.margin)
    pdf.text(`${page}/${pages}`, right, PAGE.height - PAGE.margin, { align: 'right' })
  }
  return pdf
}

/** Baja la lista y guarda el PDF. Devuelve cuántas personas trae. */
export async function downloadStationDoorList(eventSlug, { locale = 'es', t, now = new Date() }) {
  const data = await fetchStationDoorList(eventSlug)
  const pdf = buildStationDoorListPdf(data, { locale, t })
  downloadBlob(pdf.output('blob'), stationDoorListFileName(eventSlug, now))
  return data?.rows?.length ?? 0
}
