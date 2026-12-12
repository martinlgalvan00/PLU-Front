/**
 * Si la puerta está en medio de un ingreso. Un deploy nuevo no recarga la
 * pestaña mientras hay un resultado en pantalla o un registro en vuelo: espera
 * a que el puesto quede libre.
 */
let busy = false
// Tomas que no son del escáner (la hoja de venta en puerta abierta): el
// escáner apaga `busy` al terminar cada ingreso y no puede liberar una venta
// a medias que sigue en pantalla.
let holds = 0
let lastNotified = false
const waiters = new Set()
const listeners = new Set()

function occupied() {
  return busy || holds > 0
}

function settle() {
  const now = occupied()
  if (now !== lastNotified) {
    lastNotified = now
    for (const listener of [...listeners]) listener(now)
  }
  if (now) return
  for (const run of [...waiters]) {
    waiters.delete(run)
    run()
  }
}

export function setDoorBusy(next) {
  busy = Boolean(next)
  settle()
}

/**
 * Ocupa la puerta hasta que se llame a la función que devuelve (idempotente).
 * Una versión nueva no recarga la pestaña mientras haya una toma abierta.
 */
export function acquireDoorBusy() {
  holds += 1
  settle()
  let released = false
  return () => {
    if (released) return
    released = true
    holds = Math.max(0, holds - 1)
    settle()
  }
}

export function isDoorBusy() {
  return occupied()
}

/** Corre `run` ya si la puerta está libre, o apenas se libere. Devuelve cómo cancelarlo. */
export function whenDoorIdle(run) {
  if (!occupied()) {
    run()
    return () => {}
  }
  waiters.add(run)
  return () => waiters.delete(run)
}

/** Avisa cada cambio de ocupado/libre (el pulso se esconde con un ingreso en pantalla). */
export function subscribeDoorBusy(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/*
 * Si en esta pestaña hay una superficie de puerta abierta (check-in o puesto
 * de Seguridad). Ahí una versión nueva se aplica sola con el puesto libre;
 * en el resto de la app se avisa y decide el usuario.
 */
let doorSurfaces = 0
const surfaceListeners = new Set()

function notifySurface(active) {
  for (const listener of [...surfaceListeners]) listener(active)
}

/** Marca una superficie de puerta montada. Devuelve cómo desmarcarla. */
export function enterDoorSurface() {
  doorSurfaces += 1
  if (doorSurfaces === 1) notifySurface(true)
  let left = false
  return () => {
    if (left) return
    left = true
    doorSurfaces = Math.max(0, doorSurfaces - 1)
    if (doorSurfaces === 0) notifySurface(false)
  }
}

export function isDoorSurfaceActive() {
  return doorSurfaces > 0
}

/** Avisa cuando se abre o se cierra la última superficie de puerta. */
export function subscribeDoorSurface(listener) {
  surfaceListeners.add(listener)
  return () => surfaceListeners.delete(listener)
}
