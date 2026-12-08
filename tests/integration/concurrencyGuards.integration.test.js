import { randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../server/app.js'
import { athleteSessionCookie, createTestAthlete } from './helpers/athleteSession.js'
import { manualChannelsOpen } from './helpers/platformToggles.js'
import { authHeaders, buildStaffUser, createPrismaDouble, loginStaff } from './helpers/staffSession.js'
import {
  createSupabaseTestClient,
  listen,
  markTicketReadyForCheckin,
} from './helpers/supabaseTestClient.js'

/**
 * Carreras reales contra Postgres. Los demás tests de integración prueban las
 * reglas en serie (llenar el cupo y rechazar el siguiente, escanear dos veces);
 * acá las mismas reglas se disparan en simultáneo, que es como llegan el día
 * del evento: dos puestos con el mismo QR, el último lugar pedido por varios a
 * la vez, el reintento del cliente que perdió la respuesta.
 *
 * Lo que se verifica en cada caso es el efecto en la base (filas), no solo los
 * códigos HTTP: un 409 de más no alcanza si quedó una segunda fila escrita.
 */

const admin = createSupabaseTestClient()
const mutationHeaders = authHeaders()
const createdEventIds = []
const createdOrderIds = []
const athleteIds = []
let target
let prismaUsers

async function createEvent(overrides = {}) {
  const { data, error } = await admin
    .from('events')
    .insert({
      slug: `concurrency-${randomUUID()}`,
      title: 'Concurrency Guard Event',
      venue: 'Test',
      location: 'Test',
      // Transferencia cierra 72h antes: a 24h el POST de la orden da 409.
      starts_at: new Date(Date.now() + 7 * 86400000).toISOString(),
      ends_at: new Date(Date.now() + 8 * 86400000).toISOString(),
      published: true,
      status: 'cupos_limitados',
      rules: { ticketsEnabled: true },
      ...overrides,
    })
    .select('id, slug')
    .single()
  if (error) throw new Error(error.message)
  createdEventIds.push(data.id)
  return data
}

async function createTicketType(eventId, overrides = {}) {
  const { data, error } = await admin
    .from('ticket_types')
    .insert({ event_id: eventId, name: 'General', price: 12000, ...overrides })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return data.id
}

function orderRequest(eventSlug, ticketTypeId, { idempotencyKey, accessToken, dni } = {}) {
  return fetch(`${target.url}/api/tickets/orders`, {
    method: 'POST',
    headers: mutationHeaders,
    body: JSON.stringify({
      eventSlug,
      provider: 'manual',
      idempotencyKey: idempotencyKey ?? randomUUID(),
      accessToken: accessToken ?? randomBytes(32).toString('base64url'),
      attendees: [
        {
          fullName: 'Test Concurrencia',
          dni: dni ?? String(30000000 + Math.floor(Math.random() * 9000000)),
          ticketTypeId,
          addonIds: [],
        },
      ],
    }),
  })
}

async function readJson(response) {
  const body = await response.json().catch(() => null)
  if (body?.order?.id && !createdOrderIds.includes(body.order.id)) createdOrderIds.push(body.order.id)
  return { status: response.status, body }
}

/** Una entrada paga y lista para la puerta: QR y código dictado leídos de la base. */
async function issueReadyTicket() {
  const event = await createEvent()
  const ticketTypeId = await createTicketType(event.id)
  const { status, body } = await readJson(await orderRequest(event.slug, ticketTypeId))
  expect(status, JSON.stringify(body)).toBe(201)
  const ticketId = body.tickets[0].id
  expect(await markTicketReadyForCheckin(admin, ticketId)).toBeNull()
  const { data: ticket, error } = await admin
    .from('tickets')
    .select('id, qr_token, gate_code')
    .eq('id', ticketId)
    .single()
  if (error) throw new Error(error.message)
  return { event, ticket }
}

async function countCheckIns(ticketId) {
  const { count, error } = await admin
    .from('check_ins')
    .select('id', { count: 'exact', head: true })
    .eq('ticket_id', ticketId)
  if (error) throw new Error(error.message)
  return count
}

function tally(results) {
  return results.reduce((acc, { status }) => ({ ...acc, [status]: (acc[status] ?? 0) + 1 }), {})
}

beforeAll(() => {
  prismaUsers = []
  target = listen(
    createApp({
      supabaseAdmin: admin,
      prisma: createPrismaDouble(prismaUsers),
      platformSettingsRepository: manualChannelsOpen(),
    }),
  )
})

afterAll(async () => {
  if (createdOrderIds.length > 0) {
    const { data: tickets } = await admin.from('tickets').select('id').in('order_id', createdOrderIds)
    const ticketIds = (tickets ?? []).map((row) => row.id)
    if (ticketIds.length > 0) await admin.from('check_ins').delete().in('ticket_id', ticketIds)
    await admin.from('tickets').delete().in('order_id', createdOrderIds)
    await admin.from('ticket_orders').delete().in('id', createdOrderIds)
  }
  for (const eventId of createdEventIds) {
    await admin.from('event_registrations').delete().eq('event_id', eventId)
  }
  if (athleteIds.length > 0) {
    await admin.from('athlete_payment_orders').delete().in('athlete_id', athleteIds)
    await admin.from('athlete_sessions').delete().in('athlete_id', athleteIds)
    await admin.from('athletes').delete().in('id', athleteIds)
  }
  if (createdEventIds.length > 0) {
    await admin.from('ticket_types').delete().in('event_id', createdEventIds)
    await admin.from('events').delete().in('id', createdEventIds)
  }
  await target?.close()
})

describe('puerta: un solo ingreso aunque escaneen a la vez', () => {
  it('ocho escaneos simultáneos del mismo QR desde el panel: uno entra, siete PLU06', async () => {
    const { ticket } = await issueReadyTicket()
    const staff = await buildStaffUser({
      role: 'admin_plu_arg',
      email: 'concurrency-panel@pluarg.test',
    })
    prismaUsers.push(staff)
    const { cookie } = await loginStaff(target.url, { email: staff.email })

    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        fetch(`${target.url}/api/tickets/checkin/${ticket.qr_token}`, {
          method: 'POST',
          headers: authHeaders(cookie),
          body: JSON.stringify({ gate: `puesto-${index}` }),
        }).then(async (response) => ({ status: response.status, body: await response.json() })),
      ),
    )

    expect(tally(results), JSON.stringify(results.map((r) => r.body))).toEqual({ 200: 1, 409: 7 })
    expect(results.filter((r) => r.status === 409).every((r) => r.body.code === 'PLU06')).toBe(true)
    expect(await countCheckIns(ticket.id)).toBe(1)
  })

  it('QR y código dictado de la misma entrada en dos puestos de Seguridad a la vez: uno solo pasa', async () => {
    const { event, ticket } = await issueReadyTicket()
    const accounts = await Promise.all(
      ['a', 'b', 'c'].map((suffix) =>
        buildStaffUser({
          role: 'seguridad_plu_arg',
          email: `concurrency-station-${suffix}@pluarg.test`,
          eventId: event.id,
          eventSlug: event.slug,
        }),
      ),
    )
    prismaUsers.push(...accounts)
    const cookies = await Promise.all(
      accounts.map((account) =>
        loginStaff(target.url, { email: account.email, eventSlug: event.slug }).then((r) => r.cookie),
      ),
    )
    const codes = [ticket.qr_token, ticket.gate_code, ticket.qr_token]

    const results = await Promise.all(
      codes.map((code, index) =>
        fetch(`${target.url}/api/tickets/checkin/station`, {
          method: 'POST',
          headers: authHeaders(cookies[index]),
          body: JSON.stringify({ eventSlug: event.slug, code }),
        }).then(async (response) => ({ status: response.status, body: await response.json() })),
      ),
    )

    expect(results.map((r) => r.status)).toEqual([200, 200, 200])
    const outcomes = results.map((r) => r.body.outcome).sort()
    expect(outcomes, JSON.stringify(results.map((r) => r.body))).toEqual([
      'already_used',
      'already_used',
      'checked_in',
    ])
    expect(await countCheckIns(ticket.id)).toBe(1)

    // Respuesta perdida: el puesto que ganó vuelve a escanear y la base le
    // dice que el ingreso fue suyo (resolveStationReplay lo da por bueno).
    // Para los otros dos puestos el ingreso previo es ajeno.
    const winner = results.findIndex((r) => r.body.outcome === 'checked_in')
    const rescans = await Promise.all(
      cookies.map((cookie) =>
        fetch(`${target.url}/api/tickets/checkin/station`, {
          method: 'POST',
          headers: authHeaders(cookie),
          body: JSON.stringify({ eventSlug: event.slug, code: ticket.qr_token }),
        }).then((response) => response.json()),
      ),
    )
    rescans.forEach((body, index) => {
      expect(body.outcome).toBe('already_used')
      expect(body.previous.byCurrentAccount).toBe(index === winner)
    })
    expect(await countCheckIns(ticket.id)).toBe(1)
  })
})

