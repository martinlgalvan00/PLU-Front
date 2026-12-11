/**
 * stationDoorListPdf.js — PLU ARG
 *
 * Lista de respaldo del puesto de Seguridad (cuarta vía), si el sistema no
 * anda: un listado A4 que se imprime o se abre en el teléfono sin señal.
 *
 * Es un listado, no fichas (pedido del 11/12): una persona por renglón, con
 * casilla, número de orden, nombre, DNI, código, tipo, días y hora. El tipo
 * va sin la aclaración entre paréntesis y los días en su forma corta, así la
 * fila no se estira a tres renglones; quien ya entró sale tildado con la
 * hora en su columna. Ordenada por nombre con la letra como separador, el
 * encabezado de columnas repetido en cada hoja y texto real (se busca con la
 * lupa del lector de PDF).
 *
 * Los datos los arma el servidor (`GET /api/tickets/checkin/station/:slug/
 * door-list`): sólo habilitados de la zona del puesto, últimos cuatro del DNI,
 * sin mail ni teléfono. Cada descarga queda auditada.
 */
import { jsPDF } from 'jspdf'
import { apiGet } from '../lib/api.js'
import { argentinaDay } from '../lib/doorSheetMarks.js'
import { paperTypeLabel } from '../lib/paperTypeLabel.js'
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
// se toca con la birome. La hora queda al final, en blanco para anotarla.
const COLUMNS = Object.freeze([
  { key: 'check', width: 9 },
  { key: 'order', width: 9 },
  { key: 'name', width: 49 },
  { key: 'dni', width: 14 },
  { key: 'code', width: 18 },
  { key: 'type', width: 40 },
  { key: 'days', width: 26 },
  { key: 'time', width: 21 },
])
const CELL_PAD = 1.6
const BODY_SIZE = 9.5
const SMALL_SIZE = 8.5
const ROW_MIN = 6.4
const BAND_HEIGHT = 5.4
const HEADER_HEIGHT = 6.6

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

/** Nombre corto de una jornada: su etiqueta ("Día 1") o la fecha. */
function dayShort(day) {
  if (!day) return ''
  if (day.label) return day.label
  const date = String(day.date ?? '').slice(0, 10)
  return date ? `${date.slice(8, 10)}/${date.slice(5, 7)}` : ''
}

function dayAt(iso, days) {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  const key = argentinaDay(date)
  return days.find((day) => String(day.date ?? '').slice(0, 10) === key) ?? { date: key }
}

/**
 * Días en una línea para la columna: "Todos los días", "1 día: Día 1",
 * "Día 2". Es por qué días abre la puerta, no cuándo compite: la credencial
 * del competidor abre todos los días del torneo (doorSheet), y "Compite
 * Día 2" en esta columna se leía como "sólo entra el Día 2". El día de
 * competencia va en el tipo. La versión larga (con fecha) sigue en `days`.
 */
export function shortDaysText(row, days, t) {
  const access = row.access ?? { mode: 'all' }
  if (access.mode === 'days') {
    const ids = new Set(access.dayIds ?? [])
    const chosen = days.filter((day) => ids.has(day.id)).sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    if (chosen.length && chosen.length < days.length) return chosen.map(dayShort).join(', ')
    // Días que no están en el evento: en papel, el lado seguro es consultar.
    if (!chosen.length && ids.size) return t('securityGate.station.list.daysShort.unknown')
    return t('securityGate.station.list.daysShort.all')
  }
  if (access.mode === 'one_day') {
    return access.lockedAt
      ? t('securityGate.station.list.daysShort.oneLocked', { day: dayShort(dayAt(access.lockedAt, days)) })
      : t('securityGate.station.list.daysShort.oneOpen')
  }
  if (access.mode === 'window') return t('securityGate.station.list.daysShort.window')
  return t('securityGate.station.list.daysShort.all')
}

/**
 * Tipo para la columna: sin el paréntesis y, si viene todo en mayúsculas
 * ("PÚBLICO GENERAL 2 DÍAS"), en minúscula con la inicial en mayúscula. En
 * mayúsculas ocupaba dos renglones y gritaba más que el nombre.
 */
export function listTypeLabel(label) {
  const short = paperTypeLabel(label)
  if (short !== short.toLocaleUpperCase('es') || !/\p{L}/u.test(short)) return short
  const lower = short.toLocaleLowerCase('es')
  return lower.charAt(0).toLocaleUpperCase('es') + lower.slice(1)
}

