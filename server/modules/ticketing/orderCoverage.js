import { canonicalDni } from '../../../shared/stationDniCode.js'
import { HttpError } from '../../lib/errors.js'

/**
 * Compras duplicadas (12/12): en el Pitbull 11 de 42 pendientes eran compras en
 * efectivo abandonadas de gente que después pagó por transferencia. Cada
 * persona ya tenía su entrada pagada en otra compra aprobada; aprobar la
 * pendiente era cobrar dos veces lo mismo.
 *
 * Una persona está cubierta si otra compra APROBADA del mismo evento tiene una
 * entrada `pagada` con su DNI y el MISMO tipo de entrada: con un pase de un
 * día pagado, comprar el del otro día no es un duplicado.
 */

export const ALREADY_COVERED_CODE = 'attendees_already_covered'

export const TWIN_CANCEL_REASON =
  'Cancelada sola: las mismas personas ya tienen su entrada pagada en otra compra aprobada del mismo comprador.'

function attendeeKey(dni, ticketTypeId) {
  return `${dni}|${ticketTypeId ?? ''}`
}

/** Las personas de una compra (DNI + tipo), sin las entradas anuladas. */
function attendeeKeys(order) {
  const keys = new Set()
  for (const ticket of order?.tickets ?? []) {
    if (ticket.status === 'cancelada') continue
    const dni = canonicalDni(ticket.attendee_dni)
    if (!dni) return null // alguien sin DNI legible: no se puede asegurar nada
    keys.add(attendeeKey(dni, ticket.ticket_type_id))
  }
  return keys.size ? keys : null
}

/** Los DNI de las compras, para leer de una vez sus entradas pagadas. */
export function orderDnis(orders) {
  const dnis = new Set()
  for (const order of orders ?? []) {
    for (const ticket of order?.tickets ?? []) {
      const dni = canonicalDni(ticket.attendee_dni)
      if (dni) dnis.add(dni)
    }
  }
  return [...dnis]
}

/** `TORD-AB12CD` → `…AB12CD`: lo que el comprador ve en su mail. */
export function referenceTail(reference) {
  const compact = String(reference ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
  return compact ? `…${compact.slice(-6)}` : ''
}

/**
 * Si TODAS las personas de la compra ya tienen entrada pagada en otra compra
 * aprobada, la referencia de esa otra compra; si no, null.
 *
 * @param {{ id: string, tickets?: Array<object> }} order
 * @param {Array<{ attendee_dni: string, ticket_type_id?: string, order_id: string, ticket_orders?: { reference?: string } }>} paidTickets
 */
export function findCoverage(order, paidTickets) {
  const keys = attendeeKeys(order)
  if (!keys) return null
  const covering = new Map()
  for (const ticket of paidTickets ?? []) {
    if (!ticket || ticket.order_id === order.id) continue
    const dni = canonicalDni(ticket.attendee_dni)
    if (!dni) continue
    const key = attendeeKey(dni, ticket.ticket_type_id)
    if (!covering.has(key)) covering.set(key, ticket.ticket_orders?.reference ?? null)
  }
  for (const key of keys) if (!covering.has(key)) return null
  return { reference: covering.get(keys.values().next().value), people: keys.size }
}

/**
 * Para la fila de la puerta: `id → { reference, people }` de cada compra
 * cubierta entre `orders`.
 */
export function coverageByOrder(orders, paidTickets) {
  const covered = new Map()
  for (const order of orders ?? []) {
    const coverage = findCoverage(order, paidTickets)
    if (coverage) covered.set(order.id, coverage)
  }
  return covered
}

function normalizedEmail(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
}

/** Mismo comprador: el mismo mail (sin mayúsculas ni espacios) o la misma cuenta. */
export function sameBuyer(a, b) {
  const email = normalizedEmail(a?.buyer_email)
  if (email && email === normalizedEmail(b?.buyer_email)) return true
  return Boolean(a?.buyer_athlete_id) && a.buyer_athlete_id === b?.buyer_athlete_id
}

export function coveredMessage(coverage) {
  const tail = referenceTail(coverage.reference)
  const where = tail ? `en la compra ${tail}` : 'en otra compra aprobada'
  return coverage.people > 1
    ? `Estas ${coverage.people} personas ya tienen su entrada pagada ${where}. No hace falta aprobar esta compra.`
    : `Esta persona ya tiene su entrada pagada ${where}. No hace falta aprobar esta compra.`
}

/**
 * Antes de aprobar: 409 si la compra pendiente sólo duplica entradas ya
 * pagadas. Devuelve la compra leída (para cancelar sus gemelas después) o
 * null si el repositorio no sabe leerla.
 */
export async function assertOrderNotCovered(repo, orderId) {
  if (typeof repo.findOrderAttendees !== 'function') return null
  const order = await repo.findOrderAttendees(orderId)
  if (!order || order.status !== 'pendiente') return order ?? null
  const paid = await repo.findPaidTicketsByDni(order.event_id, orderDnis([order]))
  const coverage = findCoverage(order, paid)
  if (coverage) {
    throw new HttpError(409, coveredMessage(coverage), { code: ALREADY_COVERED_CODE })
  }
  return order
}

/**
 * Después de aprobar: las OTRAS compras pendientes del mismo comprador en el
 * evento cuyas personas quedaron todas cubiertas se cancelan (con motivo, sin
 * mail: el comprador ya recibió el QR de la que vale). Best-effort: nunca
 * rompe la aprobación que ya ocurrió.
 *
 * @returns {Promise<string[]>} los ids cancelados
 */
export async function cancelCoveredTwins(repo, order, actor, logger) {
  if (!order?.event_id || typeof repo.listPendingManualOrders !== 'function') return []
  try {
    const twins = (await repo.listPendingManualOrders(order.event_id)).filter(
      (row) => row.id !== order.id && sameBuyer(row, order),
    )
    if (!twins.length) return []
    const paid = await repo.findPaidTicketsByDni(order.event_id, orderDnis(twins))
    const cancelled = []
    for (const twin of twins) {
      if (!findCoverage(twin, paid)) continue
      try {
        await repo.cancel(twin.id, TWIN_CANCEL_REASON, actor)
        cancelled.push(twin.id)
      } catch (error) {
        logger?.warn?.('tickets.twin_cancel_failed', { orderId: twin.id, approvedId: order.id, err: error })
      }
    }
    if (cancelled.length) {
      logger?.info?.('tickets.twins_cancelled', { approvedId: order.id, cancelled, actor })
    }
    return cancelled
  } catch (error) {
    logger?.warn?.('tickets.twin_lookup_failed', { approvedId: order.id, err: error })
    return []
  }
}
