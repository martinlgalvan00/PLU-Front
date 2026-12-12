import { isDoorSurfaceActive } from './doorActivity.js'

/**
 * Una sola regla para las dos vías que detectan un deploy (el service worker en
 * checkinServiceWorkerUpdate.js y /version.json en appVersionWatch.js): cuándo
 * se puede recargar sin preguntar.
 *
 * - Con la puerta abierta en la pestaña, sí: el que decide es el puesto libre
 *   (`whenDoorIdle`) y la señal.
 * - Fuera de la puerta, solo si no se escribió ni eligió nada en la página
 *   desde que abrió. Mirar solo el campo con foco no alcanza: quien cargó dos
 *   asistentes en /entradas y fue a WhatsApp a buscar un DNI vuelve sin foco
 *   en ningún campo, y una recarga le borra el formulario. En ese caso se
 *   avisa (AppUpdateNotice) y la versión entra al tocar «Actualizar ahora» o
 *   al pasar a otra vista pública (appUpdateNavigation.js).
 */
let edited = false
let tracking = false

/** Empieza a mirar `input`/`change` en toda la página. Idempotente. */
export function trackPageEdits(doc = typeof document !== 'undefined' ? document : null) {
  if (tracking || !doc) return
  tracking = true
  const mark = () => {
    edited = true
  }
  doc.addEventListener('input', mark, true)
  doc.addEventListener('change', mark, true)
}

export function hasPageEdits() {
  return edited
}

export function canReloadUnasked() {
  return isDoorSurfaceActive() || !edited
}
