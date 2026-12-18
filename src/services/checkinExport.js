import { getStatusMeta } from '../lib/status.js'
import { checkinTypeLabel } from './checkinScanService.js'
import { checkinRowDoorLabel, formatCheckinRowDay } from './checkinWorkspaceService.js'
import { createXlsx } from './exportService.js'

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

// Por nombre, sin importar tildes: sin señal, el Excel se recorre a ojo o con
// el buscador del teléfono.
const byName = new Intl.Collator('es', { sensitivity: 'base' })

export function buildCheckinListExportRows(rows, { eventDays = [], t, locale = 'es', now = new Date() } = {}) {
  return [...rows].sort((left, right) => byName.compare(left.name ?? '', right.name ?? '')).map((row) => ({
    [t('admin.columns.attendee')]: row.name ?? '',
    [t('admin.columns.document')]: row.document ?? '',
    [t('admin.checkinApp.exportTicketCode')]: row.ticketCode ?? '',
    [t('admin.checkin.type')]: checkinTypeLabel(row, t),
    [t('admin.columns.category')]: row.meta ?? '',
    [t('admin.checkin.dayLabel')]: formatCheckinRowDay(row, eventDays, t),
    [t('admin.columns.status')]: getStatusMeta(row.status, t).label,
    // Lo que decide la puerta, aparte del pago: "Desde sáb 12/12", "Vencida"…
    [t('admin.checkinApp.doorColumn')]: checkinRowDoorLabel(row, t, { now, locale }),
    [t('admin.checkinApp.admitted')]: formatCheckinAdmittedAt(row.checkedInAt, t),
  }))
}

/** Hoja «Resumen»: de qué evento es, cuándo se bajó y cuántos hay. */
export function buildCheckinListSummaryRows(rows, { eventTitle, eventSlug, t, now = new Date() } = {}) {
  const label = t('admin.checkinApp.exportSummary.labelColumn')
  const value = t('admin.checkinApp.exportSummary.valueColumn')
  const line = (key, content) => ({ [label]: t(`admin.checkinApp.exportSummary.${key}`), [value]: content })
  return [
    line('event', eventTitle || eventSlug || ''),
    line('downloadedAt', ADMITTED_AT_FORMAT.format(now)),
    line('people', rows.length),
    line('admitted', rows.filter((row) => row.checkedInAt).length),
    line('note', t('admin.checkinApp.exportSummary.noteText')),
  ]
}

export async function downloadCheckinListExcel({
  rows,
  eventDays = [],
  eventSlug,
  eventTitle,
  sheetName,
  t,
  locale = 'es',
  now = new Date(),
} = {}) {
  const data = buildCheckinListExportRows(rows, { eventDays, t, locale, now })
  const slug = String(eventSlug || 'evento')
    .replaceAll(/[^a-z0-9-]+/gi, '-')
    .replaceAll(/-+/g, '-')
    .replaceAll(/^-|-$/g, '')
    .toLowerCase()
  return createXlsx(`lista-ingreso-${slug || 'evento'}.xlsx`, data, sheetName ?? t('admin.checkinApp.title'), {
    extraSheets: [
      {
        sheetName: t('admin.checkinApp.exportSummary.sheet'),
        rows: buildCheckinListSummaryRows(rows, { eventTitle, eventSlug, t, now }),
      },
    ],
  })
}
