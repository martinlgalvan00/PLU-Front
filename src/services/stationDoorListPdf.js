/**
 * stationDoorListPdf.js — PLU ARG
 *
 * Lista de respaldo del puesto de Seguridad (cuarta vía): un PDF pensado para
 * leerse en el teléfono, sin conexión, si el sistema no anda. Una persona por
 * renglón, letra grande, ordenada por nombre con la letra como separador, y
 * texto real (se busca con la lupa del lector de PDF).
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

// Página angosta (proporción de teléfono): se lee sin hacer zoom.
const PAGE = Object.freeze({ width: 90, height: 190, margin: 6 })
const INK = '#16202b'
const MUTED = '#4a5868'
const RULE = '#d5dbe3'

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
 * @returns {Array<{ letter: string, name: string, code: string, detail: string, entered: string }>}
 */
export function stationDoorListRows(data, { locale = 'es', t }) {
  const days = data?.days ?? []
  return (data?.rows ?? []).map((row) => {
    const type = row.kind === 'registration' ? t('securityGate.station.list.competitor') : row.typeName || ''
    const detail = [
      type,
      daysText(row, days, locale, t),
      row.documentLast4 ? t('securityGate.station.list.dni', { last4: row.documentLast4 }) : '',
    ]
      .filter(Boolean)
      .join(' · ')
    const at = row.entered?.at ?? null
    const entered = row.entered
      ? t('securityGate.station.list.entered', {
          when: [instantDayText(at, days, locale), formatScheduleTime(at, locale)].filter(Boolean).join(' '),
          gate: row.entered.gate || '—',
        })
      : ''
    return {
      letter: listLetter(row.name),
      name: row.name || t('securityGate.station.unnamed'),
      // El servidor ya lo manda recortado; esto cubre una respuesta vieja.
      code: maskGateCode(row.gateCode),
      detail,
      entered,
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
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [PAGE.width, PAGE.height], compress })
  const width = PAGE.width - PAGE.margin * 2
  const bottom = PAGE.height - PAGE.margin - 5
  const rows = stationDoorListRows(data, { locale, t })
  let y = PAGE.margin

  const lines = (text, size, style = 'normal', maxWidth = width) => {
    pdf.setFont('helvetica', style).setFontSize(size)
    return pdf.splitTextToSize(String(text), maxWidth)
  }
  const lineHeight = (size) => size * 0.42

  // Portada: evento, puerta, cuándo se generó y cómo se usa.
  pdf.setTextColor(INK)
  for (const text of lines(t('securityGate.station.list.title'), 15, 'bold')) {
    pdf.text(text, PAGE.margin, (y += lineHeight(15)))
  }
  pdf.setTextColor(MUTED)
  const intro = [
    data?.event?.title || data?.event?.slug || '',
    data?.zoneName ? t('securityGate.station.list.zone', { zone: data.zoneName }) : '',
    t('securityGate.station.list.generated', { when: generatedText(data?.generatedAt, locale), count: rows.length }),
  ].filter(Boolean)
  for (const paragraph of intro) {
    for (const text of lines(paragraph, 9)) pdf.text(text, PAGE.margin, (y += lineHeight(9) + 0.6))
  }
  y += 2
  pdf.setTextColor(INK)
  for (const paragraph of ['howTo1', 'howTo2', 'howTo3'].map((key) => t(`securityGate.station.list.${key}`))) {
    for (const [index, text] of lines(`• ${paragraph}`, 9, 'normal', width - 2).entries()) {
      pdf.text(index === 0 ? text : `  ${text}`, PAGE.margin, (y += lineHeight(9) + 0.6))
    }
  }
  pdf.setTextColor(MUTED)
  for (const text of lines(t('securityGate.station.list.private'), 8, 'bold')) {
    pdf.text(text, PAGE.margin, (y += lineHeight(8) + 1.2))
  }
  y += 3

  if (rows.length === 0) {
    pdf.setTextColor(INK)
    for (const text of lines(t('securityGate.station.list.empty'), 11)) pdf.text(text, PAGE.margin, (y += lineHeight(11) + 1))
  }

  let letter = null
  for (const row of rows) {
    const nameLines = lines(row.name, 12, 'bold', width - 22)
    const detailLines = lines(row.detail, 9)
    const enteredLines = row.entered ? lines(row.entered, 9, 'bold') : []
    const height =
      nameLines.length * lineHeight(12) +
      (detailLines.length + enteredLines.length) * (lineHeight(9) + 0.6) +
      4.5 +
      (row.letter !== letter ? 9 : 0)
    if (y + height > bottom) {
      pdf.addPage([PAGE.width, PAGE.height], 'portrait')
      y = PAGE.margin
    }
    if (row.letter !== letter) {
      letter = row.letter
      y += 3
      pdf.setFillColor('#eef1f5').rect(PAGE.margin, y, width, 6.5, 'F')
      pdf.setFont('helvetica', 'bold').setFontSize(12).setTextColor(INK)
      pdf.text(letter, PAGE.margin + 2, y + 4.8)
      y += 6.5
    }
    const top = y
    pdf.setFont('helvetica', 'bold').setFontSize(12).setTextColor(INK)
    for (const text of nameLines) pdf.text(text, PAGE.margin, (y += lineHeight(12) + 0.8))
    if (row.code) {
      pdf.setFont('courier', 'bold').setFontSize(11).setTextColor(INK)
      pdf.text(row.code, PAGE.width - PAGE.margin, top + lineHeight(12) + 0.8, { align: 'right' })
    }
    pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor(MUTED)
    for (const text of detailLines) pdf.text(text, PAGE.margin, (y += lineHeight(9) + 0.6))
    if (enteredLines.length) {
      pdf.setFont('helvetica', 'bold').setTextColor('#8a4b00')
      for (const text of enteredLines) pdf.text(text, PAGE.margin, (y += lineHeight(9) + 0.6))
    }
    y += 2
    pdf.setDrawColor(RULE).setLineWidth(0.2).line(PAGE.margin, y, PAGE.width - PAGE.margin, y)
    y += 0.5
  }

  const pages = pdf.getNumberOfPages()
  const footer = t('securityGate.station.list.footer', { when: generatedText(data?.generatedAt, locale) })
  for (let page = 1; page <= pages; page += 1) {
    pdf.setPage(page).setFont('helvetica', 'normal').setFontSize(7).setTextColor(MUTED)
    pdf.text(footer, PAGE.margin, PAGE.height - PAGE.margin)
    pdf.text(`${page}/${pages}`, PAGE.width - PAGE.margin, PAGE.height - PAGE.margin, { align: 'right' })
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
