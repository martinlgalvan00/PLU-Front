/**
 * eventDashboardExport.js — PLU ARG
 *
 * «Tablero en Excel» de un evento: pide los datos al servidor
 * (`GET /api/exports/events/:slug/dashboard`, auditado y sin caché) y arma el
 * .xlsx en el navegador. El generador se carga recién al descargar, así no pesa
 * en el panel.
 */
import { apiGet } from '../lib/api.js'
import { downloadBlob } from './exportService.js'

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export function fetchEventDashboard(eventSlug) {
  return apiGet(`/api/exports/events/${encodeURIComponent(eventSlug)}/dashboard`)
}

/**
 * Descarga el tablero. Devuelve lo que se bajó, para contarlo en el panel.
 * @returns {Promise<{ cutoffLabel: string, tickets: number, competitors: number, scans: number, truncated: boolean }>}
 */
export async function downloadEventDashboard(eventSlug, { fetchData = fetchEventDashboard, download = downloadBlob } = {}) {
  const data = await fetchData(eventSlug)
  const { buildEventDashboardWorkbook, eventDashboardFileName } = await import(
    '../../shared/eventDashboardWorkbook.js'
  )
  const bytes = buildEventDashboardWorkbook(data)
  download(new Blob([bytes], { type: XLSX_MIME }), eventDashboardFileName(data.event))
  return {
    cutoffLabel: data.event?.cutoffLabel ?? '',
    tickets: data.tickets?.length ?? 0,
    competitors: data.competitors?.length ?? 0,
    scans: data.scans?.length ?? 0,
    truncated: Boolean(data.truncated),
  }
}
