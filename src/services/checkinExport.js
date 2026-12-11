import { getStatusMeta } from '../lib/status.js'
import { checkinTypeLabel } from './checkinScanService.js'
import { checkinRowDoorLabel, formatCheckinRowDay } from './checkinWorkspaceService.js'
import { createSpreadsheet } from './exportService.js'

export function loadSecurityPdf() {
  return import('./securityPdfExport.js')
}

// La hora de ingreso en hora argentina, como la ve la puerta. Antes iba el
// ISO crudo del servidor (UTC): "2026-12-12T13:05:00Z" se leía como 13:05 y
// el ingreso fue a las 10:05.
const ADMITTED_AT_FORMAT = new Intl.DateTimeFormat('es-AR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'America/Argentina/Buenos_Aires',
})

/** Qué dice la columna "Ingresó": hora local, "sin señal" o vacío. */
export function formatCheckinAdmittedAt(value, t) {
  if (!value) return ''
  // Marca del teléfono para un ingreso que todavía no subió.
  if (value === 'offline') return t('admin.checkinApp.admittedOffline')
  const at = Date.parse(String(value))
  return Number.isFinite(at) ? ADMITTED_AT_FORMAT.format(new Date(at)) : ''
}

export function buildCheckinListExportRows(rows, { eventDays = [], t, locale = 'es', now = new Date() } = {}) {
  return rows.map((row) => ({
    [t('admin.columns.attendee')]: row.name ?? '',
    [t('admin.columns.document')]: row.document ?? '',
    [t('admin.checkin.type')]: checkinTypeLabel(row, t),
    [t('admin.columns.category')]: row.meta ?? '',
    [t('admin.checkin.dayLabel')]: formatCheckinRowDay(row, eventDays, t),
    [t('admin.columns.status')]: getStatusMeta(row.status, t).label,
    // Lo que decide la puerta, aparte del pago: "Desde sáb 12/12", "Vencida"…
    [t('admin.checkinApp.doorColumn')]: checkinRowDoorLabel(row, t, { now, locale }),
    [t('admin.checkinApp.admitted')]: formatCheckinAdmittedAt(row.checkedInAt, t),
  }))
}

export function downloadCheckinListExcel({
  rows,
  eventDays = [],
  eventSlug,
  sheetName,
  t,
  locale = 'es',
} = {}) {
  const data = buildCheckinListExportRows(rows, { eventDays, t, locale })
  const slug = String(eventSlug || 'evento')
    .replaceAll(/[^a-z0-9-]+/gi, '-')
    .replaceAll(/-+/g, '-')
    .replaceAll(/^-|-$/g, '')
    .toLowerCase()
  return createSpreadsheet(
    `lista-ingreso-${slug || 'evento'}.xls`,
    data,
    sheetName ?? t('admin.checkinApp.title'),
  )
}
