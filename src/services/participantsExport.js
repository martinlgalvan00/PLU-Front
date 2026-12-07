/**
 * participantsExport.js — PLU ARG
 *
 * Exportación de participantes de un evento (§16). El servidor entrega UNA
 * instantánea consistente por juego de datos (`GET /api/exports/events/...`,
 * auditada, sin caché); acá se filtra, ordena, eligen columnas y se arma el
 * archivo (CSV, Excel, PDF o vista de impresión) sobre esa foto, sin volver a
 * consultar la base por cada cambio de filtro.
 *
 * Datos personales: nombre y últimos 4 dígitos del documento. El padrón con
 * DNI completo para cotejar identidad es otro (`doorRosterExport.js`).
 */
import { apiGet } from '../lib/api.js'
import { getStatusMeta } from '../lib/status.js'
import {
  TICKET_ACCESS_POLICY_MODE,
  TICKET_ACCESS_USAGE_MODE,
  resolveTicketAccessUsageMode,
  ticketValidityDurationParts,
} from '../lib/ticketValidityPolicy.js'
import { downloadBlob, serializeCsv } from './exportService.js'

export const EXPORT_DATASETS = Object.freeze([
  'participants',
  'records',
  'incidents',
  'sync_conflicts',
  'paper_rejections',
])
export const EXPORT_FORMATS = Object.freeze(['csv', 'xlsx', 'pdf', 'print'])

/** Recortes listos del juego "participantes". */
export const PARTICIPANT_PRESETS = Object.freeze([
  'all',
  'competitors_enabled',
  'competitors_pending',
  'tickets_issued',
  'tickets_valid',
  'tickets_cancelled',
  'accredited',
  'not_accredited',
])

const PENDING_REGISTRATION = new Set(['borrador', 'pendiente_pago', 'observada'])
const ZONE = 'America/Argentina/Buenos_Aires'
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** Misma regla que el listado de contingencia: inicial sin tildes, o `#`. */
export function initialOf(name) {
  const letter = String(name ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .trim()
    .charAt(0)
    .toLocaleUpperCase('es')
  return LETTERS.includes(letter) && letter ? letter : '#'
}

export function stampLabel(value, locale = 'es') {
  const date = value ? new Date(value) : null
  if (!date || !Number.isFinite(date.getTime())) return ''
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'es-AR', {
    timeZone: ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date)
}

function isEnabled(row) {
  return row.kind === 'athlete' ? row.status === 'confirmada' : row.status === 'pagada'
}

function isAccredited(row) {
  return Boolean(row.firstCheckInAt)
}

export function matchesPreset(row, preset) {
  switch (preset) {
    case 'competitors_enabled':
      return row.kind === 'athlete' && row.status === 'confirmada'
    case 'competitors_pending':
      return row.kind === 'athlete' && PENDING_REGISTRATION.has(row.status)
    case 'tickets_issued':
      return row.kind === 'spectator'
    case 'tickets_valid':
      return row.kind === 'spectator' && row.status === 'pagada'
    case 'tickets_cancelled':
      return row.kind === 'spectator' && row.status === 'cancelada'
    case 'accredited':
      return isAccredited(row)
    case 'not_accredited':
      return isEnabled(row) && !isAccredited(row)
    default:
      return true
  }
}

/** "sáb 12/12": un día del evento es una fecha de calendario, sin hora. */
function calendarDayLabel(isoDate, locale) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate ?? ''))) return ''
  // Las partes por separado: es-AR une día y mes con guion ("12-12").
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'es-AR', {
      timeZone: 'UTC',
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
    })
      .formatToParts(new Date(`${isoDate}T12:00:00Z`))
      .map((part) => [part.type, part.value]),
  )
  return `${parts.weekday.replace(/\.$/, '')} ${parts.day}/${parts.month}`
}

function joinDays(days, locale, type) {
  const labels = days.map((day) => calendarDayLabel(day.date, locale) || day.label).filter(Boolean)
  return new Intl.ListFormat(locale === 'en' ? 'en' : 'es', { type }).format(labels)
}

