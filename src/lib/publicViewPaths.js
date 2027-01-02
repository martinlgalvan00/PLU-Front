/**
 * publicViewPaths.js — PLU ARG
 *
 * Deep links canónicos para vistas públicas que antes vivían solo por
 * `view` sobre `/`. Misma idea que ticketsRoute / eventPageRoute.
 */

const PUBLIC_VIEW_PATHS = Object.freeze({
  members: '/afiliacion',
  events: '/calendario',
  rulebook: '/reglamento',
  results: '/resultados',
  records: '/records',
  pitbull: '/pitbull',
  shop: '/tienda',
  community: '/comunidad',
  faq: '/faq',
  contact: '/contacto',
  resources: '/recursos',
  team: '/nosotros',
  sponsors: '/sponsors',
  standards: '/estandares',
  national: '/competencias/nacional',
  staffApplication: '/sumate-al-staff',
  profile: '/perfil',
  login: '/acceder',
  register: '/crear-cuenta',
  thanks: '/gracias',
})

/**
 * Rutas que resuelven a una vista pero no son su forma canónica: se reconocen
 * al entrar, y `buildPublicViewPath` sigue devolviendo la canónica.
 *
 * `/mi-cuenta` es la que mandan los emails transaccionales desde que existen
 * (`payment_pending`, `payment_rejected`, `affiliation_cancelled`, el aviso de
 * renovación). Nunca fue una ruta de la app —el perfil vive en `/perfil`— así
 * que "revisá el estado de tu pago" caía en la pantalla de 404. Se resuelve
 * como alias y no renombrando la ruta porque los emails ya entregados no se
 * pueden cambiar.
 */
const PATH_ALIASES = Object.freeze({
  '/mi-cuenta': 'profile',
  // Lo primero que alguien escribe a mano o recuerda de un flyer: "/eventos".
  // La ruta canónica del calendario es `/calendario`.
  '/eventos': 'events',
  '/evento': 'events',
  // Lo que se escribe de memoria o se copia de un flyer, una historia o un
  // grupo de WhatsApp la semana de un torneo: antes caía en el 404.
  '/afiliarse': 'members',
  '/afiliate': 'members',
  '/registro': 'register',
  '/registrarse': 'register',
  '/login': 'login',
  '/ingresar': 'login',
  '/entrar': 'login',
  '/staff': 'staffApplication',
  '/nacional': 'national',
})

const PATH_TO_VIEW = Object.freeze({
  ...Object.fromEntries(Object.entries(PUBLIC_VIEW_PATHS).map(([view, path]) => [path, view])),
  ...PATH_ALIASES,
})

function normalizePathname(pathname) {
  if (!pathname || pathname === '/') return '/'
  return pathname.replace(/\/+$/, '') || '/'
}

/**
 * @param {string} [pathname]
 * @returns {keyof typeof PUBLIC_VIEW_PATHS | null}
 */
export function matchPublicViewPath(
  pathname = typeof window !== 'undefined' ? window.location.pathname : '/',
) {
  const path = normalizePathname(pathname)
  // Las rutas fijas no distinguen mayúsculas ("/Login" sale del teclado del
  // teléfono o de copiar una historia). Solo esta tabla: las rutas con token o
  // slug se resuelven en otro lado y sí distinguen.
  return PATH_TO_VIEW[path] ?? PATH_TO_VIEW[path.toLowerCase()] ?? null
}

/**
 * @param {string} view
 * @returns {string | null}
 */
export function buildPublicViewPath(view) {
  return PUBLIC_VIEW_PATHS[view] ?? null
}

/**
 * @param {string} [pathname]
 * @returns {boolean}
 */
export function isPublicViewPathname(
  pathname = typeof window !== 'undefined' ? window.location.pathname : '/',
) {
  return matchPublicViewPath(pathname) != null
}

/**
 * @param {string} view
 */
export function pushPublicViewPath(view) {
  if (typeof window === 'undefined') return
  const target = buildPublicViewPath(view)
  if (!target) return
  if (window.location.pathname !== target) {
    window.history.pushState({ view }, '', target)
  }
}

const MEET_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i

/**
 * Planilla de un meet dentro de /resultados. El query no cambia la vista.
 * @param {string} [meetSlug]
 */
export function buildResultsPath(meetSlug) {
  const base = PUBLIC_VIEW_PATHS.results
  const slug = String(meetSlug ?? '').trim()
  if (!slug || !MEET_SLUG.test(slug)) return base
  return `${base}?meet=${encodeURIComponent(slug)}`
}

export function readResultsMeetSlug(
  search = typeof window !== 'undefined' ? window.location.search : '',
) {
  const slug = new URLSearchParams(search).get('meet')?.trim() ?? ''
  return slug && MEET_SLUG.test(slug) ? slug : null
}

export function writeResultsPath(meetSlug, { replace = false } = {}) {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  url.pathname = PUBLIC_VIEW_PATHS.results
  const slug = String(meetSlug ?? '').trim()
  if (slug && MEET_SLUG.test(slug)) url.searchParams.set('meet', slug)
  else url.searchParams.delete('meet')
  const target = `${url.pathname}${url.search}${url.hash}`
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`
  if (current === target) return
  const method = replace ? 'replaceState' : 'pushState'
  window.history[method]({ view: 'results', meet: meetSlug || null }, '', target)
}

export function clearPublicViewPath() {
  if (typeof window === 'undefined') return
  if (matchPublicViewPath()) {
    window.history.pushState({ view: 'home' }, '', '/')
  }
}

export { PUBLIC_VIEW_PATHS }
