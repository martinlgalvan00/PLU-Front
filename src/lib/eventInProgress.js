/**
 * ¿El evento se está disputando ahora? Entre `startsAt` y `endsAt` (con hora),
 * salvo que ya figure `finalizado`. Es solo para lo que ve el público ("En
 * vivo" en lugar de "Cerrado" o "Entradas disponibles"): no cambia el estado
 * guardado ni ninguna regla de inscripción, venta o puerta.
 *
 * Sin las dos fechas no se adivina: sin fin conocido no hay forma de saber
 * cuándo deja de estar en vivo.
 *
 * @param {object|null|undefined} event
 * @param {Date|number} [now]
 * @returns {boolean}
 */
export function isEventInProgress(event, now = new Date()) {
  if (!event) return false
  const status = event.storedStatus ?? event.status
  if (status === 'finalizado') return false
  const startsAt = toTime(event.startsAt ?? event.starts_at)
  const endsAt = toTime(event.endsAt ?? event.ends_at)
  if (startsAt == null || endsAt == null || endsAt <= startsAt) return false
  const nowMs = now instanceof Date ? now.getTime() : Number(now)
  return nowMs >= startsAt && nowMs < endsAt
}

function toTime(value) {
  if (!value) return null
  const ms = new Date(value).getTime()
  return Number.isNaN(ms) ? null : ms
}
