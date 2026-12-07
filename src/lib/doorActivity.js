/**
 * Si la puerta está en medio de un ingreso. Un deploy nuevo no recarga la
 * pestaña mientras hay un resultado en pantalla o un registro en vuelo: espera
 * a que el puesto quede libre.
 */
let busy = false
const waiters = new Set()

export function setDoorBusy(next) {
  busy = Boolean(next)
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
