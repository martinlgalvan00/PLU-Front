/**
 * doorSheetExport.js — PLU ARG
 *
 * Planilla de puerta completa (plan B, Nivel 3): todos los que pueden entrar
 * al evento —competidores y cada entrada— en un Excel para llevar a mano si el
 * sistema no anda, y la vuelta: el mismo Excel marcado se lee y se envía por
 * `POST /api/tickets/checkin/paper`, el camino que ya aplica la regla de
 * ingreso y no pisa choques.
 *
 * Como el padrón de competidores (doorRosterExport.js), se define UNA tabla y
 * de ella salen Excel y PDF. Los datos los arma el servidor
 * (`GET /api/events/:slug/door-sheet`), que audita cada descarga: lleva DNI
 * completo.
 */
import { apiGet } from '../lib/api.js'
import { formatScheduleDate, formatScheduleTime } from '../lib/eventSchedule.js'
import { DOOR_SHEET_MARKER, argentinaDay, chunkEntries } from '../lib/doorSheetMarks.js'
import { getStatusMeta } from '../lib/status.js'
import { downloadBlob } from './exportService.js'
import { digitizePaperSheet } from './ticketApi.js'

/**
 * Columnas: clave, etiqueta i18n, peso en el PDF y ancho en Excel. Las de
 * `mark` van vacías y con fondo: son las que se completan a mano, y la vuelta
 * las reconoce por su encabezado (lib/doorSheetMarks.js).
 */
export const DOOR_SHEET_COLUMNS = Object.freeze([
  { key: 'name', label: 'admin.doorSheet.col.name', pdf: 44, xlsx: 32 },
  { key: 'document', label: 'admin.doorSheet.col.document', pdf: 19, xlsx: 13 },
  { key: 'type', label: 'admin.doorSheet.col.type', pdf: 26, xlsx: 22 },
  { key: 'days', label: 'admin.doorSheet.col.days', pdf: 32, xlsx: 30 },
  { key: 'status', label: 'admin.doorSheet.col.status', pdf: 18, xlsx: 16 },
  { key: 'gateCode', label: 'admin.doorSheet.col.gateCode', pdf: 17, xlsx: 13 },
  { key: 'ref', label: 'admin.doorSheet.col.ref', pdf: 22, xlsx: 18 },
  { key: 'checkIns', label: 'admin.doorSheet.col.checkIns', pdf: 34, xlsx: 34 },
  { key: 'mark', label: 'admin.doorSheet.col.mark', pdf: 12, xlsx: 10, mark: true },
  { key: 'time', label: 'admin.doorSheet.col.time', pdf: 12, xlsx: 9, mark: true },
  { key: 'initials', label: 'admin.doorSheet.col.initials', pdf: 13, xlsx: 10, mark: true },
  { key: 'note', label: 'admin.doorSheet.col.note', pdf: 28, xlsx: 28, mark: true },
])

export async function fetchDoorSheet(eventSlug, format) {
  const query = format ? `?format=${encodeURIComponent(format)}` : ''
  return apiGet(`/api/events/${encodeURIComponent(eventSlug)}/door-sheet${query}`)
}

function eventDayText(day, locale) {
  if (!day) return ''
  const date = formatScheduleDate({ dayDate: day.date }, locale)
  return [day.label, date].filter(Boolean).join(' · ')
}

/** Día de un instante, con el nombre del día del evento si coincide. */
export function instantDayText(iso, days, locale) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const key = argentinaDay(date)
  const eventDay = days.find((day) => String(day.date ?? '').slice(0, 10) === key)
  return eventDay ? eventDayText(eventDay, locale) : formatScheduleDate({ dayDate: key }, locale)
}

