/**
 * Ritmo de la puerta del Command Center — PLU ARG
 *
 * `staff_get_event_command_center` devuelve los ingresos por minuto hasta el
 * minuto en curso inclusive (`generate_series(..., date_trunc('minute', now()))`).
 * Ese último punto está a medio llenar: a los 5 s de empezado el minuto casi
 * siempre vale 0. Mostrarlo como "Ingresos último minuto" (y promediarlo con
 * los demás) hacía ver la puerta frenada justo cuando el panel se actualizaba.
 *
 * Acá "último minuto" es el último minuto COMPLETO y el promedio es el de los
 * 10 minutos completos anteriores. El minuto en curso se informa aparte.
 * Solo lectura sobre la serie que ya llegó: no cambia ningún conteo.
 */

export const RATE_AVERAGE_MINUTES = 10

/**
 * @param {{ minute: string, count: number }[]} series Ordenada del minuto más
 *   viejo al minuto en curso, como la arma el servidor.
 * @returns {{ lastMinute: number, perMinute: number, current: number }}
 */
export function summarizeDoorRate(series = []) {
  const points = Array.isArray(series) ? series : []
  if (!points.length) return { lastMinute: 0, perMinute: 0, current: 0 }
  const current = Number(points[points.length - 1]?.count) || 0
  const complete = points.slice(0, -1)
  const lastMinute = complete.length ? Number(complete[complete.length - 1].count) || 0 : 0
  const window = complete.slice(-RATE_AVERAGE_MINUTES)
  const perMinute = window.length
    ? Math.round((window.reduce((sum, point) => sum + (Number(point.count) || 0), 0) / window.length) * 10) / 10
    : 0
  return { lastMinute, perMinute, current }
}

const REJECTION_KINDS = ['alreadyUsed', 'invalid', 'notEligible', 'deniedByStaff']

/**
 * Rechazos del día sobre los intentos reales (sin la vista previa de la mesa,
 * que no es otro intento: su ingreso llega como admitido). `top` es el motivo
 * más frecuente, o null si no hubo rechazos.
 *
 * @param {Record<string, number>} attempts `attempts` del tablero.
 * @returns {{ rejected: number, attempts: number, percent: number, top: string | null }}
 */
export function summarizeRejections(attempts = {}) {
  const count = (key) => Math.max(0, Number(attempts?.[key]) || 0)
  const rejected = REJECTION_KINDS.reduce((sum, key) => sum + count(key), 0)
  const total = count('admitted') + rejected
  let top = null
  for (const key of REJECTION_KINDS) {
    if (count(key) > 0 && (top === null || count(key) > count(top))) top = key
  }
  return {
    rejected,
    attempts: total,
    percent: total > 0 ? Math.round((rejected / total) * 100) : 0,
    top,
  }
}

/**
 * Minutos enteros desde `iso` hasta `now` (reloj del servidor). null si la
 * fecha no se puede leer; 0 si es del futuro por un reloj adelantado.
 */
export function minutesSince(iso, now) {
  const at = Date.parse(iso)
  if (!Number.isFinite(at) || !Number.isFinite(now)) return null
  return Math.max(0, Math.floor((now - at) / 60_000))
}
