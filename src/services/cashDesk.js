/**
 * cashDesk.js — PLU ARG
 *
 * Reglas de la Caja del evento (CashDeskPage): qué se busca y qué se puede
 * hacer con cada compra. El servidor vuelve a decidir todo (permiso
 * `admin.payments.approve`, evento asignado, estado de la orden); esto solo
 * evita ofrecer un botón que va a fallar.
 */

import { hasPermission } from '../lib/permissions.js'

/** Leer las compras y aprobar cobros: lo que piden las rutas que usa la caja. */
export function canUseCashDesk(session) {
  return (
    hasPermission(session, 'admin.payments.read') &&
    hasPermission(session, 'admin.payments.approve')
  )
}

/** Lo mínimo que se manda a buscar: 3 letras, o un DNI / código entero. */
export const CASH_DESK_MIN_QUERY = 3

/** El motivo de acreditar sin comprobante: el servidor exige 8 caracteres. */
export const CASH_DESK_MIN_OVERRIDE_REASON = 8

const OPEN_STATUSES = new Set(['creado', 'pendiente'])

export function normalizeCashDeskQuery(raw) {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
}

/**
 * Filtros de `listTicketOrders`. Sin texto, la caja muestra el efectivo por
 * cobrar del evento; con texto, cualquier compra del evento que coincida.
 *
 * @returns {object | null} null si el texto todavía es muy corto
 */
export function cashDeskFilters(eventSlug, rawQuery) {
  const query = normalizeCashDeskQuery(rawQuery)
  if (!query) {
    return {
      eventSlug,
      statuses: ['pendiente'],
      channel: 'cash_pitbull',
      sort: 'aging',
      limit: 100,
    }
  }
  if (query.length < CASH_DESK_MIN_QUERY) return null
  return { eventSlug, query, sort: 'recent', limit: 30 }
}

export function cashDeskChannel(order) {
  if (order?.provider === 'manual') return order.manualPaymentChannel ?? 'bank_transfer'
  return order?.provider ?? 'unknown'
}

/**
 * Qué ofrece la caja para una compra.
 * - `approve`: se puede acreditar (pendiente, no Mercado Pago).
 * - `needsReason`: transferencia sin comprobante: hace falta un motivo.
 * - `resend` / `changeEmail`: compra acreditada.
 */
export function cashDeskActions(order) {
  const channel = cashDeskChannel(order)
  const open = OPEN_STATUSES.has(order?.status)
  const approve = open && order?.provider === 'manual' && channel !== 'courtesy'
  return {
    channel,
    approve,
    needsReason: approve && channel === 'bank_transfer' && !order?.paymentProofPath,
    hasProof: Boolean(order?.paymentProofPath),
    resend: order?.status === 'aprobado' && Boolean(order?.buyerEmail),
    changeEmail: order?.status === 'aprobado' || open,
  }
}

/** Reemplaza una compra de la lista por su versión nueva (misma posición). */
export function replaceCashDeskOrder(orders, orderId, patch) {
  return orders.map((order) => (order.orderId === orderId ? { ...order, ...patch } : order))
}
