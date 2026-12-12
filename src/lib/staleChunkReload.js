import { announceAppUpdate } from './appUpdateNotice.js'
import { canReloadUnasked, trackPageEdits } from './appUpdatePolicy.js'

const RELOAD_KEY = 'plu-stale-chunk-reload-at'
const RELOAD_COOLDOWN_MS = 30_000

/**
 * Una pestaña abierta antes de un deploy pide chunks con hashes que ya no
 * existen. Vite avisa con `vite:preloadError`: se recarga una sola vez para
 * traer el index nuevo. El enfriamiento evita un bucle si el chunk falla por
 * otra razón (sin señal, servidor caído): en ese caso el error sigue su curso
 * y lo muestra la pantalla de error.
 */
export function shouldReloadForStaleChunk({ storage, now = Date.now(), online = true } = {}) {
  if (!online) return false
  let last = 0
  try {
    last = Number(storage?.getItem(RELOAD_KEY)) || 0
  } catch {
    return false
  }
  if (now - last < RELOAD_COOLDOWN_MS) return false
  try {
    storage?.setItem(RELOAD_KEY, String(now))
  } catch {
    return false
  }
  return true
}

/**
 * Con algo escrito o elegido en la página (fuera de la puerta) no recarga:
 * al volver a la pestaña la app precarga secciones, y tras un deploy esos
 * chunks ya no existen — recargar ahí borraba un formulario a medio cargar.
 * Avisa la versión nueva (appUpdatePolicy.js, la misma regla del service
 * worker y de /version.json). Una precarga que falla no rompe nada; abrir una
 * sección que no bajó muestra la pantalla de error, que recarga al reintentar.
 */
export function reloadOnStaleChunks() {
  if (typeof window === 'undefined') return
  trackPageEdits()
  window.addEventListener('vite:preloadError', (event) => {
    if (navigator.onLine === false) return
    if (!canReloadUnasked()) {
      announceAppUpdate()
      return
    }
    const reload = shouldReloadForStaleChunk({
      storage: window.sessionStorage,
      online: navigator.onLine !== false,
    })
    if (!reload) return
    event.preventDefault()
    window.location.reload()
  })
}
