/**
 * securityGateRoute.js — PLU ARG
 *
 * Detecta la ruta /evento/:eventoSlug/seguridad leyendo el path actual del
 * browser. Mismo prefijo /evento/ que ticketsRoute.js (/evento/entradas),
 * para que todas las rutas públicas por evento compartan una convención.
 * La SPA no usa react-router (ver credentialQr.js para el mismo criterio con
 * query params); esto evita agregar una lib de routing solo para esta pantalla.
 */

/**
 * @param {string} [pathname]
 * @returns {{ eventSlug: string } | null}
 */
export function matchSecurityGateRoute(
  pathname = typeof window !== 'undefined' ? window.location.pathname : '',
) {
  const match = pathname.match(/^\/evento\/([^/]+)\/seguridad\/?$/)
  return match ? { eventSlug: decodeURIComponent(match[1]) } : null
}

/**
 * @param {string} eventSlug
 * @returns {string}
 */
export function buildSecurityGatePath(eventSlug) {
  return `/evento/${encodeURIComponent(eventSlug)}/seguridad`
}

/**
 * El guardia suele copiar el enlace del mail en vez del código. Si lo pega en
 * el campo, se lee el código del fragmento (`#c=`) o de `?c=`, y el evento de
 * la ruta. Devuelve null si no es un enlace de puerta con código válido.
 *
 * @param {string} raw
 * @param {(raw: string) => string | null} normalizeCode
 * @returns {{ code: string, eventSlug: string | null } | null}
 */
export function parseSecurityGateLink(raw, normalizeCode) {
  const text = String(raw ?? '').trim()
  if (!/^https?:\/\//i.test(text)) return null
  let url
  try {
    url = new URL(text)
  } catch {
    return null
  }
  const fragment = new URLSearchParams(url.hash.replace(/^#/, ''))
  const code = normalizeCode(fragment.get('c') ?? url.searchParams.get('c') ?? '')
  if (!code) return null
  return { code, eventSlug: matchSecurityGateRoute(url.pathname)?.eventSlug ?? null }
}

/**
 * Link para el grupo de seguridad: abre el puesto del evento con la venta en
 * puerta ya desplegada. Si el guardia todavía no entró, `?venta` sobrevive al
 * login (la página no recarga) y la hoja se abre apenas pasa.
 *
 * @param {string} origin  p. ej. `https://www.pluarg.com`
 * @param {string} eventSlug
 * @returns {string}
 */
export function buildDoorSaleLink(origin, eventSlug) {
  return `${String(origin).replace(/\/+$/, '')}${buildSecurityGatePath(eventSlug)}?venta=1`
}

/**
 * @param {string} [search]
 * @returns {boolean}
 */
export function wantsDoorSale(
  search = typeof window !== 'undefined' ? window.location.search : '',
) {
  const params = new URLSearchParams(search)
  return params.has('venta') && params.get('venta') !== '0'
}

/** La hoja ya se abrió: recargar el puesto no la vuelve a abrir. */
export function clearDoorSaleIntentFromUrl() {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  if (!url.searchParams.has('venta')) return
  url.searchParams.delete('venta')
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}