/**
 * Hora del ingreso previo. En un torneo de varias jornadas va siempre con el
 * día ("Día 1 10:05"): la lista se baja la noche anterior y un "10:05" a
 * secas el domingo se leía como "ya entró hoy".
 */
function enteredTime(at, days, locale) {
  if (!at) return ''
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return ''
  const time = formatScheduleTime(at, locale)
  if (days.length <= 1) return time
  return `${dayShort(dayAt(at, days))} ${time}`
}

/**
 * ¿El ingreso previo ya gastó la credencial? La tilda si no le queda ningún
 * día habilitado después del día en que entró: la app no deja volver a
 * entrar el mismo día, así que lo único que puede pasar es entrar otro día
 * posterior. Cubre la entrada de 1 día (se gasta al entrar), el evento de
 * una jornada, el pase de 2 días o el competidor que entró el último día, y
 * una entrada de días puntuales. Un pase que todavía tiene días por delante
 * queda con la casilla libre: la hora impresa dice qué día entró. Con
 * vigencia por ventana no se sabe: no se tilda.
 */
function entryUsesCredential(row, days) {
  if (!row.entered) return false
  const access = row.access ?? { mode: 'all' }
  // Estas dos no dependen de la hora: un ingreso sin hora también la gasta.
  if (row.kind === 'ticket' && access.mode === 'one_day') return true
  if (days.length <= 1 && !(row.kind === 'ticket' && access.mode === 'window')) return true
  if (row.kind === 'ticket' && access.mode === 'window') return false
  const at = new Date(row.entered.at ?? '')
  // Sin hora no se sabe qué día entró: queda libre (la app decide).
  if (Number.isNaN(at.getTime())) return false
  const ids = new Set(access.dayIds ?? [])
  const allowed =
    row.kind === 'ticket' && access.mode === 'days' ? days.filter((day) => ids.has(day.id)) : days
  const entryDay = argentinaDay(at)
  return !allowed.some((day) => String(day.date ?? '').slice(0, 10) > entryDay)
}

/**
 * Renglones del PDF, ya traducidos y ordenados por nombre. Pura: es lo que
 * se testea.
 * `detail` junta tipo, días y DNI en una línea (lo que se lee de corrido);
 * `typeShort`, `daysShort`, `dni`, `code` y `time` son las columnas del
 * listado.
 * `checked` dice si la casilla sale tildada: sólo cuando ese ingreso ya gastó
 * la credencial (ver `entryUsesCredential`).
 * @returns {Array<{ order: number, letter: string, name: string, code: string, detail: string,
 *   entered: string, type: string, typeShort: string, days: string, daysShort: string, dni: string,
 *   enteredShort: string, time: string, hasEntered: boolean, checked: boolean }>}
 */
