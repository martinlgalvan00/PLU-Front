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

export function reloadOnStaleChunks() {
  if (typeof window === 'undefined') return
  window.addEventListener('vite:preloadError', (event) => {
    const reload = shouldReloadForStaleChunk({
      storage: window.sessionStorage,
      online: navigator.onLine !== false,
    })
    if (!reload) return
    event.preventDefault()
    window.location.reload()
  })
}