function durationLabel(minutes, t) {
  const parts = ticketValidityDurationParts(minutes)
  if (!parts) return ''
  if (parts.unit === 'days') {
    return parts.value === 1
      ? t('admin.exports.qrValidity.day')
      : t('admin.exports.qrValidity.days', { count: parts.value })
  }
  return t(`admin.exports.qrValidity.${parts.unit}`, { count: parts.value })
}

/**
 * Para qué días sirve el QR de esta fila, en una frase: "Solo sáb 12/12",
 * "sáb 12/12 y dom 13/12 · un ingreso por jornada", etc. Usa la misma regla
 * que la puerta (`resolveTicketAccessUsageMode`); una excepción de acceso
 * cargada por staff manda sobre la regla del tipo.
 */
export function qrValidityLabel(validity, { t, locale = 'es' }) {
  if (!validity || typeof validity !== 'object') return ''
  const key = (name) => `admin.exports.qrValidity.${name}`
  if (validity.override?.from && validity.override?.until) {
    return t(key('override'), {
      from: stampLabel(validity.override.from, locale),
      until: stampLabel(validity.override.until, locale),
    })
  }
  const days = Array.isArray(validity.days) ? validity.days : []
  switch (validity.mode) {
    case TICKET_ACCESS_POLICY_MODE.FIXED_WINDOW:
      return validity.from && validity.until
        ? t(key('fixedWindow'), {
            from: stampLabel(validity.from, locale),
            until: stampLabel(validity.until, locale),
          })
        : t(key('missing'))
    case TICKET_ACCESS_POLICY_MODE.FROM_PAYMENT:
    case TICKET_ACCESS_POLICY_MODE.FROM_FIRST_SCAN: {
      const duration = durationLabel(validity.durationMinutes, t)
      if (!duration) return t(key('missing'))
      const name = validity.mode === TICKET_ACCESS_POLICY_MODE.FROM_PAYMENT ? 'fromPayment' : 'fromFirstScan'
      return t(key(name), { duration })
    }
    case TICKET_ACCESS_POLICY_MODE.FIRST_ENTRY_DAY:
      if (validity.chosenDate) {
        return t(key('firstEntryChosen'), { day: calendarDayLabel(validity.chosenDate, locale) })
      }
      return days.length
        ? t(key('firstEntryOpen'), { days: joinDays(days, locale, 'disjunction') })
        : t(key('missing'))
    default: {
      if (!days.length) return t(key('missing'))
      if (days.length === 1) return t(key('oneDay'), { day: joinDays(days, locale, 'conjunction') })
      const usage = resolveTicketAccessUsageMode({
        accessUsageMode: validity.usage,
        validityMode: TICKET_ACCESS_POLICY_MODE.EVENT_DAYS,
        dayIndexes: days.map((_, index) => index),
      })
      return t(key('manyDays'), {
        days: joinDays(days, locale, 'conjunction'),
        usage: t(key(usage === TICKET_ACCESS_USAGE_MODE.ONCE_PER_EVENT_DAY ? 'oncePerDay' : 'onceTotal')),
      })
    }
  }
}

function accessOf(row, t) {
  if (row.kind === 'athlete') return t('admin.exports.access.competitor')
  return row.ticketType || t('admin.exports.access.spectator')
}

/**
 * Columnas por juego de datos: clave, etiqueta, peso en el PDF (se reparte el
 * ancho A4 apaisado) y valor como texto. `defaultOn` = marcada al abrir.
 */
