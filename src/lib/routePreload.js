/**
 * Precarga de secciones: que navegar no espere la descarga.
 *
 * Cada sección es un chunk aparte (lazyWithRetry). Sin precarga, el chunk se
 * pide recién al tocar el link y la página muestra el skeleton mientras baja
 * (medido con 4G lenta y CPU ×4: 0,5 s a Récords, 2,7 s a Resultados).
 *
 * Dos momentos:
 * - Intención: al pasar el mouse, enfocar o apoyar el dedo sobre un link con
 *   `data-preload-view`, o sobre un `<a href>` interno. Desde ese gesto hasta
 *   el click pasan ~100–300 ms, que alcanzan para casi cualquier sección.
 * - Ocio: después de la carga, de a una y en momentos libres, las secciones
 *   del menú principal. Nunca con ahorro de datos ni en 2G: ahí solo la
 *   intención.
 *
 * Con la intención también se piden los DATOS de la página (si los tiene, por
 * `setViewDataPrefetcher`): llegan junto con el código y la página se pinta
 * sin "Cargando…". En el ocio no: serían pedidos a la API de cada visitante
 * para páginas que quizás no abra.
 */

const DATA_PREFETCH_GAP_MS = 5000

const registry = new Map()
const requested = new Set()
const dataRequestedAt = new Map()
let dataPrefetcher = null
let warmDataPrefetcher = null
const WARM_DATA = Symbol('warm-data')

/**
 * `prefetch(view)`: pide los datos de la vista (resourceCache se encarga de no
 * repetir). `warm()`: baja de antemano el código que los pide, para que el
 * primer gesto no espere ese chunk; corre primero en el ocio.
 */
export function setViewDataPrefetcher(prefetch, { warm } = {}) {
  dataPrefetcher = typeof prefetch === 'function' ? prefetch : null
  warmDataPrefetcher = typeof warm === 'function' ? warm : null
}

function prefetchViewData(view) {
  if (!dataPrefetcher) return
  // El puntero pasa varias veces por el mismo link: un pedido cada tanto alcanza.
  const last = dataRequestedAt.get(view) ?? 0
  if (Date.now() - last < DATA_PREFETCH_GAP_MS) return
  dataRequestedAt.set(view, Date.now())
  Promise.resolve()
    .then(() => dataPrefetcher(view))
    .catch(() => {})
}

/** `views`: `{ vista: ComponenteLazy }`; solo cuentan los que tienen `preload`. */
export function registerViewPreloads(views) {
  for (const [view, Component] of Object.entries(views ?? {})) {
    if (typeof Component?.preload === 'function') registry.set(view, Component.preload)
  }
}

/**
 * Baja la sección si no se pidió antes (y pide sus datos). Devuelve si había
 * código que bajar.
 */
export function preloadView(view) {
  if (!view) return false
  prefetchViewData(view)
  if (requested.has(view)) return false
  const preload = registry.get(view)
  if (!preload) return false
  requested.add(view)
  preload().then((ok) => {
    // Falló (sin red): que el próximo gesto lo vuelva a intentar.
    if (!ok) requested.delete(view)
  })
  return true
}

export function shouldPrefetchOnIdle(connection = globalThis.navigator?.connection) {
  if (!connection) return true
  if (connection.saveData) return false
  return !/(^|-)2g$/.test(String(connection.effectiveType ?? ''))
}

function onIdle(callback, timeout) {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(callback, { timeout })
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(callback, 400)
  return () => window.clearTimeout(id)
}

/**
 * En momentos ociosos baja `views` en orden, una por vez (no compite con lo
 * que la página está cargando). Arranca `startDelayMs` después de llamarla.
 * Devuelve una función para cancelar.
 */
export function prefetchViewsWhenIdle(views, { startDelayMs = 2500 } = {}) {
  if (typeof window === 'undefined' || !shouldPrefetchOnIdle()) return () => {}
  const queue = [...(warmDataPrefetcher ? [WARM_DATA] : []), ...views]
  let cancelIdle = () => {}
  let stopped = false

  const next = () => {
    if (stopped) return
    const view = queue.shift()
    if (!view) return
    cancelIdle = onIdle(() => {
      if (stopped) return
      if (view === WARM_DATA) {
        Promise.resolve()
          .then(warmDataPrefetcher)
          .catch(() => {})
          .finally(next)
        return
      }
      const preload = registry.get(view)
      if (!preload || requested.has(view)) {
        next()
        return
      }
      requested.add(view)
      preload().then((ok) => {
        if (!ok) requested.delete(view)
        next()
      })
    }, 4000)
  }

  const startTimer = window.setTimeout(next, startDelayMs)
  return () => {
    stopped = true
    window.clearTimeout(startTimer)
    cancelIdle()
  }
}

function viewFromTarget(target, resolvePath) {
  if (!(target instanceof Element)) return null
  const marked = target.closest('[data-preload-view]')
  if (marked) return marked.getAttribute('data-preload-view')
  const anchor = target.closest('a[href]')
  if (!anchor || !resolvePath) return null
  let url
  try {
    url = new URL(anchor.getAttribute('href'), window.location.href)
  } catch {
    return null
  }
  if (url.origin !== window.location.origin) return null
  return resolvePath(url.pathname)
}

/**
 * Un solo listener en el documento: cualquier link marcado (o `<a href>`
 * interno) precarga su sección al primer gesto de intención.
 * `resolvePath(pathname)` traduce un href a vista.
 */
export function listenForPreloadIntent({ resolvePath } = {}) {
  if (typeof document === 'undefined') return () => {}
  const handle = (event) => {
    const view = viewFromTarget(event.target, resolvePath)
    if (view) preloadView(view)
  }
  const options = { passive: true, capture: true }
  document.addEventListener('pointerover', handle, options)
  document.addEventListener('focusin', handle, options)
  document.addEventListener('touchstart', handle, options)
  return () => {
    document.removeEventListener('pointerover', handle, options)
    document.removeEventListener('focusin', handle, options)
    document.removeEventListener('touchstart', handle, options)
  }
}

/** Solo para tests. */
export function resetRoutePreloads() {
  registry.clear()
  requested.clear()
  dataRequestedAt.clear()
  dataPrefetcher = null
  warmDataPrefetcher = null
}
