import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { createTestAthlete } from './helpers/athleteSession.js'
import { createSupabaseTestClient } from './helpers/supabaseTestClient.js'

/**
 * Migración 20271211120000. El reintento de una inscripción ya creada (doble
 * toque, respuesta perdida) devolvía PLU04/PLU03 si entre medio el evento pasó
 * a `agotado` o se cerró la ventana. Ahora devuelve la misma orden. Una clave
 * nueva sigue pasando por todos los chequeos.
 */

const admin = createSupabaseTestClient()
const createdEventIds = []
const createdAthleteIds = []

async function createEvent() {
  const { data, error } = await admin
    .from('events')
    .insert({
      slug: `retry-slot-${randomUUID()}`,
      title: 'Retry After Last Slot',
      venue: 'Test',
      location: 'Test',
      starts_at: new Date(Date.now() + 20 * 86400000).toISOString(),
      ends_at: new Date(Date.now() + 21 * 86400000).toISOString(),
      published: true,
      status: 'inscripcion_abierta',
      capacity: 1,
      price: 15000,
      currency: 'ARS',
    })
    .select('id, slug')
    .single()
  if (error) throw new Error(error.message)
  createdEventIds.push(data.id)
  return data
}

async function athlete() {
  const id = await createTestAthlete(admin)
  createdAthleteIds.push(id)
  return { id }
}

function register(athleteId, eventSlug, idempotencyKey) {
  return admin.rpc('create_competition_registration_v2', {
    p_athlete_id: athleteId,
    p_event_slug: eventSlug,
    p_division: 'Open',
    p_category: 'Raw',
    p_bodyweight_kg: 90,
    p_payment_method: 'mercado_pago',
    p_idempotency_key: idempotencyKey,
  })
}

async function setEvent(eventId, patch) {
  const { error } = await admin.from('events').update(patch).eq('id', eventId)
  if (error) throw new Error(error.message)
}

afterAll(async () => {
  if (createdEventIds.length) {
    const { data: registrations } = await admin
      .from('event_registrations')
      .select('payment_order_id')
      .in('event_id', createdEventIds)
    await admin.from('event_registrations').delete().in('event_id', createdEventIds)
    const orderIds = (registrations ?? []).map((row) => row.payment_order_id).filter(Boolean)
    if (orderIds.length) await admin.from('athlete_payment_orders').delete().in('id', orderIds)
    await admin.from('events').delete().in('id', createdEventIds)
  }
  if (createdAthleteIds.length) await admin.from('athletes').delete().in('id', createdAthleteIds)
})

describe('reintento de inscripción después del último lugar', () => {
  it('el evento pasó a agotado: el reintento devuelve la misma orden y otro atleta sigue afuera', async () => {
    const event = await createEvent()
    const first = await athlete()
    const key = `retry-${randomUUID()}`

    const created = await register(first.id, event.slug, key)
    expect(created.error).toBeNull()
    expect(created.data.duplicate).toBe(false)

    await setEvent(event.id, { status: 'agotado' })

    const retry = await register(first.id, event.slug, key)
    expect(retry.error).toBeNull()
    expect(retry.data.duplicate).toBe(true)
    expect(retry.data.order.id).toBe(created.data.order.id)

    const other = await athlete()
    const blocked = await register(other.id, event.slug, `retry-${randomUUID()}`)
    expect(blocked.error?.code).toBe('PLU04')
  })

  it('la ventana cerró entre medio: el reintento igual devuelve la orden', async () => {
    const event = await createEvent()
    const first = await athlete()
    const key = `retry-${randomUUID()}`

    const created = await register(first.id, event.slug, key)
    expect(created.error).toBeNull()

    await setEvent(event.id, { registration_closes_at: new Date(Date.now() - 60000).toISOString() })

    const retry = await register(first.id, event.slug, key)
    expect(retry.error).toBeNull()
    expect(retry.data.order.id).toBe(created.data.order.id)
  })

  it('la clave de otro atleta no saltea los chequeos', async () => {
    const event = await createEvent()
    const first = await athlete()
    const key = `retry-${randomUUID()}`
    expect((await register(first.id, event.slug, key)).error).toBeNull()

    await setEvent(event.id, { status: 'agotado' })

    const intruder = await athlete()
    const reused = await register(intruder.id, event.slug, key)
    expect(reused.error?.code).toBe('PLU04')
  })
})
