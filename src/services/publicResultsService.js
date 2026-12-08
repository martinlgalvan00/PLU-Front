import { apiGet } from '../lib/api.js'

export function listPublishedMeetSlugs() {
  return apiGet('/api/events/results/published')
}

/**
 * Una planilla por slug y por visita: el destacado de /resultados y el panel de
 * la misma fila piden la misma planilla, así que la segunda lectura no vuelve
 * a la red. Si falla, se descarta para que un reintento sí la pida.
 */
const sheetRequests = new Map()

export function getPublicMeetSheet(slug) {
  const cached = sheetRequests.get(slug)
  if (cached) return cached
  const request = apiGet(`/api/events/${encodeURIComponent(slug)}/results/public`)
  sheetRequests.set(slug, request)
  request.catch(() => sheetRequests.delete(slug))
  return request
}