describe('cupo: el último lugar no se vende dos veces', () => {
  it('seis compras simultáneas por la última entrada: una 201, cinco PLU04', async () => {
    const event = await createEvent()
    const ticketTypeId = await createTicketType(event.id, { name: 'Última', quota: 1 })

    const results = await Promise.all(
      Array.from({ length: 6 }, () => orderRequest(event.slug, ticketTypeId).then(readJson)),
    )

    expect(tally(results), JSON.stringify(results.map((r) => r.body))).toEqual({ 201: 1, 409: 5 })
    expect(results.filter((r) => r.status === 409).every((r) => r.body.code === 'PLU04')).toBe(true)
    const { count } = await admin
      .from('tickets')
      .select('id', { count: 'exact', head: true })
      .eq('ticket_type_id', ticketTypeId)
      .neq('status', 'cancelada')
    expect(count).toBe(1)
  })

  it('cuatro atletas a la vez por el último cupo de la competencia: una inscripción', async () => {
    const event = await createEvent({
      status: 'inscripcion_abierta',
      capacity: 1,
      requires_membership: false,
      price: 15000,
      starts_at: new Date(Date.now() + 86400000).toISOString(),
      ends_at: new Date(Date.now() + 2 * 86400000).toISOString(),
      rules: {},
    })
    const cookies = []
    for (let index = 0; index < 4; index += 1) {
      const athleteId = await createTestAthlete(admin)
      athleteIds.push(athleteId)
      cookies.push(await athleteSessionCookie(admin, athleteId))
    }

    const results = await Promise.all(
      cookies.map((cookie) =>
        fetch(`${target.url}/api/athletes/me/registrations`, {
          method: 'POST',
          headers: { ...mutationHeaders, Cookie: cookie },
          body: JSON.stringify({
            eventSlug: event.slug,
            division: 'Open',
            modalities: ['full_power'],
            category: 'Raw',
            bodyweightKg: 83.5,
            declaredWeightClass: '90',
            competitionBestTotalKg: 500,
            paymentMethod: 'manual_link',
            idempotencyKey: randomUUID(),
          }),
        }).then(async (response) => ({ status: response.status, body: await response.json() })),
      ),
    )

    expect(tally(results), JSON.stringify(results.map((r) => r.body))).toEqual({ 201: 1, 409: 3 })
    expect(results.filter((r) => r.status === 409).every((r) => r.body.code === 'PLU04')).toBe(true)
    const { count } = await admin
      .from('event_registrations')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', event.id)
      .in('status', ['pendiente_pago', 'pagada', 'confirmada'])
    expect(count).toBe(1)
  })
})

