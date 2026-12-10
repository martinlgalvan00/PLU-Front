import { isDeadRegistration } from './athleteEventStatus.js'

/**
 * Compras cerradas (cancelada, reembolsada o con el pago rechazado): la
 * cuenta del atleta no las muestra. La puerta ya las rechaza; acá solo se
 * decide qué ve la persona. Para que no quede la duda de "¿dónde está mi
 * entrada?", cada compra cerrada se avisa UNA vez con una línea, y solo si
 * su evento todavía no pasó (o, sin fecha de evento, si se cerró hace poco):
 * una cancelación vieja no tiene nada que avisar.
 */

/** Estados de `ticket_orders` que ya no dan entradas. */
const CLOSED_ORDER_STATUSES = new Set(['cancelado', 'reembolsado', 'rechazado'])

const SEEN_KEY = 'plu-cancelled-purchases-seen'
const SEEN_LIMIT = 100
const DAY_MS = 86_400_000
/** Sin fecha de evento, una compra cerrada se avisa durante dos semanas. */
const RECENT_CLOSURE_DAYS = 14

function normalize(status) {
  return String(status ?? '').toLowerCase()
}

export function isClosedTicketOrder(order) {
  return CLOSED_ORDER_STATUSES.has(normalize(order?.status))
}

/** Entrada individual anulada dentro de una compra que sigue viva. */
export function isCancelledTicket(ticket) {
  return normalize(ticket?.status) === 'cancelada'
}

/** Cómo se cerró: decide la frase del aviso. */
export function closureKind(status) {
  const value = normalize(status)
  if (value.startsWith('reembols')) return 'refunded'
  if (value === 'rechazado' || value === 'rechazada') return 'rejected'
  return 'cancelled'
}

/** El evento todavía no terminó (con un día de margen, como el pase). */
export function isUpcomingEvent(startsAt, now = new Date()) {
  const time = startsAt ? new Date(startsAt).getTime() : Number.NaN
  return Number.isFinite(time) && time + DAY_MS >= now.getTime()
}

function toTime(value) {
  const time = value ? new Date(value).getTime() : Number.NaN
  return Number.isFinite(time) ? time : null
}

/** Vale la pena avisar: el evento viene, o (sin fecha) se cerró hace poco. */
export function isNoticeRelevant(item, now = new Date()) {
  if (toTime(item?.eventStartsAt) !== null) return isUpcomingEvent(item.eventStartsAt, now)
  const closedAt = toTime(item?.closedAt)
  return closedAt !== null && now.getTime() - closedAt <= RECENT_CLOSURE_DAYS * DAY_MS
}

/**
 * Compras de entradas cerradas, una por referencia. Lee las dos formas del
 * servidor: la orden cerrada dentro de `orders`/`attendeeTickets` (hoy) o la
 * lista liviana `closedOrders` (si el servidor deja de mandarlas completas).
 */
export function closedTicketPurchases(mine) {
  const byKey = new Map()
  // A quien está vinculado sólo por DNI no le llega la referencia de la
  // compra: su aviso se distingue por la entrada, no por evento y estado.
  function add(order, attendeeTicketId = null) {
    if (!order || !isClosedTicketOrder(order)) return
    const key = `ticket:${
      order.reference ??
      (attendeeTicketId ? `attendee:${attendeeTicketId}` : `${order.eventSlug ?? ''}:${order.status}`)
    }`
    if (byKey.has(key)) return
    byKey.set(key, {
      key,
      kind: closureKind(order.status),
      concept: 'ticket',
      eventTitle: order.eventTitle ?? null,
      eventStartsAt: order.eventStartsAt ?? null,
      closedAt: order.closedAt ?? null,
    })
  }
  for (const item of mine?.orders ?? []) add(item?.order)
  for (const item of mine?.attendeeTickets ?? []) add(item?.order, item?.ticket?.id ?? null)
  for (const order of mine?.closedOrders ?? []) add(order)
  return [...byKey.values()]
}

/** Inscripciones canceladas o reembolsadas, como avisos. */
export function closedRegistrations(registrations = []) {
  return registrations.filter(isDeadRegistration).map((registration) => ({
    key: `registration:${registration.id}`,
    kind: closureKind(registration.status),
    concept: 'registration',
    eventTitle: registration.event ?? registration.eventTitle ?? null,
    eventStartsAt: registration.eventStartsAt ?? null,
  }))
}

export function readSeenCancellations() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? '[]')
    return new Set(Array.isArray(parsed) ? parsed : [])
  } catch {
    return new Set()
  }
}

export function markCancellationsSeen(keys) {
  if (!keys.length) return
  try {
    const seen = [...readSeenCancellations()]
    for (const key of keys) if (!seen.includes(key)) seen.push(key)
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(seen.slice(-SEEN_LIMIT)))
  } catch {
    // Sin storage (modo privado estricto): el aviso puede repetirse, nada más.
  }
}

/** Lo que hay que avisar ahora: evento por venir y no avisado antes. */
export function pendingCancellationNotices(items, { seen = readSeenCancellations(), now } = {}) {
  return items.filter((item) => !seen.has(item.key) && isNoticeRelevant(item, now))
}