export function exportColumns(dataset) {
  const order = { key: 'order', label: 'admin.exports.columns.order', weight: 5, defaultOn: true }
  if (dataset === 'participants') {
    return [
      order,
      {
        key: 'name',
        label: 'admin.exports.columns.name',
        weight: 24,
        defaultOn: true,
        value: (row) => row.name,
      },
      {
        key: 'ref',
        label: 'admin.exports.columns.ref',
        weight: 13,
        defaultOn: true,
        value: (row) => row.ref,
      },
      {
        key: 'docSuffix',
        label: 'admin.exports.columns.docSuffix',
        weight: 9,
        defaultOn: true,
        value: (row) => (row.docSuffix ? `***${row.docSuffix}` : ''),
      },
      {
        key: 'kind',
        label: 'admin.exports.columns.kind',
        weight: 11,
        defaultOn: true,
        value: (row, { t }) => t(`admin.exports.kind.${row.kind}`),
      },
      {
        key: 'access',
        label: 'admin.exports.columns.access',
        weight: 14,
        defaultOn: false,
        value: (row, { t }) => accessOf(row, t),
      },
      {
        key: 'qrValidity',
        label: 'admin.exports.columns.qrValidity',
        weight: 22,
        defaultOn: true,
        value: (row, { t, locale }) => (row.kind === 'spectator' ? qrValidityLabel(row.validity, { t, locale }) : ''),
      },
      {
        key: 'division',
        label: 'admin.exports.columns.division',
        weight: 10,
        defaultOn: false,
        value: (row) => row.division ?? '',
      },
      {
        key: 'category',
        label: 'admin.exports.columns.category',
        weight: 14,
        defaultOn: true,
        value: (row) => row.category ?? '',
      },
      {
        key: 'day',
        label: 'admin.exports.columns.day',
        weight: 11,
        defaultOn: false,
        value: (row) => row.day ?? '',
      },
      {
        key: 'session',
        label: 'admin.exports.columns.session',
        weight: 11,
        defaultOn: false,
        value: (row) => row.session ?? '',
      },
      {
        key: 'status',
        label: 'admin.exports.columns.status',
        weight: 13,
        defaultOn: true,
        value: (row, { t }) => getStatusMeta(row.status, t).label,
      },
      {
        key: 'accredited',
        label: 'admin.exports.columns.accredited',
        weight: 9,
        defaultOn: true,
        value: (row, { t }) => t(isAccredited(row) ? 'admin.exports.yes' : 'admin.exports.no'),
      },
      {
        key: 'firstCheckInAt',
        label: 'admin.exports.columns.firstCheckInAt',
        weight: 15,
        defaultOn: true,
        value: (row, { locale }) => stampLabel(row.firstCheckInAt, locale),
      },
      {
        key: 'gate',
        label: 'admin.exports.columns.gate',
        weight: 10,
        defaultOn: false,
        value: (row) => row.gate ?? '',
      },
      {
        key: 'entries',
        label: 'admin.exports.columns.entries',
        weight: 7,
        defaultOn: false,
        value: (row) => String(row.entries ?? 0),
      },
    ]
  }
  if (dataset === 'records') {
    return [
      order,
      {
        key: 'scannedAt',
        label: 'admin.exports.columns.scannedAt',
        weight: 15,
        defaultOn: true,
        value: (row, { locale }) => stampLabel(row.scannedAt, locale),
      },
      {
        key: 'name',
        label: 'admin.exports.columns.name',
        weight: 26,
        defaultOn: true,
        value: (row) => row.name,
      },
      {
        key: 'ref',
        label: 'admin.exports.columns.ref',
        weight: 14,
        defaultOn: true,
        value: (row) => row.ref ?? '',
      },
      {
        key: 'kind',
        label: 'admin.exports.columns.kind',
        weight: 11,
        defaultOn: true,
        value: (row, { t }) => t(`admin.exports.kind.${row.kind}`),
      },
      {
        key: 'gate',
        label: 'admin.exports.columns.gate',
        weight: 12,
        defaultOn: true,
        value: (row) => row.gate ?? '',
      },
      {
        key: 'operator',
        label: 'admin.exports.columns.operator',
        weight: 16,
        defaultOn: true,
        value: (row) => row.operator ?? '',
      },
      {
        key: 'paperInitials',
        label: 'admin.exports.columns.paperInitials',
        weight: 9,
        defaultOn: false,
        value: (row) => row.paperInitials ?? '',
      },
    ]
  }
  if (dataset === 'incidents') {
    return [
      order,
      {
        key: 'reportedAt',
        label: 'admin.exports.columns.reportedAt',
        weight: 14,
        defaultOn: true,
        value: (row, { locale }) => stampLabel(row.reportedAt, locale),
      },
      {
        key: 'incidentKind',
        label: 'admin.exports.columns.incidentKind',
        weight: 15,
        defaultOn: true,
        value: (row, { t }) => t(`admin.exports.incidentKind.${row.kind}`),
      },
      {
        key: 'incidentStatus',
        label: 'admin.exports.columns.status',
        weight: 9,
        defaultOn: true,
        value: (row, { t }) => t(`admin.exports.incidentStatus.${row.status}`),
      },
      {
        key: 'gate',
        label: 'admin.exports.columns.gate',
        weight: 10,
        defaultOn: true,
        value: (row) => row.gate ?? '',
      },
      {
        key: 'zone',
        label: 'admin.exports.columns.zone',
        weight: 9,
        defaultOn: false,
        value: (row) => row.zone ?? '',
      },
      {
        key: 'ref',
        label: 'admin.exports.columns.ref',
        weight: 12,
        defaultOn: true,
        value: (row) => row.ref ?? '',
      },
      {
        key: 'note',
        label: 'admin.exports.columns.note',
        weight: 24,
        defaultOn: true,
        value: (row) => row.note ?? '',
      },
      {
        key: 'reportedBy',
        label: 'admin.exports.columns.reportedBy',
        weight: 13,
        defaultOn: true,
        value: (row) => row.reportedBy ?? '',
      },
      {
        key: 'resolvedBy',
        label: 'admin.exports.columns.resolvedBy',
        weight: 13,
        defaultOn: false,
        value: (row) => row.resolvedBy ?? '',
      },
      {
        key: 'resolvedAt',
        label: 'admin.exports.columns.resolvedAt',
        weight: 14,
        defaultOn: false,
        value: (row, { locale }) => stampLabel(row.resolvedAt, locale),
      },
      {
        key: 'resolution',
        label: 'admin.exports.columns.resolution',
        weight: 20,
        defaultOn: false,
        value: (row) => row.resolution ?? '',
      },
    ]
  }
  return [
    order,
    {
      key: 'scannedAt',
      label: 'admin.exports.columns.scannedAt',
      weight: 14,
      defaultOn: true,
      value: (row, { locale }) => stampLabel(row.scannedAt, locale),
    },
    {
      key: 'recordedAt',
      label: 'admin.exports.columns.recordedAt',
      weight: 14,
      defaultOn: true,
      value: (row, { locale }) => stampLabel(row.recordedAt, locale),
    },
    {
      key: 'outcome',
      label: 'admin.exports.columns.outcome',
      weight: 20,
      defaultOn: true,
      value: (row, { t }) => {
        const key = `admin.checkin.scanner.outcome.${row.outcome}`
        const label = t(key)
        return label === key ? row.outcome : label
      },
    },
    {
      key: 'name',
      label: 'admin.exports.columns.name',
      weight: 20,
      defaultOn: true,
      value: (row) => row.name ?? '',
    },
    {
      key: 'ref',
      label: 'admin.exports.columns.ref',
      weight: 13,
      defaultOn: true,
      value: (row) => row.ref ?? '',
    },
    {
      key: 'gate',
      label: 'admin.exports.columns.gate',
      weight: 10,
      defaultOn: true,
      value: (row) => row.gate ?? '',
    },
    {
      key: 'device',
      label: 'admin.exports.columns.device',
      weight: 11,
      defaultOn: true,
      value: (row) => row.device ?? '',
    },
    {
      key: 'operator',
      label: 'admin.exports.columns.operator',
      weight: 13,
      defaultOn: false,
      value: (row) => row.operator ?? '',
    },
    {
      key: 'errorCode',
      label: 'admin.exports.columns.errorCode',
      weight: 11,
      defaultOn: false,
      value: (row) => row.errorCode ?? '',
    },
    // Iniciales y observación anotadas en la planilla (solo filas de papel).
    {
      key: 'paperInitials',
      label: 'admin.exports.columns.paperInitials',
      weight: 9,
      defaultOn: dataset === 'paper_rejections',
      value: (row) => row.paperInitials ?? '',
    },
    {
      key: 'paperNote',
      label: 'admin.exports.columns.paperNote',
      weight: 18,
      defaultOn: dataset === 'paper_rejections',
      value: (row) => row.paperNote ?? '',
    },
  ]
}