describe('idempotencia: el reintento de una compra no duplica', () => {
  it('la misma compra enviada tres veces a la vez y una más tarde devuelve siempre la misma orden', async () => {
    const event = await createEvent()
    const ticketTypeId = await createTicketType(event.id, { quota: 5 })
    const retry = {
      idempotencyKey: randomUUID(),
      accessToken: randomBytes(32).toString('base64url'),
      dni: '30111222',
    }

    // Tres envíos en simultáneo (doble clic + reintento automático) y uno
    // después, que es el cliente que perdió la respuesta y vuelve a pedir.
    const concurrent = await Promise.all(
      [0, 1, 2].map(() => orderRequest(event.slug, ticketTypeId, retry).then(readJson)),
    )
    const late = await readJson(await orderRequest(event.slug, ticketTypeId, retry))
    const results = [...concurrent, late]

    expect(results.map((r) => r.status), JSON.stringify(results.map((r) => r.body))).toEqual([
      201, 201, 201, 201,
    ])
    expect(new Set(results.map((r) => r.body.order.id)).size).toBe(1)
    const { count } = await admin
      .from('tickets')
      .select('id', { count: 'exact', head: true })
      .eq('ticket_type_id', ticketTypeId)
    expect(count).toBe(1)
  })

  it('la misma clave con otro token de acceso no devuelve la orden ajena', async () => {
    const event = await createEvent()
    const ticketTypeId = await createTicketType(event.id)
    const idempotencyKey = randomUUID()
    const first = await readJson(await orderRequest(event.slug, ticketTypeId, { idempotencyKey }))
    expect(first.status).toBe(201)

    const stolen = await readJson(await orderRequest(event.slug, ticketTypeId, { idempotencyKey }))
    expect(stolen.status).toBe(400)
    expect(stolen.body?.order).toBeUndefined()
  })
})
