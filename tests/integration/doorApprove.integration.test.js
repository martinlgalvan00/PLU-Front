import { randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../server/app.js'
import { manualChannelsOpen } from './helpers/platformToggles.js'
import {
  authHeaders,
  buildStaffUser,
  createPrismaDouble,
  loginStaff,
} from './helpers/staffSession.js'
import { createSupabaseTestClient, listen } from './helpers/supabaseTestClient.js'

/**
 * «Aprobar QRs» de punta a punta contra Postgres real: una compra pública en
 * efectivo y una transferencia sin comprobante, aprobadas por la cuenta del
 * puesto (`seguridad_plu_arg` con su evento) por las mismas rutas que usa la
 * puerta. La RPC de aprobación es la de producción: si algo del esquema o de
 * sus reglas (motivo sin comprobante, estados) no cierra, falla acá.
 */

const admin = createSupabaseTestClient()
const AR_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
const arDate = (offsetDays = 0) => AR_DAY.format(new Date(Date.now() + offsetDays * 86_400_000))

const createdEventIds = []
const prismaUsers = []
let target
let event
let otherEvent
let typeId
let stationCookie
let dniSeq = 43_000_000 + Math.floor(Math.random() * 500_000)

function must({ data, error }) {
  if (error) throw new Error(error.message)
  return data
}

async function createEvent(label) {
  const created = must(
    await admin
      .from('events')
      .insert({
        slug: `aprobar-${label}-${randomUUID()}`,
        title: `Aprobar ${label}`,
        venue: 'Test',
        location: 'Test',
        starts_at: new Date(Date.now() - 3_600_000).toISOString(),
        ends_at: new Date(Date.now() + 86_400_000 + 3_600_000).toISOString(),
        published: true,
        status: 'cupos_limitados',
        requires_membership: false,
        rules: { ticketsEnabled: true },
      })
      .select('id, slug')
      .single(),
  )
  createdEventIds.push(created.id)
  const days = must(
    await admin
      .from('event_days')
      .insert(
        [0, 1].map((offset, index) => ({
          event_id: created.id,
          day_index: index,
          label: `Día ${index + 1}`,
          date: arDate(offset),
        })),
      )
      .select('id'),
  )
  return { ...created, dayIds: days.map((day) => day.id) }
}

async function createPaidType(eventRow) {
  const type = must(
    await admin
      .from('ticket_types')
      .insert({
        event_id: eventRow.id,
        name: 'General',
        price: 20000,
        qr_validity_mode: 'event_days',
        access_usage_mode: 'once_per_event_day',
      })
      .select('id')
      .single(),
  )
  must(
    await admin
      .from('ticket_type_days')
      .insert(eventRow.dayIds.map((dayId) => ({ ticket_type_id: type.id, event_day_id: dayId })))
      .select('ticket_type_id'),
  )
  return type.id
}

async function station(eventRow) {
  const user = await buildStaffUser({
    role: 'seguridad_plu_arg',
    email: `aprobar-${randomUUID().slice(0, 8)}@pluarg.test`,
    eventId: eventRow.id,
    eventSlug: eventRow.slug,
  })
  prismaUsers.push(user)
  const { cookie } = await loginStaff(target.url, { email: user.email, eventSlug: eventRow.slug })
  return cookie
}

async function request(method, path, cookie, body) {
  const response = await fetch(`${target.url}${path}`, {
    method,
    headers: authHeaders(cookie),
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: await response.json().catch(() => null) }
}

/** Compra pública, como la hace la gente desde la página: queda pendiente. */
async function buy(channel) {
  dniSeq += 1
  const dni = String(dniSeq)
  const response = await request('POST', '/api/tickets/orders', null, {
    eventSlug: event.slug,
    provider: 'manual',
    manualPaymentChannel: channel,
    idempotencyKey: randomUUID(),
    accessToken: randomBytes(32).toString('base64url'),
    buyer: { name: `Comprador ${dni}`, email: `aprobar-${dni}@pluarg.test` },
    attendees: [{ fullName: `Comprador ${dni}`, dni, ticketTypeId: typeId, addonIds: [] }],
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return { orderId: response.body.order.id, dni }
}

async function orderState(orderId) {
  const order = must(
    await admin
      .from('ticket_orders')
      .select('status, buyer_email, tickets(status)')
      .eq('id', orderId)
      .single(),
  )
  return {
    status: order.status,
    email: order.buyer_email,
    tickets: [...new Set(order.tickets.map((ticket) => ticket.status))].join(','),
  }
}

beforeAll(async () => {
  target = listen(
    createApp({
      supabaseAdmin: admin,
      prisma: createPrismaDouble(prismaUsers),
      platformSettingsRepository: manualChannelsOpen(),
      brevo: { configured: false, send: async () => ({ messageId: 'integration-noop' }) },
    }),
  )
  event = await createEvent('puerta')
  otherEvent = await createEvent('otra')
  typeId = await createPaidType(event)
  stationCookie = await station(event)
})

afterAll(async () => {
  await target?.close()
  for (const eventId of createdEventIds) {
    await admin.from('events').delete().eq('id', eventId)
  }
})

describe('Aprobar QRs contra la base', () => {
  it('efectivo: aparece en la fila, «cobré» la aprueba y la entrada queda paga', async () => {
    const { orderId, dni } = await buy('cash_pitbull')

    const queue = await request('GET', `/api/tickets/door-queue/${event.slug}`, stationCookie)
    expect(queue.status, JSON.stringify(queue.body)).toBe(200)
    expect(queue.body.orders.find((order) => order.id === orderId)?.kind).toBe('cash')

    // Sin confirmar que cobró no se aprueba.
    const unconfirmed = await request(
      'POST',
      `/api/tickets/orders/${orderId}/door-enable`,
      stationCookie,
      {},
    )
    expect(unconfirmed.status).toBe(400)

    const approved = await request(
      'POST',
      `/api/tickets/orders/${orderId}/door-enable`,
      stationCookie,
      { cashCollected: true },
    )
    expect(approved.status, JSON.stringify(approved.body)).toBe(200)
    expect(approved.body).toMatchObject({ approved: true, tickets: [] })
    expect(await orderState(orderId)).toMatchObject({ status: 'aprobado', tickets: 'pagada' })

    // Buscando por su DNI aparece como aprobada, con el mail enmascarado.
    const search = await request(
      'GET',
      `/api/tickets/door-queue/${event.slug}?q=${dni}`,
      stationCookie,
    )
    const found = search.body.orders.find((order) => order.id === orderId)
    expect(found).toMatchObject({ kind: 'approved', emailHint: expect.stringContaining('•••@') })
    expect(JSON.stringify(search.body)).not.toContain(`aprobar-${dni}@pluarg.test`)
  })

  it('transferencia sin comprobante: vista en el celular, la aprueba con motivo', async () => {
    const { orderId } = await buy('bank_transfer')

    const queue = await request('GET', `/api/tickets/door-queue/${event.slug}`, stationCookie)
    expect(queue.body.orders.find((order) => order.id === orderId)?.kind).toBe('no_proof')

    const approved = await request(
      'POST',
      `/api/tickets/orders/${orderId}/door-enable`,
      stationCookie,
      { withoutProof: true },
    )
    expect(approved.status, JSON.stringify(approved.body)).toBe(200)
    expect(await orderState(orderId)).toMatchObject({ status: 'aprobado', tickets: 'pagada' })
  })

  it('aprobada: reenvía el QR y corrige el mail desde la puerta', async () => {
    const { orderId } = await buy('cash_pitbull')
    await request('POST', `/api/tickets/orders/${orderId}/door-enable`, stationCookie, {
      cashCollected: true,
    })

    const resent = await request(
      'POST',
      `/api/tickets/orders/${orderId}/door-resend`,
      stationCookie,
    )
    expect(resent.status, JSON.stringify(resent.body)).toBe(200)

    const fixed = await request(
      'POST',
      `/api/tickets/orders/${orderId}/door-email`,
      stationCookie,
      { email: 'Corregido.Puerta@PluArg.test' },
    )
    expect(fixed.status, JSON.stringify(fixed.body)).toBe(200)
    expect(fixed.body.emailHint).toBe('co•••@pluarg.test')
    expect((await orderState(orderId)).email).toBe('corregido.puerta@pluarg.test')
  })

  // 12/12, pedido del usuario: todo el staff de Seguridad da de alta y de baja.
  it('rechazar un efectivo sin cobrar: queda cancelado y la entrada no abre', async () => {
    const { orderId } = await buy('cash_pitbull')
    const rejected = await request('POST', `/api/tickets/orders/${orderId}/door-reject`, stationCookie, {
      reason: 'No vino a pagar',
    })
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200)
    expect(rejected.body).toEqual({ orderId, status: 'cancelado' })
    expect(await orderState(orderId)).toMatchObject({ status: 'cancelado', tickets: 'cancelada' })
    // Era una compra sin cobrar: no hay «deshacer» que la acredite.
    const undo = await request('POST', `/api/tickets/orders/${orderId}/door-reinstate`, stationCookie)
    expect(undo.status).toBe(409)
    expect((await orderState(orderId)).status).toBe('cancelado')
  })

  it('dar de baja una aprobada y deshacerlo: la entrada deja de abrir y vuelve', async () => {
    const { orderId } = await buy('cash_pitbull')
    await request('POST', `/api/tickets/orders/${orderId}/door-enable`, stationCookie, {
      cashCollected: true,
    })
    expect((await orderState(orderId)).status).toBe('aprobado')

    const cancelled = await request('POST', `/api/tickets/orders/${orderId}/door-cancel`, stationCookie, {
      reason: 'Vendida dos veces',
    })
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200)
    expect(await orderState(orderId)).toMatchObject({ status: 'cancelado', tickets: 'cancelada' })

    const undone = await request('POST', `/api/tickets/orders/${orderId}/door-reinstate`, stationCookie)
    expect(undone.status, JSON.stringify(undone.body)).toBe(200)
    expect(await orderState(orderId)).toMatchObject({ status: 'aprobado', tickets: 'pagada' })
  })

  it('el puesto de otro evento no da de baja compras ajenas', async () => {
    const { orderId } = await buy('cash_pitbull')
    const otherStation = await station(otherEvent)
    const denied = await request('POST', `/api/tickets/orders/${orderId}/door-reject`, otherStation, {
      reason: 'No corresponde',
    })
    expect(denied.status).toBe(403)
    expect((await orderState(orderId)).status).toBe('pendiente')
  })

  it('el puesto de otro evento no aprueba compras ajenas', async () => {
    const { orderId } = await buy('cash_pitbull')
    const otherStation = await station(otherEvent)
    const denied = await request(
      'POST',
      `/api/tickets/orders/${orderId}/door-enable`,
      otherStation,
      { cashCollected: true },
    )
    expect(denied.status).toBe(403)
    expect((await orderState(orderId)).status).toBe('pendiente')
  })
})