/** Órdenes disponibles por juego de datos (el primero es el de la foto). */
export function exportSorts(dataset) {
  if (dataset === 'participants') return ['name', 'category', 'checkin', 'status']
  if (dataset === 'records' || dataset === 'sync_conflicts' || dataset === 'paper_rejections') {
    return ['time', 'name']
  }
  return ['time']
}

/** Categorías y accesos presentes en la foto, para los filtros. */
export function exportFilterOptions(rows, { t }) {
  const categories = new Set()
  const accesses = new Set()
  for (const row of rows) {
    if (row.category) categories.add(row.category)
    if (row.kind) accesses.add(accessOf(row, t))
  }
  const sort = (values) => [...values].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }))
  return { categories: sort(categories), accesses: sort(accesses) }
}

function searchText(row) {
  return [row.name, row.ref, row.docSuffix, row.category, row.gate, row.note, row.device]
    .filter(Boolean)
    .join(' ')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('es')
}

/**
 * Aplica recorte, filtros y orden. Pura y sin mutar `rows`: es lo que ve la
 * vista previa y lo que sale en el archivo.
 */
export function selectExportRows(rows, filters = {}, { t } = {}) {
  const {
    dataset = 'participants',
    preset = 'all',
    search = '',
    category = '',
    access = '',
    incidentStatus = '',
    partition = null,
    sort = exportSorts(dataset)[0],
  } = filters
  const needle = String(search)
    .trim()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('es')
  const partitioned =
    partition?.from && partition?.to && (partition.from !== 'A' || partition.to !== 'Z')

  const selected = rows.filter((row) => {
    if (dataset === 'participants') {
      if (!matchesPreset(row, preset)) return false
      if (category && row.category !== category) return false
      if (access && accessOf(row, t) !== access) return false
    }
    if (dataset === 'incidents' && incidentStatus && row.status !== incidentStatus) return false
    if (partitioned) {
      const initial = initialOf(row.name)
      if (
        initial === '#'
          ? partition.from !== 'A'
          : initial < partition.from || initial > partition.to
      )
        return false
    }
    return !needle || searchText(row).includes(needle)
  })

  const byName = (a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'es')
  const byTime = (field) => (a, b) => String(a[field] ?? '').localeCompare(String(b[field] ?? ''))
  const timeField = dataset === 'incidents' ? 'reportedAt' : 'scannedAt'
  const comparators = {
    name: byName,
    // Sin categoría (público) al final, no al principio.
    category: (a, b) => {
      if (Boolean(a.category) !== Boolean(b.category)) return a.category ? -1 : 1
      return (
        String(a.category ?? '').localeCompare(String(b.category ?? ''), 'es', { numeric: true }) ||
        byName(a, b)
      )
    },
    checkin: (a, b) => {
      if (Boolean(a.firstCheckInAt) !== Boolean(b.firstCheckInAt)) return a.firstCheckInAt ? -1 : 1
      return byTime('firstCheckInAt')(a, b) || byName(a, b)
    },
    status: (a, b) => String(a.status ?? '').localeCompare(String(b.status ?? '')) || byName(a, b),
    time: byTime(timeField),
  }
  return selected.sort(comparators[sort] ?? byName)
}