export function daysText(row, days, locale, t) {
  const access = row.access ?? { mode: 'all' }
  let text
  if (access.mode === 'days') {
    const byId = new Map(days.map((day) => [day.id, day]))
    text = access.dayIds
      .map((id) => byId.get(id))
      .filter(Boolean)
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      .map((day) => eventDayText(day, locale))
      .join(', ')
  } else if (access.mode === 'one_day') {
    text = access.lockedAt
      ? t('admin.doorSheet.oneDayLocked', { day: instantDayText(access.lockedAt, days, locale) })
      : t('admin.doorSheet.oneDayOpen')
  } else if (access.mode === 'window') {
    text = t('admin.doorSheet.daysWindow')
  } else {
    text = t('admin.doorSheet.daysAll')
  }
  if (row.kind === 'registration' && row.competesDay) {
    return `${text} · ${t('admin.doorSheet.competes', { day: eventDayText(row.competesDay, locale) })}`
  }
  return text || t('admin.doorSheet.daysAll')
}

function checkInsText(entries = [], days, locale) {
  return entries
    .map((entry) =>
      [
        [instantDayText(entry.at, days, locale), formatScheduleTime(entry.at, locale)]
          .filter(Boolean)
          .join(' '),
        entry.gate,
      ]
        .filter(Boolean)
        .join(' · '),
    )
    .join('; ')
}

/** Filas listas para Excel o PDF: un objeto por persona, una clave por columna. */
export function buildDoorSheetRows({ rows = [], days = [], locale = 'es', t }) {
  return rows.map((row) => ({
    name: row.name ?? '',
    document: row.documentId ?? '',
    type:
      row.kind === 'registration'
        ? t('admin.doorSheet.competitor')
        : row.typeName || t('admin.doorSheet.ticket'),
    days: daysText(row, days, locale, t),
    status: row.status ? getStatusMeta(row.status, t).label : '',
    gateCode: row.gateCode ?? '',
    ref: row.ref ?? '',
    checkIns: checkInsText(row.checkIns, days, locale),
    mark: '',
    time: '',
    initials: '',
    note: '',
  }))
}

function slugPart(value, { upper = false } = {}) {
  const slug =
    String(value ?? '')
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, '-')
      .replaceAll(/^-|-$/g, '') || 'evento'
  return upper ? slug.toUpperCase() : slug
}

