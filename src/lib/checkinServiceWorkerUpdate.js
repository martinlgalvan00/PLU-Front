import { env } from '../config/env.js'
import { announceAppUpdate } from './appUpdateNotice.js'
import { canReloadUnasked, trackPageEdits } from './appUpdatePolicy.js'
import { subscribeDoorSurface, whenDoorIdle } from './doorActivity.js'

// La app es una SPA que no navega: el navegador no vuelve a mirar sw.js por su
// cuenta y un deploy nunca llegaría a una pestaña abierta. Se pregunta cada
// 15 minutos y al volver a la pestaña, solo con señal y a la vista.
const UPDATE_CHECK_INTERVAL_MS = 15 * 60_000
// Al volver del banco, de WhatsApp o del mail (#261): con un mínimo para no
// repetirlo al ir y venir rápido.
const VISIBLE_RECHECK_MIN_GAP_MS = 60_000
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
 * Qué pasa cuando hay una versión nueva desplegada:
 *
 * - Puerta (check-in o puesto de Seguridad abierto en la pestaña): se recarga
 *   sola, recién con el puesto libre (sin un ingreso en pantalla ni en vuelo)
 *   y con señal hasta el servidor. Recargar sin señal deja la puerta sin
 *   sesión ni lista hasta que vuelva la red.
 * - Fuera de la puerta, si no se escribió ni eligió nada en la página desde
 *   que abrió: se recarga sola, con la misma condición de señal. Cubre también
 *   la página que abrió con el index viejo del precache.
 * - Si había algo cargado: no se recarga. Un aviso ofrece actualizar, para no
 *   perder un formulario o un checkout a medio completar.
 *
 * La regla es la misma que usa appVersionWatch.js (appUpdatePolicy.js).
 *
 * El worker se activa solo apenas se instala (skipWaiting en vite.config.js),
 * así que la señal es `onNeedReload` del modo autoUpdate. Recibe `registerSW`
 * de `virtual:pwa-register` (solo existe en el build).
 */
export function setupCheckinServiceWorker(registerSW, options = {}) {
  const reload = options.reload ?? (() => window.location.reload())
  const now = options.now ?? (() => Date.now())
  let stage = 'idle' // 'idle' | 'applying' | 'announced'
  trackPageEdits()

  function announce() {
    stage = 'announced'
    announceAppUpdate()
    // Si después se abre la puerta en esta misma pestaña, se aplica sola.
    const stop = subscribeDoorSurface((active) => {
      if (!active || stage !== 'announced') return
      stop()
      apply()
    })
  }

  function apply() {
    stage = 'applying'
    whenDoorIdle(() => {
      void serverReachable().then((reachable) => {
        if (reachable) {
          // Mientras se esperaba la señal pudo empezar a escribir.
          if (canReloadUnasked()) reload()
          else announce()
          return
        }
        const retry = () => {
          window.removeEventListener('online', retry)
          clearTimeout(timer)
          apply()
        }
        const timer = setTimeout(retry, APPLY_RETRY_MS)
        window.addEventListener('online', retry)
      })
    })
  }

  function onNewVersion() {
    if (stage !== 'idle') return
    if (canReloadUnasked()) apply()
    else announce()
  }

  return registerSW({
    immediate: true,
    onNeedReload: onNewVersion,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return
      let lastCheckAt = now()
      const check = () => {
        if (document.visibilityState !== 'visible' || navigator.onLine === false) return
        lastCheckAt = now()
        registration.update().catch(() => {
          // Sin señal o con el servidor caído: se vuelve a preguntar en la próxima vuelta.
        })
      }
      setInterval(check, UPDATE_CHECK_INTERVAL_MS)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return
        if (now() - lastCheckAt < VISIBLE_RECHECK_MIN_GAP_MS) return
        check()
      })
    },
  })
}