/**
 * Tabla final: encabezados traducidos y una fila de textos por registro, en
 * el orden de `columnKeys`. `groupBy` (solo para PDF e impresión) intercala
 * separadores, p. ej. una banda por categoría.
 */
export function buildExportTable(rows, columnKeys, { dataset, locale = 'es', t, groupBy = null }) {
  const columns = exportColumns(dataset).filter((column) => columnKeys.includes(column.key))
  const ctx = { locale, t }
  const header = columns.map((column) => t(column.label))
  const body = []
  let lastGroup
  rows.forEach((row, index) => {
    if (groupBy) {
      const group = row[groupBy] || t('admin.exports.noCategory')
      if (group !== lastGroup) body.push({ divider: group })
      lastGroup = group
    }
    body.push(
      columns.map((column) =>
        column.key === 'order' ? String(index + 1) : String(column.value(row, ctx) ?? ''),
      ),
    )
  })
  return { columns, header, body }
}

/** Objetos encabezado→valor para CSV (sin separadores). */
function tableObjects(table) {
  return table.body
    .filter((row) => Array.isArray(row))
    .map((cells) => Object.fromEntries(table.header.map((label, index) => [label, cells[index]])))
}

export function exportFileName({ eventSlug, dataset, preset, extension, now = new Date() }) {
  const slug =
    String(eventSlug || 'evento')
      .toLowerCase()
      .replaceAll(/[^a-z0-9-]+/g, '-')
      .replaceAll(/^-+|-+$/g, '') || 'evento'
  const stamp = new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(now)
    .replaceAll(/[^0-9]/g, '')
  const scope =
    dataset === 'participants' && preset && preset !== 'all' ? `${dataset}-${preset}` : dataset
  return `${scope.replaceAll('_', '-')}-${slug}-${stamp}.${extension}`
}

