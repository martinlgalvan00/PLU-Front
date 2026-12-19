/**
 * Hay una versión nueva de la app lista y no se aplicó sola porque el usuario
 * ya estaba usando la página (ver checkinServiceWorkerUpdate.js). El aviso
 * flotante (AppUpdateNotice) le ofrece actualizar cuando le quede cómodo.
 */
export const APP_UPDATE_READY_EVENT = 'plu:app-update-ready'

let ready = false

export function announceAppUpdate() {
  if (ready) return
  ready = true
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(APP_UPDATE_READY_EVENT))
}

export function isAppUpdateReady() {
  return ready
}
