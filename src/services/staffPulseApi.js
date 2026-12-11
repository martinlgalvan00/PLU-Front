import { apiGet, apiPost } from '../lib/api.js'

/**
 * Pulso del equipo de Seguridad ("¿Está todo OK?"). Contestar lo hace todo el
 * que opera la puerta; el tablero y cerrar problemas, quien mira Métricas.
 */

export function sendStaffPulse(payload) {
  return apiPost('/api/tickets/checkin/pulse', payload)
}

export function getStaffPulseBoard(eventSlug, { hours } = {}) {
  const query = hours ? `?hours=${encodeURIComponent(hours)}` : ''
  return apiGet(`/api/tickets/checkin/pulse/${encodeURIComponent(eventSlug)}${query}`)
}

/** Último "Pedir chequeo ahora" del evento (o `{ request: null }`). */
export function getLatestPulseRequest(eventSlug) {
  return apiGet(`/api/tickets/checkin/pulse/${encodeURIComponent(eventSlug)}/request`)
}

/** Manda la pregunta a todo el equipo de puerta ya mismo. */
export function requestStaffPulse(eventSlug, note) {
  return apiPost(
    `/api/tickets/checkin/pulse/${encodeURIComponent(eventSlug)}/request`,
    note ? { note } : {},
  )
}

export function resolveStaffPulse(eventSlug, pulseId, resolutionNote) {
  return apiPost(
    `/api/tickets/checkin/pulse/${encodeURIComponent(eventSlug)}/${encodeURIComponent(pulseId)}/resolve`,
    resolutionNote ? { resolutionNote } : {},
  )
}
