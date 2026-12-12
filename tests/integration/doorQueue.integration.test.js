import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../server/app.js'
import { createSupabaseTicketRepository } from '../../server/modules/ticketing/supabaseTicketRepository.js'
import {
  authHeaders,
  buildStaffUser,
  createPrismaDouble,
  loginStaff,
} from './helpers/staffSession.js'
import { createSupabaseTestClient, listen } from './helpers/supabaseTestClient.js'

/**
 * "Del celular" contra Postgres real: la consulta de la fila (columnas,
 * filtros y el embebido de entradas y tipos) y la ruta con la cuenta del
 * puesto. Los tests de rutas usan un repositorio doble; esto prueba que
 * PostgREST acepta la consulta tal como sale a producción.
 */

const admin = createSupabaseTestClient()
const createdEventIds = []
const prismaUsers = []
let target
let event
let otherEvent

function must({ data, error }) {
  if (error) throw new Error(error.message)
  return data
}

async function createEvent(label) {
  const created = must(
    await admin
      .from('events')
      .insert({
        slug: `fila-${label}-${randomUUID()}`,
        title: `Fila ${label}`,
        venue: 'Test',
        location: 'Test',
        starts_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
        ends_at: new Date(Date.now() + 2 * 86_400_000).toISOString(),
        published: true,
        status: 'cupos_limitados',
        rules: { ticketsEnabled: true },
      })
      .select('id, slug')
      .single(),
  )
  createdEventIds.push(created.id)
  return created
}

async function stationCookie(eventRow) {
  const user = await buildStaffUser({
    role: 'seguridad_plu_arg',
    email: `fila-${randomUUID().slice(0, 8)}@pluarg.test`,
    eventId: eventRow.id,
    eventSlug: eventRow.slug,
  })
  prismaUsers.push(user)
  const { cookie } = await loginStaff(target.url, { email: user.email, eventSlug: eventRow.slug })
  return cookie
}

beforeAll(async () => {
  target = listen(
    createApp({
      supabaseAdmin: admin,
      prisma: createPrismaDouble(prismaUsers),
      brevo: { configured: false, send: async () => ({ messageId: 'integration-noop' }) },
      env: { ...process.env, APP_PRODUCTION: 'true', PAYMENTS_MOCK: 'false' },
    }),
  )
  event = await createEvent('puerta')
  otherEvent = await createEvent('otra')
})

afterAll(async () => {
  await target?.close()
  for (const eventId of createdEventIds) {
    await admin.from('events').delete().eq('id', eventId)
  }
})

describe('fila de la puerta contra la base', () => {
  it('la consulta del repositorio corre y devuelve una lista', async () => {
    const repo = createSupabaseTicketRepository(admin)
    await expect(repo.listDoorQueue(event.id)).resolves.toEqual([])
    await expect(repo.listDoorQueue(event.id, { limit: 2000 })).resolves.toEqual([])
    // Buscando también trae las aprobadas: las dos consultas tienen que correr.
    await expect(
      repo.listDoorQueue(event.id, { limit: 2000, includeApproved: true }),
    ).resolves.toEqual([])
  })

  it('la búsqueda del DNI que no está en la fila corre contra el esquema real', async () => {
    const repo = createSupabaseTicketRepository(admin)
    // Columnas, el embebido de la compra (tickets -> ticket_orders) y el
    // camino del atleta: PostgREST rechaza un embebido o columna que no existe.
    await expect(repo.findDoorDniCredentials(event.id, '30.111.222')).resolves.toEqual({
      tickets: [],
      athlete: null,
    })
  })

  it('el puesto de su evento la lee por HTTP; el de otro evento no', async () => {
    const cookie = await stationCookie(event)
    const ok = await fetch(`${target.url}/api/tickets/door-queue/${event.slug}?q=30111222`, {
      headers: authHeaders(cookie),
    })
    const body = await ok.json()
    expect(ok.status, JSON.stringify(body)).toBe(200)
    // Un DNI entero que no está en la fila trae qué pasa con esa persona.
    expect(body).toEqual({ orders: [], dniStatus: { status: 'none' } })

    const otherCookie = await stationCookie(otherEvent)
    const denied = await fetch(`${target.url}/api/tickets/door-queue/${event.slug}`, {
      headers: authHeaders(otherCookie),
    })
    expect(denied.status).toBe(403)
  })
})
