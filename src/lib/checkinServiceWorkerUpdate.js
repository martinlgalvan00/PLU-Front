import { env } from '../config/env.js'
import { whenDoorIdle } from './doorActivity.js'

// Una puerta abierta es una SPA que no navega: el navegador no vuelve a mirar
// sw.js por su cuenta y un arreglo desplegado nunca llegaría a los teléfonos
// que ya están operando. Se pregunta cada hora, solo con señal y a la vista.
const UPDATE_CHECK_INTERVAL_MS = 60 * 60_000
// Reintento de aplicar la versión nueva cuando no se pudo por falta de señal.
const APPLY_RETRY_MS = 60_000
const REACHABILITY_TIMEOUT_MS = 4_000

/**
 * Hay salida real al servidor. `navigator.onLine` solo dice que hay red local:
 * con el AP del estadio vivo y sin internet da true igual.
 */
async function serverReachable() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REACHABILITY_TIMEOUT_MS)
  try {
    const response = await fetch(`${env.apiUrl}/api/health`, {
      cache: 'no-store',
      signal: controller.signal,
    })
    return response.ok
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Una versión nueva no se activa sola: se aplica (y recarga) recién cuando la
 * puerta no tiene un ingreso en pantalla ni en vuelo, Y hay señal hasta el
 * servidor. Recargar sin señal deja la puerta sin sesión ni lista hasta que
 * vuelva la red: es preferible seguir con la versión vieja un rato más. Fuera
 * de la puerta eso es inmediato, como antes.
 *
 * Recibe `registerSW` de `virtual:pwa-register` (solo existe en el build).
 */
export function setupCheckinServiceWorker(registerSW) {
  let pending = false

  function applyWhenSafe() {
    whenDoorIdle(() => {
      void serverReachable().then((reachable) => {
        if (reachable) {
          void updateSW(true)
          return
        }
        const retry = () => {
          window.removeEventListener('online', retry)
          clearTimeout(timer)
          applyWhenSafe()
        }
        const timer = setTimeout(retry, APPLY_RETRY_MS)
        window.addEventListener('online', retry)
      })
    })
  }

  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      if (pending) return
      pending = true
      applyWhenSafe()
    },
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return
      setInterval(() => {
        if (document.visibilityState !== 'visible' || navigator.onLine === false) return
        registration.update().catch(() => {
          // Sin señal o con el servidor caído: se vuelve a preguntar en la próxima vuelta.
        })
      }, UPDATE_CHECK_INTERVAL_MS)
    },
  })
  return updateSW
}
