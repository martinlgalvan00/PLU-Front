import { announceAppUpdate, isAppUpdateReady } from './appUpdateNotice.js'
import { canReloadUnasked, trackPageEdits } from './appUpdatePolicy.js'
import { whenDoorIdle } from './doorActivity.js'

/**
 * Cada deploy a main llega a todos los teléfonos abiertos en minutos.
 *
 * El build publica `/version.json` con su identificador (el commit en Vercel).
 * La app lo compara con el que trae compilado: si cambió, hay versión nueva y
 * la pestaña se recarga sola. Antes la única vía era el chequeo horario del
 * service worker (checkinServiceWorkerUpdate.js): un arreglo de la víspera
 * podía tardar una hora en llegar a una puerta.
 *
 * Es un archivo estático (lo sirve la CDN): preguntar cada 2 minutos no gasta
 * funciones del servidor.
 *
 * La recarga espera a que sea segura:
 * - la puerta sin un ingreso en pantalla ni en vuelo (`whenDoorIdle`);
 * - nadie escribiendo en un campo (no se pierde lo que está tipeando);
 * - fuera de la puerta, nada escrito ni elegido en la página desde que abrió
 *   (appUpdatePolicy.js, la misma regla del service worker). Si había algo,
 *   no recarga: baja el worker nuevo y aparece el aviso «Actualizar ahora»;
 * - con señal hasta el servidor (recargar sin red deja la puerta sin app).
 * Antes de recargar activa el service worker nuevo: si no, la recarga la
 * servía el index viejo del precache, con chunks que ya no existen.
 *
 * Una sola recarga por versión y por pestaña: si después de recargar el
 * identificador sigue sin coincidir (la CDN todavía propagando), no insiste.
 */

export const CHECK_INTERVAL_MS = 2 * 60_000
const TYPING_RETRY_MS = 30_000
const SW_ACTIVATE_TIMEOUT_MS = 10_000
const RELOADED_KEY = 'plu-app-version-reloaded-for'
const VERSION_URL = '/version.json'

const DEV_BUILD = 'dev'

export function currentBuildId() {
  const build = import.meta.env.VITE_PLU_BUILD_ID
  return typeof build === 'string' && build ? build : DEV_BUILD
}

/** Lo que dice `/version.json`, o null si no se pudo leer. */
export async function fetchDeployedBuild(fetchImpl = globalThis.fetch) {
  try {
    const response = await fetchImpl(`${VERSION_URL}?t=${Date.now()}`, { cache: 'no-store' })
    if (!response.ok) return null
    const body = await response.json()
    return typeof body?.build === 'string' && body.build ? body.build : null
  } catch {
    return null
  }
}

/** Hay que recargar: versión distinta y todavía no se recargó por ella. */
export function shouldReloadFor(deployed, { current = currentBuildId(), storage } = {}) {
  if (!deployed || current === DEV_BUILD || deployed === current) return false
  try {
    return storage?.getItem(RELOADED_KEY) !== deployed
  } catch {
    return false
  }
}

export function isTyping(doc = globalThis.document) {
  const el = doc?.activeElement
  if (!el) return false
  if (el.isContentEditable) return true
  const tag = String(el.tagName || '').toLowerCase()
  if (tag === 'textarea' || tag === 'select') return true
  if (tag !== 'input') return false
  const type = String(el.getAttribute?.('type') || 'text').toLowerCase()
  return !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file'].includes(
    type,
  )
}

async function serverReachable() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false
  const deployed = await fetchDeployedBuild()
  return deployed !== null
}

/**
 * Activa el service worker nuevo (si hay) y espera a que tome el control.
 * Devuelve si la pestaña tiene un worker registrado.
 */
async function activateNewServiceWorker() {
  const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : null
  if (!sw?.getRegistration) return false
  try {
    const registration = await sw.getRegistration()
    if (!registration) return false
    const changed = new Promise((resolve) => {
      sw.addEventListener('controllerchange', resolve, { once: true })
      setTimeout(resolve, SW_ACTIVATE_TIMEOUT_MS)
    })
    await registration.update()
    // Sin worker nuevo en camino no hay controllerchange que esperar.
    if (registration.installing || registration.waiting) await changed
    return true
  } catch {
    // Sin worker o sin red para bajarlo: la recarga va igual a la red.
    return false
  }
}

export function startAppVersionWatch({
  storage = globalThis.sessionStorage,
  reload = () => window.location.reload(),
} = {}) {
  if (typeof window === 'undefined' || currentBuildId() === DEV_BUILD) return () => {}
  trackPageEdits()

  let applying = false
  let stopped = false

  function reloadWhenSafe(deployed) {
    if (applying || stopped) return
    applying = true
    whenDoorIdle(async () => {
      if (isTyping()) {
        applying = false
        setTimeout(() => check(), TYPING_RETRY_MS)
        return
      }
      if (!(await serverReachable())) {
        applying = false
        return
      }
      if (!canReloadUnasked()) {
        // Hay algo cargado: no se recarga. Con worker, al activarse el nuevo
        // checkinServiceWorkerUpdate.js muestra el aviso (y «Actualizar ahora»
        // ya no cae en el index viejo del precache). Sin worker, se avisa acá.
        const hasWorker = await activateNewServiceWorker()
        if (!hasWorker) announceAppUpdate()
        applying = false
        return
      }
      try {
        storage?.setItem(RELOADED_KEY, deployed)
      } catch {
        applying = false
        return
      }
      await activateNewServiceWorker()
      // Mientras se esperaba al worker pudo empezar a escribir.
      if (!canReloadUnasked()) {
        applying = false
        announceAppUpdate()
        return
      }
      reload()
    })
  }

  async function check() {
    if (stopped || applying || isAppUpdateReady()) return
    if (document.visibilityState !== 'visible' || navigator.onLine === false) return
    const deployed = await fetchDeployedBuild()
    if (shouldReloadFor(deployed, { storage })) reloadWhenSafe(deployed)
  }

  const timer = setInterval(check, CHECK_INTERVAL_MS)
  const onVisible = () => {
    if (document.visibilityState === 'visible') void check()
  }
  const onOnline = () => void check()
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('online', onOnline)
  // Primera mirada al rato de arrancar, sin competir con la carga inicial.
  const first = setTimeout(() => void check(), 15_000)

  return () => {
    stopped = true
    clearInterval(timer)
    clearTimeout(first)
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('online', onOnline)
  }
}
