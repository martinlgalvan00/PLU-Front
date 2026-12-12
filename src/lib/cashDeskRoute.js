/**
 * cashDeskRoute.js — PLU ARG
 *
 * Caja del evento (12/12): `/evento/:eventoSlug/caja`. Finanzas confirma
 * pagos desde el teléfono (busca, acredita, cobra efectivo y reenvía), con la
 * misma convención de rutas por evento que la puerta (securityGateRoute.js).
 */

/**
 * @param {string} [pathname]
 * @returns {{ eventSlug: string } | null}
 */
export function matchCashDeskRoute(
  pathname = typeof window !== 'undefined' ? window.location.pathname : '',
) {
  const match = pathname.match(/^\/evento\/([^/]+)\/caja\/?$/)
  if (!match) return null
  try {
    return { eventSlug: decodeURIComponent(match[1]) }
  } catch {
    return null
  }
}

/**
 * @param {string} eventSlug
 * @returns {string}
 */
export function buildCashDeskPath(eventSlug) {
  return `/evento/${encodeURIComponent(eventSlug)}/caja`
}
