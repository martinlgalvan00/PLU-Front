/**
 * Hora de la puerta corregida con la del servidor.
 *
 * El reloj del teléfono decide vigencias, cuentas regresivas y el día de un
 * ingreso offline. Un equipo con la hora mal configurada dejaba pasar un QR
 * vencido o rechazaba uno vigente aunque hubiera señal. Las respuestas de la
 * puerta traen `serverNow`: acá queda la diferencia con el reloj local y
 * `doorNow()` la aplica. Sin ninguna respuesta todavía, manda el teléfono.
 */

let offsetMs = 0
let known = false

// La corrección sobrevive a una recarga sin señal: sin esto, el teléfono con
// la hora mal volvía a decidir vigencias y el día de los ingresos con su
// reloj, y una lista "vencida" por el reloj adelantado se borraba.
const STORAGE_KEY = 'plu:door-clock'
const PERSISTED_MAX_AGE_MS = 48 * 60 * 60 * 1000

function storage() {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function restorePersisted() {
  try {
    const saved = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? 'null')
    if (!Number.isFinite(saved?.offsetMs) || !Number.isFinite(saved?.savedAt)) return
    if (Math.abs(Date.now() - saved.savedAt) > PERSISTED_MAX_AGE_MS) return
    offsetMs = saved.offsetMs
    known = true
  } catch {
    // Sin almacenamiento o con un valor roto: manda el teléfono.
  }
}

restorePersisted()

/**
 * Registra la hora que mandó el servidor. La respuesta tardó en viajar: se
 * compara contra el punto medio entre el envío y la llegada.
 */
export function noteServerNow(serverNow, { sentAt = null, receivedAt = Date.now() } = {}) {
  const server = Date.parse(String(serverNow ?? ''))
  if (!Number.isFinite(server)) return false
  const received = Number.isFinite(receivedAt) ? receivedAt : Date.now()
  const sent = Number.isFinite(sentAt) && sentAt <= received ? sentAt : received
  offsetMs = Math.round(server - (sent + received) / 2)
  known = true
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify({ offsetMs, savedAt: Date.now() }))
  } catch {
    // Almacenamiento lleno o bloqueado: la corrección vale igual en memoria.
  }
  return true
}

/** Milisegundos epoch con la corrección del servidor (o la hora local si no hay). */
export function doorNow() {
  return Date.now() + offsetMs
}

export function doorDate() {
  return new Date(doorNow())
}

export function doorClockOffsetMs() {
  return known ? offsetMs : null
}

/** Sólo para tests. */
export function resetDoorClock() {
  offsetMs = 0
  known = false
  try {
    storage()?.removeItem(STORAGE_KEY)
  } catch {
    // nada que limpiar
  }
}
