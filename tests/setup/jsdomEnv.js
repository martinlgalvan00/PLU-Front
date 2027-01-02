// `globals` está apagado en vitest.config.js: los hooks se importan, no se
// asumen en el scope.
import { beforeEach } from 'vitest'
import { registerAdminMessages } from '../../src/i18n/adminMessages.js'
import adminEs from '../../src/i18n/locales/admin.es.js'
import adminEn from '../../src/i18n/locales/admin.en.js'
import { resetMemoryCaches } from '../../src/lib/memoryCaches.js'

// jsdom no implementa ResizeObserver. Los componentes de antd (Table, Menu
// colapsable, Select) lo usan internamente para medir su propio tamaño, y
// sin este stub cualquier test que renderice uno de esos componentes
// revienta con "ResizeObserver is not defined" en vez de fallar por una
// aserción real. Tests puntuales que necesitan simular una medida concreta
// siguen pisando `globalThis.ResizeObserver` y restaurándolo en su propio
// `afterEach` (ver detailTabs.render.test.jsx, adminFilters.render.test.jsx).
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}

// jsdom tampoco implementa pseudo-elementos en getComputedStyle: toda llamada
// con segundo argumento emite "Not implemented: window.getComputedStyle(elt,
// pseudoElt)" por la consola virtual. antd la usa para medir el scrollbar de
// Table (@rc-component/util/getScrollBarSize hace
// `getComputedStyle(el, '::-webkit-scrollbar')`), así que un puñado de tablas
// ensucia la corrida con decenas de errores que no pertenecen a ningún test y
// que vitest cuenta aparte de las aserciones. Se ignora el pseudo-elemento: la
// medida queda en 0, que es lo que jsdom reporta para todo lo que no tiene
// layout, y es exactamente el fallback que antd ya maneja.
if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
  const nativeGetComputedStyle = window.getComputedStyle.bind(window)
  window.getComputedStyle = (element, pseudoElement) =>
    pseudoElement ? nativeGetComputedStyle(element) : nativeGetComputedStyle(element)
}

// jsdom tampoco implementa matchMedia. antd lo usa para su Grid interno
// (useBreakpoint, detrás de componentes como Menu/Layout) incluso cuando el
// test no pregunta nada responsive a propósito.
if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false
    },
  })
}

// La validación de sesión tiene caché en memoria por proceso
// (server/lib/sessionCache.js). Los tests de API montan la app muchas veces en
// el mismo worker y comparten esa instancia, igual que los rate limiters: sin
// vaciarla entre tests, una sesión que un caso dejó cacheada sigue contestando
// en el siguiente y lo hace pasar (o fallar) por el estado del anterior.
//
// El import es dinámico y tolerante a fallos porque este setup también corre
// para tests puramente de frontend, que no tienen por qué poder resolver un
// módulo del server.
beforeEach(async () => {
  try {
    const { resetSessionCaches } = await import('../../server/lib/sessionCache.js')
    resetSessionCaches()
  } catch {
    // Sin módulo de server disponible no hay caché que vaciar.
  }
})

// Los textos del panel se cargan aparte del bundle público (adminMessages.js).
// En los tests se registran de entrada: los componentes del panel se montan
// sin pasar por la ruta que los pide.

registerAdminMessages('es', adminEs)
registerAdminMessages('en', adminEn)

// Las cuentas de cobro se cachean un minuto entre pantallas: cada test arranca
// sin caché para que sus propios dobles de red manden. El registro no importa
// ningún servicio, así que no adelanta la carga de `api.js` a los `vi.doMock`.
beforeEach(() => {
  resetMemoryCaches()
  // Los filtros persistidos en querystring no pueden filtrar entre tests.
  if (typeof window !== 'undefined' && window.location.search) {
    window.history.replaceState(window.history.state, '', window.location.pathname)
  }
})
