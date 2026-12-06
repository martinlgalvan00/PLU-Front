import { randomBytes, randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { createSupabaseTestClient } from './helpers/supabaseTestClient.js'

/**
 * El sello de la lista de puerta decide si el dispositivo recibe 304. Si no
 * cambia cuando cambia algo que la lista (o la ventana de puerta) devuelve,
 * el dispositivo se queda con la lista vieja y puede admitir offline una
 * entrada que ya no vale.
 */

const admin = createSupabaseTestClient()
const createdEventIds = []

afterAll(async () => {
  if (createdEventIds.length) {
    await admin.from('events').delete().in('id', createdEventIds)
  }
})

async function revision(slug) {
  const { data, error } = await admin.rpc('staff_get_event_checkin_allowlist_revision', {
    p_event_slug: slug,
  })
  if (error) throw new Error(error.message)
  return data
}

async function must(promise) {
  const { data, error } = await promise
  if (error) throw new Error(error.message)
  return data
}

async function createFixture() {
  const startsAt = new Date(Date.now() + 7 * 86400000)
  const event = await must(
    admin
      .from('events')
      .insert({
        slug: `allowlist-revision-${randomUUID()}`,
        title: 'Allowlist Revision Event',
        venue: 'Test',
        location: 'Test',
        starts_at: startsAt.toISOString(),
        ends_at: new Date(startsAt.getTime() + 86400000).toISOString(),
        published: true,
        status: 'cupos_limitados',
        rules: { ticketsEnabled: true },
      })
      .select('id, slug')
      .single(),
  )
  createdEventIds.push(event.id)
  const type = await must(
    admin
      .from('ticket_types')
      .insert({ event_id: event.id, name: 'General', price: 12000 })
      .select('id')
      .single(),
  )
  const days = await must(
    admin
      .from('event_days')
      .insert([
        { event_id: event.id, day_index: 1, date: startsAt.toISOString().slice(0, 10), label: 'Día 1' },
        {
          event_id: event.id,
          day_index: 2,
          date: new Date(startsAt.getTime() + 86400000).toISOString().slice(0, 10),
          label: 'Día 2',
        },
      ])
      .select('id, day_index'),
  )
  const [day1, day2] = [...days].sort((a, b) => a.day_index - b.day_index)
  await must(admin.from('ticket_type_days').insert({ ticket_type_id: type.id, event_day_id: day1.id }))
  const order = await must(
    admin.rpc('create_ticket_order_v3', {
      p_event_slug: event.slug,
      p_attendees: [
        {
          fullName: 'Sello Puerta',
          dni: String(30000000 + Math.floor(Math.random() * 9000000)),
          ticketTypeId: type.id,
          addonIds: [],
        },
      ],
      p_buyer: { provider: 'mercado_pago', name: 'Sello Puerta', email: 'sello@example.test' },
      p_idempotency_key: randomUUID(),
      p_access_token_hash: randomBytes(32).toString('hex'),
    }),
  )
  const [ticket] = await must(admin.from('tickets').select('id, updated_at').eq('order_id', order.order.id))
  return { event, typeId: type.id, day1, day2, ticket }
}

describe('sello de la lista de puerta', () => {
  it('es estable mientras no cambia nada', async () => {
    const { event } = await createFixture()
    expect(await revision(event.slug)).toBe(await revision(event.slug))
  })

  it('cambia con un cambio de entrada que no toca updated_at', async () => {
    const { event, ticket } = await createFixture()
    const before = await revision(event.slug)
    // Mismo updated_at a propósito: así escriben varias rutas (p. ej. la
    // entrada de prueba) y el sello viejo no lo veía.
    await must(
      admin
        .from('tickets')
        .update({ status: 'cancelada', updated_at: ticket.updated_at })
        .eq('id', ticket.id),
    )
    expect(await revision(event.slug)).not.toBe(before)
  })

  it('cambia cuando se corrigen las jornadas del pase o del evento', async () => {
    const { event, typeId, day1, day2 } = await createFixture()

    const initial = await revision(event.slug)
    await must(admin.from('ticket_type_days').insert({ ticket_type_id: typeId, event_day_id: day2.id }))
    const withSecondDay = await revision(event.slug)
    expect(withSecondDay).not.toBe(initial)

    await must(
      admin
        .from('event_days')
        .update({ date: new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10) })
        .eq('id', day1.id),
    )
    const movedDay = await revision(event.slug)
    expect(movedDay).not.toBe(withSecondDay)

    await must(
      admin
        .from('events')
        // Una hora más tarde: sigue antes del cierre (events_check).
        .update({ starts_at: new Date(Date.now() + 7 * 86400000 + 3600000).toISOString() })
        .eq('id', event.id),
    )
    expect(await revision(event.slug)).not.toBe(movedDay)
  })
})