export async function fetchExportSnapshot(eventSlug, dataset, format = 'preview') {
  return apiGet(
    `/api/exports/events/${encodeURIComponent(eventSlug)}/${encodeURIComponent(dataset)}?format=${encodeURIComponent(format)}`,
  )
}

/** Texto del encabezado de cada archivo: corte de datos y cantidad. */
export function exportSummary({ snapshot, count, locale, t }) {
  return t('admin.exports.summary', { count, cutoff: stampLabel(snapshot.cutoff, locale) })
}

function downloadCsv(table, fileName) {
  const csv = serializeCsv(tableObjects(table))
  if (!csv) return false
  return downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), fileName)
}

async function downloadXlsx(table, fileName, { t }) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser')
  const header = table.header.map((value) => ({
    value,
    fontWeight: 'bold',
    backgroundColor: '#e8edf2',
  }))
  // Todo como texto: un código o un "-5 kg" no se reinterpreta como fórmula ni número.
  const body = table.body
    .filter((row) => Array.isArray(row))
    .map((cells) => cells.map((value) => ({ value, type: String })))
  await writeXlsxFile([
    {
      sheet: t('admin.exports.sheetName'),
      data: [header, ...body],
      columns: table.columns.map((column) => ({
        width: Math.max(8, Math.round(column.weight * 1.4)),
      })),
      stickyRowsCount: 1,
    },
  ]).toFile(fileName)
  return true
}

async function downloadPdf(table, fileName, { title, eventTitle, summary, notes, locale, t }) {
  const { createExportTablePdf } = await import('./securityPdfExport.js')
  const pdf = createExportTablePdf({
    title,
    eventTitle,
    columns: table.columns.map((column, index) => [table.header[index], column.weight]),
    rows: table.body,
    summary,
    notes,
    locale,
    t,
  })
  return downloadBlob(pdf.output('blob'), fileName)
}

/**
 * Vista de impresión: un iframe oculto del mismo origen con la tabla armada
 * por DOM (texto, nunca HTML de los datos). El encabezado de la tabla se
 * repite en cada hoja y las filas no se cortan entre páginas.
 */
