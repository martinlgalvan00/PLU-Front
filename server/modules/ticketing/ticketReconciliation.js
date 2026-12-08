/**
 * ticketReconciliation.js — PLU ARG
 *
 * Cruza órdenes, entradas, pagos e ingresos y devuelve las inconsistencias que
 * pueden dejar un QR habilitado sin derecho (o un derecho pagado sin QR). Es
 * una función pura: no lee ni escribe la base. La usa
 * `scripts/ticket-reconciliation.mjs`, que es solo lectura.
 *
 * No repara nada. Cada hallazgo dice si la corrección es mecánica
 * (`repair: 'mechanical'`, por ejemplo liberar el cupo de una orden rechazada)
 * o si exige que alguien decida (`repair: 'review'`): con plata o ingresos de
 * por medio, una corrección automática puede ser peor que el error.
 *
 * Severidad:
 *   - critical: hoy hay un QR que la puerta acepta sin un pago que lo respalde,
 *     o un pago acreditado sin entradas.
 *   - warning: el dato está mal pero no abre la puerta (cupo retenido,
 *     entrada impaga en una orden aprobada).
 *   - info: para el cierre del evento (ingresos de entradas que después se
 *     dieron de baja).
 */

const PAID = 'pagada'
const PENDING_TICKET = 'pendiente_pago'
const APPROVED = 'aprobado'
const REVOKED_ORDER = new Set(['cancelado', 'reembolsado', 'rechazado'])
const CLOSED_WITHOUT_PAYMENT = new Set(['cancelado', 'rechazado'])

function groupBy(rows, key) {
  const map = new Map()
  for (const row of rows ?? []) {
    const value = row?.[key]
    if (value == null) continue
    const list = map.get(value)
    if (list) list.push(row)
    else map.set(value, [row])
  }
  return map
}

/**
 * @param {{
 *   orders: { id: string, status: string, event_id?: string, provider?: string, needs_refund?: boolean }[],
 *   tickets: { id: string, order_id: string | null, status: string, event_id?: string, ticket_code?: string }[],
 *   payments?: { order_id: string, status: string }[],
 *   checkIns?: { ticket_id: string | null }[],
 * }} data
 * @returns {{ code: string, severity: 'critical' | 'warning' | 'info', repair: 'mechanical' | 'review',
 *   orderId: string | null, ticketIds: string[], detail: string }[]}
 */
export function findTicketInconsistencies({ orders = [], tickets = [], payments = [], checkIns = [] } = {}) {
  const findings = []
  const ordersById = new Map(orders.map((order) => [order.id, order]))
  const ticketsByOrder = groupBy(tickets, 'order_id')
  const paymentsByOrder = groupBy(payments, 'order_id')
  const checkedIn = new Set(checkIns.map((row) => row?.ticket_id).filter(Boolean))

  const push = (code, severity, repair, orderId, rows, detail) =>
    findings.push({ code, severity, repair, orderId, ticketIds: rows.map((row) => row.id), detail })

  for (const ticket of tickets) {
    if (!ticket.order_id || !ordersById.has(ticket.order_id)) {
      push('ORPHAN_TICKET', ticket.status === PAID ? 'critical' : 'warning', 'review', ticket.order_id ?? null, [ticket],
        'Entrada sin orden: no hay compra que respalde el derecho.')
    }
  }

  for (const order of orders) {
    const own = ticketsByOrder.get(order.id) ?? []
    const paid = own.filter((ticket) => ticket.status === PAID)
    const pending = own.filter((ticket) => ticket.status === PENDING_TICKET)
    const orderPayments = paymentsByOrder.get(order.id) ?? []
    const anyApprovedPayment = orderPayments.some((payment) => payment.status === APPROVED)
    const anyRefundedPayment = orderPayments.some((payment) => payment.status === 'reembolsado')

    if (order.status === APPROVED && own.length === 0) {
      push('APPROVED_ORDER_WITHOUT_TICKETS', 'critical', 'review', order.id, [],
        'Orden aprobada sin entradas: el comprador pagó y no tiene QR.')
    }

    if (paid.length > 0 && REVOKED_ORDER.has(order.status)) {
      push('PAID_TICKETS_ON_REVOKED_ORDER', 'critical', 'review', order.id, paid,
        `La orden está "${order.status}" y sus entradas siguen habilitadas en la puerta.`)
    } else if (paid.length > 0 && order.status !== APPROVED) {
      // Pendiente con entradas pagadas: el caso típico es un reembolso con
      // otro pago todavía pendiente (la precedencia de estados deja la orden
      // en "pendiente" y no revoca).
      const refundCase = anyRefundedPayment && !anyApprovedPayment
      push(refundCase ? 'REFUNDED_ORDER_TICKETS_ACTIVE' : 'PAID_TICKETS_ON_UNAPPROVED_ORDER', 'critical', 'review',
        order.id, paid,
        refundCase
          ? 'Un pago de la orden se reembolsó, no hay otro aprobado y las entradas siguen habilitadas.'
          : `La orden está "${order.status}" pero sus entradas figuran pagadas.`)
    }

    if (order.status === APPROVED && pending.length > 0 && !order.needs_refund) {
      push('APPROVED_ORDER_UNPAID_TICKETS', 'warning', 'review', order.id, pending,
        'Orden aprobada con entradas que siguen "pendiente_pago": el comprador no ve su QR.')
    }

    if (CLOSED_WITHOUT_PAYMENT.has(order.status) && pending.length > 0) {
      push('CLOSED_ORDER_HOLDS_CAPACITY', 'warning', 'mechanical', order.id, pending,
        `Orden "${order.status}" con entradas "pendiente_pago": ocupan cupo sin pago. Se liberan pasándolas a "cancelada".`)
    }

    const mismatched = own.filter((ticket) => order.event_id && ticket.event_id && ticket.event_id !== order.event_id)
    if (mismatched.length > 0) {
      push('TICKET_EVENT_MISMATCH', 'critical', 'review', order.id, mismatched,
        'Entradas asociadas a un evento distinto del de su orden.')
    }

    const revokedButUsed = own.filter((ticket) => ticket.status !== PAID && checkedIn.has(ticket.id))
    if (revokedButUsed.length > 0) {
      push('CHECKIN_ON_REVOKED_TICKET', 'info', 'review', order.id, revokedButUsed,
        'Entradas que ingresaron y después se dieron de baja: revisar en el cierre (no se borra el ingreso).')
    }
  }

  const rank = { critical: 0, warning: 1, info: 2 }
  return findings.sort((a, b) => rank[a.severity] - rank[b.severity] || a.code.localeCompare(b.code))
}

/** Conteo por severidad y por código, para el resumen y el código de salida. */
export function summarizeTicketInconsistencies(findings) {
  const bySeverity = { critical: 0, warning: 0, info: 0 }
  const byCode = {}
  for (const finding of findings) {
    bySeverity[finding.severity] += 1
    byCode[finding.code] = (byCode[finding.code] ?? 0) + 1
  }
  return { total: findings.length, bySeverity, byCode }
}
