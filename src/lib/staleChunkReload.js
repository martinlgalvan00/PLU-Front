import { announceAppUpdate } from './appUpdateNotice.js'
import { canReloadUnasked, trackPageEdits } from './appUpdatePolicy.js'

const RELOAD_KEY = 'plu-stale-chunk-reload-at'
const RELOAD_COOLDOWN_MS = 30_000
// Lo que tarda en irse la página una vez pedida la recarga. Si algo la frena
// (un `beforeunload`), pasado este plazo los errores vuelven a verse.
const PENDING_WINDOW_MS = 10_000

let reloadStartedAt = 0

/**
 * Ya se decidió recargar por un chunk viejo. Con `preventDefault` en
 * `vite:preloadError`, el `import()` que falló no rechaza: resuelve
 * `undefined`, y quien lo pidió (abrir una sección, descargar un PDF) rompe
 * con "reading 'default'" o similar seguido de la recarga. Ese error no es
 * real: no se muestra (lazyWithRetry, PageErrorBoundary, las descargas) ni se
 * reporta (clientErrorReporter).
 */
export function isStaleChunkReloadPending(now = Date.now()) {
  return reloadStartedAt > 0 && now - reloadStartedAt < PENDING_WINDOW_MS
}

export function reloadForStaleChunk(reload = () => window.location.reload()) {
  reloadStartedAt = Date.now()
  reload()
}

/** Solo para tests. */
export function __resetStaleChunkReload() {
  reloadStartedAt = 0
}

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
    reloadForStaleChunk()
  })
}
