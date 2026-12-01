import { calendarDateInTimeZone } from './format.js'
import { TICKET_ACCESS_POLICY_MODE } from './ticketValidityPolicy.js'

/**
 * Cambio de día del pase de 1 día a elección (`first_entry_day`).
 *
 * El comprador puede fijar —y después mover— el día de cada entrada hasta
 * una semana antes de que arranque el pase. Mismo precio, misma credencial:
 * sólo cambia la jornada en la que abre la puerta.
 *
 * Esta regla vive también en SQL (`buyer_change_ticket_day`, que es la que
 * manda). Acá se calcula para decidir si la pantalla ofrece el botón.
 */
export const TICKET_DAY_CHANGE_LEAD_DAYS = 7

export const TICKET_DAY_CHANGE_STATE = Object.freeze({
  /** El tipo de entrada no se elige por día (o ya se usó). No hay nada que mostrar. */
  UNSUPPORTED: 'unsupported',
  OPEN: 'open',
  /** Pasó el límite: se ve la jornada y la fecha en que cerró. */
  CLOSED: 'closed',
})

function shiftDate(isoDate, days) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate ?? '').trim())
  if (!match) return null
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days)
  return new Date(utc).toISOString().slice(0, 10)
}

/** Última fecha (inclusive, hora Argentina) en la que todavía se puede cambiar. */
export function ticketDayChangeDeadline(days, leadDays = TICKET_DAY_CHANGE_LEAD_DAYS) {
  const dates = (days ?? []).map((day) => day?.date).filter(Boolean).sort()
  return dates.length ? shiftDate(dates[0], -leadDays) : null
}

/**
 * Qué le corresponde mostrar a una entrada: jornadas elegibles, la elegida (si
 * ya eligió) y si el plazo sigue abierto. El primer ingreso traba el día y
 * cierra el cambio, aunque falte tiempo.
 *
 * `rawDays` son las jornadas del TIPO con su id (`{ id, label, date, dayIndex }`).
 */
export function resolveTicketDayChange(
  { validityMode, status, accessActivatedAt, chosenDayId = null, rawDays = [] },
  { now = new Date(), leadDays = TICKET_DAY_CHANGE_LEAD_DAYS } = {},
) {
  const seen = new Set()
  const options = []
  for (const raw of Array.isArray(rawDays) ? rawDays : []) {
    const id = raw?.id ?? null
    const date = String(raw?.date ?? '').trim().slice(0, 10)
    if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(date) || seen.has(id)) continue
    seen.add(id)
    const dayIndex = raw.dayIndex ?? raw.day_index
    options.push({
      id,
      label: String(raw.label ?? '').trim(),
      date,
      dayIndex: Number.isInteger(dayIndex) ? dayIndex : null,
    })
  }
  options.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))

  const unsupported = {
    state: TICKET_DAY_CHANGE_STATE.UNSUPPORTED,
    options: [],
    chosenDayId: null,
    deadline: null,
  }
  if (validityMode !== TICKET_ACCESS_POLICY_MODE.FIRST_ENTRY_DAY) return unsupported
  if (status !== 'pagada') return unsupported
  if (accessActivatedAt) return unsupported
  if (options.length < 2) return unsupported

  const deadline = ticketDayChangeDeadline(options, leadDays)
  const today = calendarDateInTimeZone(now)
  const open = Boolean(deadline) && today <= deadline
  const chosen = options.some((option) => option.id === chosenDayId) ? chosenDayId : null
  return {
    state: open ? TICKET_DAY_CHANGE_STATE.OPEN : TICKET_DAY_CHANGE_STATE.CLOSED,
    options,
    chosenDayId: chosen,
    deadline,
  }
}
