/**
 * ticketsRoute.js — PLU ARG
 *
 * Ruta pública de compra de entradas: /evento/entradas
 * Misma convención que securityGateRoute.js (sin react-router).
 *
 * El evento seleccionado viaja como query param (?evento=slug) en vez de
 * un segmento de ruta propio, para no tener que dar de alta una ruta nueva
 * por cada evento que se lanza: cualquier slug publicado en el catálogo de
 * eventos ya es válido acá.
 *
 * `/entradas` es un alias corto de la misma ruta, pensado para carteles, QR
 * y links compartidos por WhatsApp — nadie tipea `/evento/entradas` a mano.
 * Sin slug en la query, `TicketsPage` ya cae sola al próximo evento con
 * venta habilitada, así que el alias no necesita resolver nada por su cuenta.
 */

export const TICKETS_PATH = '/evento/entradas'
export const SHORT_TICKETS_PATH = '/entradas'

/**
 * @param {string} [pathname]
 * @returns {boolean}
 */
export function matchTicketsRoute(
  pathname = typeof window !== 'undefined' ? window.location.pathname : '',
) {
  return /^\/evento\/entradas\/?$/.test(pathname) || /^\/entradas\/?$/.test(pathname)
}

/**
 * @param {string} [search]
 * @returns {string|null}
 */
export function getTicketsRouteEventSlug(
  search = typeof window !== 'undefined' ? window.location.search : '',
) {
  return new URLSearchParams(search).get('evento') || null
}

/**
 * Referencia de una compra ya hecha (`?ref=`), la que trae el link del mail
 * de confirmación. `k` es la firma del servidor: con las dos, la pantalla
 * abre el QR sin pedir el mail. Sin `k`, la persona lo tipea.
 */
export function getTicketsRouteOrderReference(
  search = typeof window !== 'undefined' ? window.location.search : '',
) {
  return new URLSearchParams(search).get('ref') || null
}

export function getTicketsRouteOpenKey(
  search = typeof window !== 'undefined' ? window.location.search : '',
) {
  return new URLSearchParams(search).get('k') || null
}

/**
 * @param {string} [eventSlug] Evento a preseleccionar en la página de entradas.
 */
export function pushTicketsRoute(eventSlug) {
  if (typeof window === 'undefined') return
  const search = eventSlug ? `?evento=${encodeURIComponent(eventSlug)}` : ''
  const target = `${TICKETS_PATH}${search}`
  if (window.location.pathname !== TICKETS_PATH || window.location.search !== search) {
    window.history.pushState({ view: 'tickets', eventSlug: eventSlug ?? null }, '', target)
  }
}

export function clearTicketsRoute() {
  if (typeof window === 'undefined') return
  if (matchTicketsRoute()) {
    window.history.pushState({ view: 'home' }, '', '/')
  }
}

/**
 * Link para el grupo de la gente que está en la fila: la compra de siempre en
 * "modo puerta" (transferencia primero y, al final, "mostrale tu DNI a
 * seguridad"). La puerta la habilita desde "Cargadas desde el celular".
 *
 * @param {string} origin  p. ej. `https://www.pluarg.com`
 * @param {string} eventSlug
 * @returns {string}
 */
export function buildDoorPurchaseLink(origin, eventSlug) {
  const params = new URLSearchParams({ evento: eventSlug, puerta: '1' })
  return `${String(origin).replace(/\/+$/, '')}${SHORT_TICKETS_PATH}?${params}`
}

/**
 * @param {string} [search]
 * @returns {boolean}
 */
export function isDoorPurchase(
  search = typeof window !== 'undefined' ? window.location.search : '',
) {
  const params = new URLSearchParams(search)
  return params.has('puerta') && params.get('puerta') !== '0'
}