function stamp(now) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Argentina/Buenos_Aires',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  )
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}${parts.minute}` }
}

/**
 * Número de la planilla. Va escrito en el Excel y vuelve con él: el servidor
 * lo usa como puerta del ingreso ("Planilla PADRON-…") y para que reenviar la
 * misma planilla no duplique nada.
 */
export function doorSheetReference(eventSlug, now = new Date()) {
  const { day, time } = stamp(now)
  return `PADRON-${slugPart(eventSlug, { upper: true }).slice(0, 40)}-${day.replaceAll('-', '')}${time}`
}

export function doorSheetFileName(eventSlug, extension, now = new Date()) {
  const { day, time } = stamp(now)
  return `planilla-puerta-${slugPart(eventSlug)}-${day}-${time}.${extension}`
}

const HEADER_STYLE = {
  fontWeight: 'bold',
  color: '#ffffff',
  backgroundColor: '#222c37',
  borderColor: '#222c37',
}
const MARK_HEADER_STYLE = {
  fontWeight: 'bold',
  color: '#222c37',
  backgroundColor: '#f2e6b8',
  borderColor: '#222c37',
}
const MARK_CELL_STYLE = { backgroundColor: '#fbf6e3', borderColor: '#c9c3ad' }

/**
 * Libro de Excel: la planilla (encabezado fijo, todo como texto para no
 * perder ceros del DNI) y una hoja "Datos" con el evento y el número de
 * planilla, que la vuelta usa para no cargar el Excel en otro evento.
 */
export function buildDoorSheetWorkbook(tableRows, { t, sheetName, meta }) {
  const header = DOOR_SHEET_COLUMNS.map((column) => ({
    value: t(column.label),
    ...(column.mark ? MARK_HEADER_STYLE : HEADER_STYLE),
  }))
  const body = tableRows.map((row) =>
    DOOR_SHEET_COLUMNS.map((column) => ({
      value: row[column.key] == null ? '' : String(row[column.key]),
      type: String,
      ...(column.mark ? MARK_CELL_STYLE : {}),
    })),
  )
  const metaRow = (key, value, label) => [
    { value: key, type: String },
    { value: value ?? '', type: String },
    { value: label, type: String },
  ]
  return [
    {
      sheet: sheetName,
      data: [header, ...body],
      columns: DOOR_SHEET_COLUMNS.map((column) => ({ width: column.xlsx })),
      stickyRowsCount: 1,
    },
    {
      sheet: t('admin.doorSheet.metaSheetName'),
      data: [
        [{ value: DOOR_SHEET_MARKER, type: String }, { value: 'v1', type: String }],
        metaRow('event', meta.eventSlug, t('admin.doorSheet.metaEvent')),
        metaRow('reference', meta.reference, t('admin.doorSheet.metaReference')),
        metaRow('generatedAt', meta.generatedAt, t('admin.doorSheet.metaGeneratedAt')),
        [{ value: '', type: String }, { value: '', type: String }, { value: t('admin.doorSheet.metaHint'), type: String }],
      ],
      columns: [{ width: 14 }, { width: 40 }, { width: 60 }],
    },
  ]
}

/**
 * Descarga la planilla. `format`: 'xlsx' | 'pdf'. Devuelve cuántas filas
 * salieron (0 si nadie puede entrar todavía: no se baja un archivo vacío).
 */
export async function downloadDoorSheet({ eventSlug, format = 'xlsx', locale, t, now = new Date() }) {
  const { event, days = [], rows = [], generatedAt } = await fetchDoorSheet(eventSlug, format)
  const tableRows = buildDoorSheetRows({ rows, days, locale, t })
  if (tableRows.length === 0) return 0
  const reference = doorSheetReference(eventSlug, now)

  if (format === 'xlsx') {
    const { default: writeXlsxFile } = await import('write-excel-file/browser')
    await writeXlsxFile(
      buildDoorSheetWorkbook(tableRows, {
        t,
        sheetName: t('admin.doorSheet.sheetName'),
        meta: { eventSlug, reference, generatedAt: generatedAt ?? now.toISOString() },
      }),
    ).toFile(doorSheetFileName(eventSlug, 'xlsx', now))
    return tableRows.length
  }

  const { createExportTablePdf } = await import('./securityPdfExport.js')
  const pdf = createExportTablePdf({
    title: `${t('admin.doorSheet.pdfTitle')} · ${reference}`,
    eventTitle: event?.title || eventSlug,
    columns: DOOR_SHEET_COLUMNS.map((column) => [t(column.label), column.pdf]),
    rows: tableRows.map((row) => DOOR_SHEET_COLUMNS.map((column) => row[column.key] ?? '')),
    locale,
    t,
  })
  downloadBlob(pdf.output('blob'), doorSheetFileName(eventSlug, 'pdf', now))
  return tableRows.length
}

/**
 * Lee el Excel subido. Devuelve las hojas crudas: la vista previa se arma con
 * `parseDoorSheet` y se rehace si cambia el día de las marcas, sin volver a
 * leer el archivo.
 * @param {File|Blob} file
 */
export async function readDoorSheetFile(file) {
  const { default: readXlsxFile } = await import('read-excel-file/browser')
  try {
    return { ok: true, sheets: await readXlsxFile(file) }
  } catch {
    return { ok: false, error: 'UNREADABLE' }
  }
}

/**
 * Envía las filas marcadas en tandas de 50, en serie, por la digitalización
 * en papel. Si una tanda falla se corta ahí: lo ya enviado quedó registrado y
 * reenviar la misma planilla no lo duplica (el servidor lo devuelve como
 * "ya estaba cargada desde esta planilla").
 */
export async function submitDoorSheetMarks({
  eventSlug,
  listReference,
  entries,
  onProgress,
  submit = digitizePaperSheet,
}) {
  const results = []
  let listStatus = null
  let sent = 0
  for (const chunk of chunkEntries(entries)) {
    try {
      const response = await submit({ eventSlug, listReference, entries: chunk })
      results.push(...(response?.results ?? []))
      listStatus = response?.listStatus ?? listStatus
    } catch (error) {
      return { results, listStatus, sent, error }
    }
    sent += chunk.length
    onProgress?.({ sent, total: entries.length })
  }
  return { results, listStatus, sent, error: null }
}
