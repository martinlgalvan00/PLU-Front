/**
 * Si la puerta está en medio de un ingreso. Un deploy nuevo no recarga la
 * pestaña mientras hay un resultado en pantalla o un registro en vuelo: espera
 * a que el puesto quede libre.
 */
let busy = false
const waiters = new Set()
const listeners = new Set()

export function setDoorBusy(next) {
  const changed = busy !== Boolean(next)
  busy = Boolean(next)
  if (changed) for (const listener of [...listeners]) listener(busy)
  if (busy) return
  for (const run of [...waiters]) {
    waiters.delete(run)
    run()
  }
}

export function isDoorBusy() {
  return busy
}

/** Corre `run` ya si la puerta está libre, o apenas se libere. Devuelve cómo cancelarlo. */
export function whenDoorIdle(run) {
  if (!busy) {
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
