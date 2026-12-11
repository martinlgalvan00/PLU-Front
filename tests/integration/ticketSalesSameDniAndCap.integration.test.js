import { randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../server/app.js'
import { createSupabaseTestClient, listen } from './helpers/supabaseTestClient.js'

/**
 * Lo que frenó la venta la víspera del Pitbull (11/12), contra Postgres real
 * (create_ticket_order_v3 + get_event_ticket_availability):
 * - un entrenador que va los dos días saca dos entradas de 1 día con su DNI;
 * - una tercera con el mismo DNI se rechaza antes de llegar a la base;
 * - comprar otro día en una compra aparte nunca estuvo bloqueado;
 * - el tope del evento corta con PLU04 y, sin la fila de tope, se vende sin
 *   límite (lo mismo que dejar vacío «Tope de entradas» en el panel).
 */
const mutationHeaders = {
  Origin: 'http://localhost:5173',
  'Content-Type': 'application/json',
  'X-PLU-Request': 'browser',
}

const COACH_DNI = '27444555'

function buyOrder(baseUrl, eventSlug, attendees) {
  return fetch(`${baseUrl}/api/tickets/orders`, {
    method: 'POST',
    headers: mutationHeaders,
    body: JSON.stringify({
      eventSlug,
      provider: 'manual',
      idempotencyKey: randomUUID(),
      accessToken: randomBytes(32).toString('base64url'),
      attendees,
    }),
  })
}

describe('venta de entradas: mismo DNI por día y tope del evento (Postgres)', () => {
  const supabaseAdmin = createSupabaseTestClient()
  const eventSlug = `venta-dni-tope-${randomUUID()}`
  const createdOrderIds = []
  let eventId
  let oneDayTypeId
  let target

  const coach = (overrides = {}) => ({
    fullName: 'Entrenador Dos Días',
    dni: COACH_DNI,
    ticketTypeId: oneDayTypeId,
    addonIds: [],
    ...overrides,
  })

  async function availability() {
    const response = await fetch(`${target.url}/api/tickets/availability/${eventSlug}`)
    expect(response.status).toBe(200)
    return (await response.json()).availability.event
  }

  beforeAll(async () => {
    const { data: event, error: eventError } = await supabaseAdmin
      .from('events')
      .insert({
        slug: eventSlug,
        title: 'Venta mismo DNI',
        venue: 'Test',
        location: 'Test',
        // Transferencia cierra 72 h antes del inicio: a una semana sigue abierta.
        starts_at: new Date(Date.now() + 7 * 86400000).toISOString(),
        ends_at: new Date(Date.now() + 8 * 86400000).toISOString(),
        published: true,
        status: 'cupos_limitados',
        rules: { ticketsEnabled: true },
      })
      .select('id')
      .single()
    expect(eventError).toBeNull()
    eventId = event.id

    const { data: oneDay, error: typeError } = await supabaseAdmin
      .from('ticket_types')
      .insert({
        event_id: eventId,
        name: 'ENTRENADOR 1 DÍA',
        price: 27000,
        qr_validity_mode: 'first_entry_day',
        access_usage_mode: 'once_total',
      })
      .select('id')
      .single()
    expect(typeError).toBeNull()
    oneDayTypeId = oneDay.id

    target = listen(createApp({ supabaseAdmin }))
  })

  afterAll(async () => {
    await target?.close()
    if (createdOrderIds.length > 0) {
      await supabaseAdmin.from('tickets').delete().in('order_id', createdOrderIds)
      await supabaseAdmin.from('ticket_orders').delete().in('id', createdOrderIds)
    }
    if (eventId) await supabaseAdmin.from('event_capacity_rules').delete().eq('event_id', eventId)
    if (oneDayTypeId) await supabaseAdmin.from('ticket_types').delete().eq('id', oneDayTypeId)
    if (eventId) await supabaseAdmin.from('events').delete().eq('id', eventId)
  })

  it('dos entradas de 1 día con el mismo DNI en una compra: una por día', async () => {
    const response = await buyOrder(target.url, eventSlug, [coach(), coach()])
    const body = await response.json()
    expect(response.status).toBe(201)
    createdOrderIds.push(body.order.id)
    expect(body.tickets).toHaveLength(2)
    expect(body.tickets.map((ticket) => ticket.attendee_dni)).toEqual([COACH_DNI, COACH_DNI])
  })

  it('una tercera con el mismo DNI se rechaza con 400 y no crea nada', async () => {
    const { count: before } = await supabaseAdmin
      .from('tickets')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', eventId)
    const response = await buyOrder(target.url, eventSlug, [coach(), coach(), coach()])
    expect(response.status).toBe(400)
    const { count: after } = await supabaseAdmin
      .from('tickets')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', eventId)
    expect(after).toBe(before)
  })

  it('el mismo DNI puede volver a comprar en otra compra', async () => {
    const response = await buyOrder(target.url, eventSlug, [coach()])
    const body = await response.json()
    expect(response.status).toBe(201)
    createdOrderIds.push(body.order.id)
  })

  it('con tope, corta con PLU04; sin la fila de tope vende sin límite', async () => {
    // Ya hay 3 entradas vivas: un tope de 4 deja lugar para una sola.
    const { error: ruleError } = await supabaseAdmin
      .from('event_capacity_rules')
      .insert({ event_id: eventId, scope: 'event', key: '', limit_count: 4 })
    expect(ruleError).toBeNull()
    expect(await availability()).toEqual({ limit: 4, remaining: 1 })

    const overflow = await buyOrder(target.url, eventSlug, [
      coach({ fullName: 'Público Uno', dni: '30111222' }),
      coach({ fullName: 'Público Dos', dni: '30111223' }),
    ])
    const overflowBody = await overflow.json()
    expect(overflow.status).toBe(409)
    expect(overflowBody.code).toBe('PLU04')

    await supabaseAdmin.from('event_capacity_rules').delete().eq('event_id', eventId).eq('scope', 'event')
    expect(await availability()).toEqual({ limit: null, remaining: null })

    const unlimited = await buyOrder(target.url, eventSlug, [
      coach({ fullName: 'Público Uno', dni: '30111222' }),
      coach({ fullName: 'Público Dos', dni: '30111223' }),
    ])
    const unlimitedBody = await unlimited.json()
    expect(unlimited.status).toBe(201)
    createdOrderIds.push(unlimitedBody.order.id)
  })
})
