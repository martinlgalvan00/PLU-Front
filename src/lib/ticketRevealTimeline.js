/**
 * Línea de tiempo de una entrada con el QR todavía sellado: hoy → QR habilitado
 * → jornada. Es un gráfico de datos reales (las tres fechas son las de la
 * entrada), no decoración: la distancia entre hitos es la distancia en tiempo.
 */

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** El hito del medio no se pega a los extremos: dejaría las etiquetas encimadas. */
const MIN_REVEAL_PCT = 28
const MAX_REVEAL_PCT = 66

function ms(value) {
  if (!value) return null
  const parsed = value instanceof Date ? value.getTime() : new Date(value).getTime()
  return Number.isFinite(parsed) ? parsed : null
}

/** Cuánto falta, partido en días / horas / minutos. `done` cuando ya pasó. */
export function countdownParts(targetAt, now = new Date()) {
  const target = ms(targetAt)
  const current = ms(now)
  if (target == null || current == null) return { done: true, days: 0, hours: 0, minutes: 0, totalMs: 0 }
  const totalMs = Math.max(0, target - current)
  if (totalMs === 0) return { done: true, days: 0, hours: 0, minutes: 0, totalMs: 0 }
  // Hacia arriba al minuto: "faltan 0 min" no existe, o falta o ya se habilitó.
  const rounded = Math.ceil(totalMs / MINUTE) * MINUTE
  return {
    done: false,
    days: Math.floor(rounded / DAY),
    hours: Math.floor((rounded % DAY) / HOUR),
    minutes: Math.floor((rounded % HOUR) / MINUTE),
    totalMs,
  }
}

/**
 * Posición (0–100) de cada hito sobre la línea.
 * `now` es siempre 0; la jornada, 100; el QR, proporcional entre los dos.
 */
export function revealTimeline({ now = new Date(), revealAt, dayAt } = {}) {
  const start = ms(now)
  const reveal = ms(revealAt)
  if (start == null || reveal == null || reveal <= start) return null
  // Sin jornada conocida (o antes del QR) la línea cierra poco después del QR.
  const day = ms(dayAt)
  const end = day != null && day > reveal ? day : reveal + DAY
  const raw = ((reveal - start) / (end - start)) * 100
  const revealPct = Math.min(MAX_REVEAL_PCT, Math.max(MIN_REVEAL_PCT, raw))
  return {
    revealPct,
    hasDay: day != null && day > reveal,
    nodes: [
      { key: 'now', pct: 0 },
      { key: 'reveal', pct: revealPct },
      { key: 'day', pct: 100 },
    ],
  }
}