export function stationDoorListRows(data, { locale = 'es', t }) {
  const days = data?.days ?? []
  const sorted = [...(data?.rows ?? [])].sort((left, right) =>
    String(left.name ?? '').localeCompare(String(right.name ?? ''), 'es', { sensitivity: 'base' }),
  )
  return sorted.map((row, index) => {
    const competitor = row.kind === 'registration'
    const type = competitor ? t('securityGate.station.list.competitor') : row.typeName || ''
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
      order: index + 1,
      letter: listLetter(row.name),
      name: row.name || t('securityGate.station.unnamed'),
      // El servidor ya lo manda recortado; esto cubre una respuesta vieja.
      code: maskGateCode(row.gateCode),
      detail,
      entered,
      type,
      typeShort:
        competitor && row.competesDay
          ? t('securityGate.station.list.competitorOn', { day: dayShort(row.competesDay) })
          : listTypeLabel(type),
      days: dayText,
      daysShort: shortDaysText(row, days, t),
      dni: row.documentLast4 ? t('securityGate.station.list.dniShort', { last4: row.documentLast4 }) : '',
      enteredShort: row.entered ? t('securityGate.station.list.enteredShort', { when, gate }) : '',
      time: row.entered ? enteredTime(at, days, locale) : '',
      hasEntered: Boolean(row.entered),
      checked: entryUsesCredential(row, days),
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
  const eventName = data?.event?.title || data?.event?.slug || ''
  const lineHeight = (size) => size * 0.4
  const column = Object.fromEntries(
    COLUMNS.map((item, index) => [
      item.key,
      { ...item, x: left + COLUMNS.slice(0, index).reduce((sum, previous) => sum + previous.width, 0) },
    ]),
  )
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
    eventName,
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
    pdf.setFillColor(INK).rect(left, y, width, HEADER_HEIGHT, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(8.5).setTextColor('#ffffff')
    for (const item of COLUMNS) {
      const label = t(`securityGate.station.list.columns.${item.key}`)
      const { x } = column[item.key]
      if (item.key === 'check' || item.key === 'order') {
        pdf.text(label, x + item.width / 2, y + 4.4, { align: 'center' })
      } else pdf.text(label, x + CELL_PAD, y + 4.4)
    }
    y += HEADER_HEIGHT
  }
  // Las hojas siguientes repiten de qué lista son: una hoja suelta impresa
  // tiene que decir de qué evento es sin buscar la primera.
  const newPage = () => {
    pdf.addPage('a4', 'portrait')
    y = PAGE.margin
    pdf.setFont('helvetica', 'bold').setFontSize(9).setTextColor(MUTED)
    pdf.text(
      t('securityGate.station.list.continued', { title: t('securityGate.station.list.title'), event: eventName }),
      left,
      (y += 3.5),
    )
    y += 2.5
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
      name: fit(row.name, BODY_SIZE, 'bold', column.name.width - CELL_PAD * 2),
      type: fit(row.typeShort, SMALL_SIZE, 'normal', column.type.width - CELL_PAD * 2),
      days: fit(row.daysShort, SMALL_SIZE, 'normal', column.days.width - CELL_PAD * 2),
    }
    const lines = Math.max(cells.name.length, cells.type.length, cells.days.length)
    const height = Math.max(ROW_MIN, ROW_MIN + (lines - 1) * lineHeight(BODY_SIZE + 2))
    const opensLetter = row.letter !== letter
    const drawBand = (label) => {
      stripe = false
      pdf.setFillColor(BAND).rect(left, y, width, BAND_HEIGHT, 'F')
      pdf.setFont('helvetica', 'bold').setFontSize(9.5).setTextColor(INK)
      pdf.text(label, left + CELL_PAD, y + 3.9)
      y += BAND_HEIGHT
    }
    if (y + BAND_HEIGHT * Number(opensLetter) + height > bottom) {
      newPage()
      // Una hoja que arranca en medio de una letra la repite: hojeando el
      // papel se sabe en qué letra se está.
      if (!opensLetter) drawBand(t('securityGate.station.list.letterContinued', { letter }))
    }
    if (opensLetter) {
      letter = row.letter
      drawBand(letter)
    }
    if (stripe) pdf.setFillColor(ZEBRA).rect(left, y, width, height, 'F')
    stripe = !stripe

    const baseline = y + 4.4
    // Casilla para marcar con birome; si ya entró, va tildada.
    const box = 3.8
    const boxX = column.check.x + (column.check.width - box) / 2
    const boxY = y + (ROW_MIN - box) / 2
    pdf.setDrawColor(MUTED).setLineWidth(0.3).rect(boxX, boxY, box, box)
    if (row.checked) {
      pdf.setDrawColor(ENTERED).setLineWidth(0.6)
      pdf.line(boxX + 0.8, boxY + 2, boxX + 1.6, boxY + 2.9)
      pdf.line(boxX + 1.6, boxY + 2.9, boxX + 3.1, boxY + 0.9)
    }

    pdf.setFont('helvetica', 'normal').setFontSize(SMALL_SIZE).setTextColor(MUTED)
    pdf.text(String(row.order), column.order.x + column.order.width / 2, baseline, { align: 'center' })

    pdf.setFont('helvetica', 'bold').setFontSize(BODY_SIZE).setTextColor(INK)
    cells.name.forEach((text, index) =>
      pdf.text(text, column.name.x + CELL_PAD, baseline + index * lineHeight(BODY_SIZE + 2)),
    )
    if (row.dni) pdf.text(row.dni, column.dni.x + CELL_PAD, baseline)
    if (row.code) {
      pdf.setFont('courier', 'bold').setFontSize(BODY_SIZE - 0.5)
      pdf.text(row.code, column.code.x + CELL_PAD, baseline)
    }
    pdf.setFont('helvetica', 'normal').setFontSize(SMALL_SIZE).setTextColor(MUTED)
    cells.type.forEach((text, index) =>
      pdf.text(text, column.type.x + CELL_PAD, baseline + index * lineHeight(BODY_SIZE + 2)),
    )
    cells.days.forEach((text, index) =>
      pdf.text(text, column.days.x + CELL_PAD, baseline + index * lineHeight(BODY_SIZE + 2)),
    )
    if (row.time) {
      pdf.setFont('helvetica', 'bold').setFontSize(SMALL_SIZE).setTextColor(row.checked ? ENTERED : MUTED)
      pdf.text(row.time, column.time.x + CELL_PAD, baseline)
    }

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
