/**
 * checkinSyncConfig.js — PLU ARG
 *
 * Parámetros de la cola de puerta. El servidor sigue siendo quien decide si
 * el ingreso vale (`FOR UPDATE` + unique → PLU06). Acá solo se acota cuántos
 * pedidos salen juntos y cada cuánto se reintenta uno que no tuvo respuesta.
 */

export const CHECKIN_SYNC = Object.freeze({
  intervalMs: 25_000,
  concurrency: 4,
  // Tres fallos transitorios y el puesto sigue: el ingreso queda en el
  // teléfono y el operador puede reintentar el envío sin frenar la fila.
  maxAttempts: 3,
  liveRetryDelaysMs: Object.freeze([250, 500]),
  baseDelayMs: 2_000,
  maxDelayMs: 60_000,
  jitterRatio: 0.2,
  snapshotTtlMs: 2 * 60_000,
  // Si la red no contesta en este tiempo, se muestra la foto local y el
  // servidor corrige el veredicto cuando llega. No es la validez del QR.
  scanBudgetMs: 800,
  // Tope de cada pedido de la puerta (preview, credencial, registrar). Un
  // pedido colgado no puede dejar a la fila esperando: pasado esto el puesto
  // usa la lista local o encola el ingreso.
  doorRequestTimeoutMs: 4_000,
  // Tope de la carga del puesto (GET /checkin/station/:slug, lectura
  // idempotente). Con los 4 s de arriba, una red de 4–5 s de ida y vuelta (o
  // el primer pedido a una función fría) vencía SIEMPRE: el puesto recién
  // abierto quedaba en "No se pudo conectar" para siempre y la lista para
  // trabajar sin señal nunca bajaba, porque baja después de una carga buena.
  // No frena escaneos: el refresco se saltea si hay uno en curso.
  stationLoadTimeoutMs: 10_000,
  // Tope de cada ingreso que sube la cola. Sin él valía el de 30 s de
  // `apiRequest`: con el AP del estadio vivo y sin salida a internet, cada
  // entrada esperaba medio minuto y una cola de cientos tardaba media hora.
  syncRequestTimeoutMs: 8_000,
  // Una lista guardada hace más de un día y medio ya no describe el evento:
  // se descarta al leerla.
  allowlistMaxAgeMs: 36 * 60 * 60_000,
  // Cada cuánto vuelven a la cola los agotados con el puesto abierto. Antes
  // sólo volvían con el evento 'online' o con "Reintentar": con el wifi
  // "conectado" y el servidor intermitente, ese evento no llega nunca y los
  // ingresos quedaban trabados hasta perderse a medianoche.
  exhaustedReopenMs: 5 * 60_000,
})

/**
 * ¿Toca reabrir los agotados? Hay alguno (en la cola, no pendiente de salir),
 * hay señal, y pasó el intervalo desde la última vez.
 */
export function shouldReopenExhausted({ pending, due, online, lastReopenAt, now, everyMs = CHECKIN_SYNC.exhaustedReopenMs }) {
  if (!online || !(pending > due)) return false
  return !Number.isFinite(lastReopenAt) || now - lastReopenAt >= everyMs
}

/**
 * Espera antes del próximo intento. `attemptCount` es el que acaba de fallar
 * (1 = primer fallo). `random` devuelve [0, 1) para poder fijar el jitter en tests.
 */
export function nextRetryDelayMs(attemptCount, random = Math.random) {
  const exponent = Math.max(0, Number(attemptCount) - 1)
  const exponential = CHECKIN_SYNC.baseDelayMs * 2 ** exponent
  const capped = Math.min(CHECKIN_SYNC.maxDelayMs, exponential)
  const jitter = capped * CHECKIN_SYNC.jitterRatio * random()
  return Math.round(capped + jitter)
}

/** La foto local todavía sirve: no hace falta bajar la lista de nuevo. */
export function isSnapshotFresh(downloadedAt, now = Date.now()) {
  if (!downloadedAt) return false
  const downloaded = Date.parse(downloadedAt)
  if (Number.isNaN(downloaded)) return false
  const age = now - downloaded
  return age >= 0 && age < CHECKIN_SYNC.snapshotTtlMs
}
