/**
 * doorRosterExport.js — PLU ARG
 *
 * Padrón de competidores para seguridad, en PDF o Excel. Los datos los arma el
 * servidor (`GET /api/events/:slug/door-roster`, sólo admins, queda auditado);
 * acá se define UNA tabla y de ella salen los dos formatos, así no difieren
 * en columnas ni en orden.
 *
 * Lleva el DNI completo a propósito: es la planilla con la que seguridad
 * coteja identidad si no hay señal. Por eso el PDF dice "uso interno" en cada
 * página y el archivo nunca se arma sin pasar por el servidor.
 */
import { apiGet } from '../lib/api.js'
import { ageOn } from '../lib/athleteDoorProfile.js'
import { formatScheduleDate, formatScheduleTime } from '../lib/eventSchedule.js'
import { getStatusMeta } from '../lib/status.js'
import { downloadBlob } from './exportService.js'

/** Columnas: clave, etiqueta i18n, ancho en el PDF (mm, A4 apaisado) y en Excel (caracteres). */
export const DOOR_ROSTER_COLUMNS = Object.freeze([
  { key: 'day', label: 'admin.doorRoster.day', pdf: 30, xlsx: 18 },
  { key: 'session', label: 'admin.doorRoster.session', pdf: 20, xlsx: 12 },
  { key: 'platform', label: 'admin.doorRoster.platform', pdf: 22, xlsx: 14 },
  { key: 'starts', label: 'admin.doorRoster.starts', pdf: 13, xlsx: 8 },
  { key: 'name', label: 'admin.doorRoster.name', pdf: 48, xlsx: 32 },
  { key: 'document', label: 'admin.doorRoster.document', pdf: 21, xlsx: 13 },
  { key: 'age', label: 'admin.doorRoster.age', pdf: 11, xlsx: 7, numeric: true },
  { key: 'category', label: 'admin.doorRoster.category', pdf: 36, xlsx: 24 },
  { key: 'coach', label: 'admin.doorRoster.coach', pdf: 44, xlsx: 30 },
  { key: 'status', label: 'admin.doorRoster.status', pdf: 24, xlsx: 14 },
])

export async function fetchDoorRoster(eventSlug, format) {
  const query = format ? `?format=${encodeURIComponent(format)}` : ''
  return apiGet(`/api/events/${encodeURIComponent(eventSlug)}/door-roster${query}`)
}

function coachText(coaches, t) {
  if (coaches?.validated?.length) return coaches.validated.join(', ')
  if (coaches?.declared) return coaches.declared
  return coaches?.selfCoached ? t('admin.checkin.coachSelf') : ''
}

function dayText(row, locale, t) {
  if (!row.day) return t('admin.checkin.scheduleUnassigned')
  const date = formatScheduleDate({ dayDate: row.day.date }, locale)
  return [row.day.label, date].filter(Boolean).join(' · ')
}

/**
 * Filas listas para cualquiera de los dos formatos: un objeto por atleta con
 * una clave por columna. La edad es la del primer día del evento, la misma
 * que usa la grilla para las categorías.
 */
export function buildDoorRosterRows({ rows = [], event = null, locale = 'es', t }) {
  const ageAt = event?.startsAt ? new Date(event.startsAt) : new Date()
  return rows.map((row) => ({
    day: dayText(row, locale, t),
    session: row.session?.name ?? '',
    platform: row.session?.platform ?? '',
    starts: formatScheduleTime(row.session?.startsAt, locale),
    name: row.fullName,
    document: row.documentId ?? '',
    age: ageOn(row.birthDate, ageAt),
    category: [row.category, row.division].filter(Boolean).join(' · '),
    coach: coachText(row.coaches, t),
    status: getStatusMeta(row.status, t).label,
  }))
}

function slugPart(value) {
  return (
    String(value ?? '')
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, '-')
      .replaceAll(/^-|-$/g, '') || 'evento'
  )
}

export function doorRosterFileName(eventSlug, extension, now = new Date()) {
  return `padron-competidores-${slugPart(eventSlug)}-${now.toISOString().slice(0, 10)}.${extension}`
}

const HEADER_STYLE = {
  fontWeight: 'bold',
  color: '#ffffff',
  backgroundColor: '#222c37',
  borderColor: '#222c37',
}

/** Libro de Excel: una hoja, encabezado fijo, DNI como texto (no pierde ceros). */
export function buildDoorRosterWorkbook(tableRows, { t, sheetName }) {
  const header = DOOR_ROSTER_COLUMNS.map((column) => ({ value: t(column.label), ...HEADER_STYLE }))
  const body = tableRows.map((row) =>
    DOOR_ROSTER_COLUMNS.map((column) => {
      const value = row[column.key]
      if (column.numeric) {
        return typeof value === 'number' ? { value, type: Number } : { value: '', type: String }
      }
      return { value: value == null ? '' : String(value), type: String }
    }),
  )
  return [
    {
      sheet: sheetName,
      data: [header, ...body],
      columns: DOOR_ROSTER_COLUMNS.map((column) => ({ width: column.xlsx })),
      stickyRowsCount: 1,
    },
  ]
}

/**
 * Descarga el padrón. `format`: 'pdf' | 'xlsx'. Devuelve cuántas filas salieron
 * (0 si el evento no tiene inscriptos: no se baja un archivo vacío).
 */
export async function downloadDoorRoster({ eventSlug, format, locale, t }) {
  const { event, rows } = await fetchDoorRoster(eventSlug, format)
  const tableRows = buildDoorRosterRows({ rows, event, locale, t })
  if (tableRows.length === 0) return 0
  const title = event?.title || eventSlug

  if (format === 'xlsx') {
    const { default: writeXlsxFile } = await import('write-excel-file/browser')
    await writeXlsxFile(
      buildDoorRosterWorkbook(tableRows, { t, sheetName: t('admin.doorRoster.sheetName') }),
    ).toFile(doorRosterFileName(eventSlug, 'xlsx'))
    return tableRows.length
  }

  const { createAthleteRosterPdf } = await import('./securityPdfExport.js')
  const pdf = createAthleteRosterPdf({
    columns: DOOR_ROSTER_COLUMNS.map((column) => [t(column.label), column.pdf]),
    rows: tableRows.map((row) => DOOR_ROSTER_COLUMNS.map((column) => row[column.key] ?? '')),
    eventTitle: title,
    locale,
    t,
  })
  downloadBlob(pdf.output('blob'), doorRosterFileName(eventSlug, 'pdf'))
  return tableRows.length
}
