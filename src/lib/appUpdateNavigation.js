import { isAppUpdateReady } from './appUpdateNotice.js'
import { resolvePathnamePublicView } from './canonicalPaths.js'

/**
 * Vistas públicas que la URL reconstruye enteras: llegar a una de ellas con
 * una carga completa no pierde nada (el carrito vive en localStorage). Quedan
 * afuera el checkout, el login/registro (llevan un destino pendiente en
 * memoria), el perfil (la pestaña no está en la URL) y el panel.
 */
const RELOAD_SAFE_VIEWS = new Set([
  'home',
  'events',
  'tickets',
  'members',
  'rulebook',
  'results',
  'records',
  'shop',
  'community',
  'faq',
  'contact',
  'resources',
  'team',
  'sponsors',
  'standards',
  'national',
])

/**
 * Con una versión nueva lista y no aplicada (la pestaña estaba en uso), la
 * próxima navegación interna a una vista pública se vuelve una carga entera:
 * así nadie se queda horas con la versión vieja aunque no toque el aviso.
 */
export function shouldReloadOnNavigation(
  view,
  { ready = isAppUpdateReady(), pathname = window.location.pathname } = {},
) {
  if (!ready || !RELOAD_SAFE_VIEWS.has(view)) return false
  return resolvePathnamePublicView(pathname) === view
}
