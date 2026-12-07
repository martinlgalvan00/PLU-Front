import { randomBytes, randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { createSupabaseTestClient } from './helpers/supabaseTestClient.js'

/**
 * Mercado Pago aprueba un pago cuando el cron ya venció la reserva. Antes la
 * aprobación revivía las entradas sin mirar el cupo; ahora se honra solo si
 * todavía hay lugar. Si no lo hay, la orden queda cerrada y marcada para
 * devolver (`needs_refund`).
 */

const admin = createSupabaseTestClient()
const createdEventIds = []

async function createEventWithQuota(quota) {
  const { data: event, error } = await admin
    .from('events')
    .insert({
      slug: `late-approval-${randomUUID()}`,
      title: 'Late Approval Event',
      venue: 'Test',
      location: 'Test',
      starts_at: new Date(Date.now() + 7 * 86400000).toISOString(),
      ends_at: new Date(Date.now() + 8 * 86400000).toISOString(),
      published: true,
      status: 'cupos_limitados',
      rules: { ticketsEnabled: true },
    })
    .select('id, slug')
    .single()
  if (error) throw new Error(error.message)
  createdEventIds.push(event.id)
  const { data: type, error: typeError } = await admin
    .from('ticket_types')
    .insert({ event_id: event.id, name: 'General', price: 12000, quota })
    .select('id')
    .single()
  if (typeError) throw new Error(typeError.message)
  return { event, ticketTypeId: type.id }
}

async function createMercadoPagoOrder(eventSlug, ticketTypeId) {
  const { data, error } = await admin.rpc('create_ticket_order_v3', {
    p_event_slug: eventSlug,
    p_attendees: [
      {
        fullName: 'Compra Tardía',
        dni: String(30000000 + Math.floor(Math.random() * 9000000)),
        ticketTypeId,
        addonIds: [],
      },
    ],
    p_buyer: { provider: 'mercado_pago', name: 'Compra Tardía', email: 'tardia@example.test' },
    p_idempotency_key: randomUUID(),
    p_access_token_hash: randomBytes(32).toString('hex'),
  })
  if (error) throw new Error(error.message)
  return data.order
}

/** Lo que hace el cron: reserva vencida → orden cancelada y entradas liberadas. */
async function expireOrder(orderId) {
  const { error } = await admin
    .from('ticket_orders')
    .update({ reservation_expires_at: new Date(Date.now() - 60000).toISOString() })
    .eq('id', orderId)
  if (error) throw new Error(error.message)
  const { error: expireError } = await admin.rpc('expire_ticket_reservations', {
    p_now: new Date().toISOString(),
  })
  if (expireError) throw new Error(expireError.message)
}

function applyPayment(order, externalPaymentId, status) {
  return admin.rpc('apply_ticket_mercado_pago_payment', {
    p_order_id: order.id,
    p_external_payment_id: externalPaymentId,
    p_status: status,
    p_amount: order.amount,
    p_currency: order.currency,
  })
}

async function readOrder(orderId) {
  const { data, error } = await admin
    .from('ticket_orders')
    .select('status, needs_refund, tickets(status)')
    .eq('id', orderId)
    .single()
  if (error) throw new Error(error.message)
  return data
}

afterAll(async () => {
  if (createdEventIds.length) {
    await admin.from('events').delete().in('id', createdEventIds)
  }
})

describe('pago aprobado tarde sobre una reserva vencida', () => {
  it('sin cupo: no revive las entradas y deja la orden para devolver', async () => {
    const { event, ticketTypeId } = await createEventWithQuota(1)
    const late = await createMercadoPagoOrder(event.slug, ticketTypeId)
    await expireOrder(late.id)
    expect((await readOrder(late.id)).status).toBe('cancelado')

    // Otro comprador ocupa el único lugar mientras la primera estaba vencida.
    await createMercadoPagoOrder(event.slug, ticketTypeId)

    const paymentId = `9${Date.now()}`
    const { data, error } = await applyPayment(late, paymentId, 'aprobado')
    expect(error).toBeNull()
    expect(data.needsRefund).toBe(true)

    const blocked = await readOrder(late.id)
    expect(blocked.status).toBe('cancelado')
    expect(blocked.needs_refund).toBe(true)
    expect(blocked.tickets.every((ticket) => ticket.status === 'cancelada')).toBe(true)

    // El reenvío del webhook no vuelve a intentar ni duplica la auditoría.
    expect((await applyPayment(late, paymentId, 'aprobado')).data.needsRefund).toBe(true)
    const { count } = await admin
      .from('domain_audit_logs')
      .select('id', { count: 'exact', head: true })
      .eq('action', 'ticket_order.late_payment_needs_refund')
      .eq('entity_id', late.id)
    expect(count).toBe(1)

    // La devolución desde Mercado Pago cierra el caso.
    const refunded = await applyPayment(late, paymentId, 'reembolsado')
    expect(refunded.error).toBeNull()
    expect(refunded.data.needsRefund).toBe(false)
    const closed = await readOrder(late.id)
    expect(closed.status).toBe('reembolsado')
    expect(closed.needs_refund).toBe(false)
    expect(closed.tickets.every((ticket) => ticket.status === 'cancelada')).toBe(true)
  })

  it('con cupo: se honra como antes', async () => {
    const { event, ticketTypeId } = await createEventWithQuota(1)
    const late = await createMercadoPagoOrder(event.slug, ticketTypeId)
    await expireOrder(late.id)

    const { data, error } = await applyPayment(late, `9${Date.now()}1`, 'aprobado')
    expect(error).toBeNull()
    expect(data.needsRefund).toBe(false)

    const honored = await readOrder(late.id)
    expect(honored.status).toBe('aprobado')
    expect(honored.needs_refund).toBe(false)
    expect(honored.tickets.every((ticket) => ticket.status === 'pagada')).toBe(true)
  })

  it('una aprobación en término no pasa por el chequeo de cupo', async () => {
    const { event, ticketTypeId } = await createEventWithQuota(1)
    const order = await createMercadoPagoOrder(event.slug, ticketTypeId)

    const { data, error } = await applyPayment(order, `9${Date.now()}2`, 'aprobado')
    expect(error).toBeNull()
    expect(data.needsRefund).toBe(false)
    expect((await readOrder(order.id)).status).toBe('aprobado')
  })
})