export function printExportTable(table, { title, eventTitle, summary, notes = [], t }) {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0;'
  document.body.append(frame)
  const doc = frame.contentDocument
  doc.open()
  doc.write('<!DOCTYPE html><html><head><meta charset="utf-8"></head><body></body></html>')
  doc.close()
  doc.title = `${title} · ${eventTitle}`
  doc.documentElement.lang = document.documentElement.lang || 'es'

  const style = doc.createElement('style')
  style.textContent = `
    @page { size: A4 landscape; margin: 12mm; @bottom-right { content: counter(page) " / " counter(pages); font: 8pt sans-serif; } }
    body { color: #111; font: 9.5pt/1.35 system-ui, -apple-system, 'Segoe UI', sans-serif; margin: 0; }
    header p { margin: 0 0 2pt; }
    .brand { color: #445367; font-size: 8.5pt; }
    h1 { font-size: 16pt; margin: 2pt 0 4pt; }
    .meta { color: #333; }
    .restricted { border-left: 3pt solid #111; margin: 6pt 0 8pt; padding-left: 6pt; }
    table { border-collapse: collapse; width: 100%; }
    thead { display: table-header-group; }
    th { background: #222c37; color: #fff; font-size: 8.5pt; text-align: left; padding: 4pt 5pt; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    td { border-bottom: 0.5pt solid #c9d1d9; padding: 3.5pt 5pt; vertical-align: top; }
    tr { break-inside: avoid; }
    tr.divider td { background: #eef1f4; font-weight: 700; padding-top: 6pt; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  `
  doc.head.append(style)

  const header = doc.createElement('header')
  const line = (className, text, tag = 'p') => {
    const node = doc.createElement(tag)
    if (className) node.className = className
    node.textContent = text
    header.append(node)
  }
  line('brand', 'Powerlifting United Argentina')
  line('', title, 'h1')
  line('meta', eventTitle)
  line('meta', summary)
  notes.forEach((note) => line('meta', note))
  line('restricted', t('admin.exports.restricted'))
  doc.body.append(header)

  const tableNode = doc.createElement('table')
  const head = doc.createElement('thead')
  const headRow = doc.createElement('tr')
  table.header.forEach((label) => {
    const th = doc.createElement('th')
    th.scope = 'col'
    th.textContent = label
    headRow.append(th)
  })
  head.append(headRow)
  const tbody = doc.createElement('tbody')
  const fragment = doc.createDocumentFragment()
  table.body.forEach((row) => {
    const tr = doc.createElement('tr')
    if (!Array.isArray(row)) {
      tr.className = 'divider'
      const td = doc.createElement('td')
      td.colSpan = table.header.length
      td.textContent = row.divider
      tr.append(td)
    } else {
      row.forEach((value) => {
        const td = doc.createElement('td')
        td.textContent = value
        tr.append(td)
      })
    }
    fragment.append(tr)
  })
  tbody.append(fragment)
  tableNode.append(head, tbody)
  doc.body.append(tableNode)

  const cleanup = () => setTimeout(() => frame.remove(), 1000)
  frame.contentWindow.addEventListener('afterprint', cleanup, { once: true })
  frame.contentWindow.focus()
  frame.contentWindow.print()
  return true
}

/**
 * Genera el archivo pedido sobre la foto ya cargada. Devuelve cuántas filas
 * salieron (0 = nada que exportar, no se baja un archivo vacío).
 */
export async function runExport({
  snapshot,
  rows,
  columnKeys,
  filters,
  format,
  locale = 'es',
  t,
  now = new Date(),
}) {
  if (!rows.length) return 0
  const dataset = filters.dataset
  const groupBy = dataset === 'participants' && filters.sort === 'category' ? 'category' : null
  const table = buildExportTable(rows, columnKeys, {
    dataset,
    locale,
    t,
    groupBy: format === 'pdf' || format === 'print' ? groupBy : null,
  })
  const title =
    dataset === 'participants'
      ? t(`admin.exports.preset.${filters.preset ?? 'all'}`)
      : t(`admin.exports.dataset.${dataset}`)
  const eventTitle = snapshot.event?.title || snapshot.event?.slug || ''
  const summary = exportSummary({ snapshot, count: rows.length, locale, t })
  const notes = snapshot.truncated ? [t('admin.exports.truncated', { total: snapshot.total })] : []
  const fileName = (extension) =>
    exportFileName({
      eventSlug: snapshot.event?.slug,
      dataset,
      preset: filters.preset,
      extension,
      now,
    })

  if (format === 'csv') downloadCsv(table, fileName('csv'))
  else if (format === 'xlsx') await downloadXlsx(table, fileName('xlsx'), { t })
  else if (format === 'pdf')
    await downloadPdf(table, fileName('pdf'), { title, eventTitle, summary, notes, locale, t })
  else if (format === 'print') printExportTable(table, { title, eventTitle, summary, notes, t })
  else throw new Error(`Formato desconocido: ${format}`)
  return rows.length
}
