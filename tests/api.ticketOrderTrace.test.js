import { describe, expect, it } from 'vitest'
import { createApp } from '../server/app.js'
import {
  authHeaders,
  buildStaffUser,
  createPrismaDouble,
  loginStaff,
} from './integration/helpers/staffSession.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * Contrato HTTP de la traza de una orden de entradas: quién la puede leer y
 * que no se lleva DNI ni QR. Las reglas de la línea de tiempo se prueban en
 * `ticketOrderTrace.test.js`.
 */

const ORDER_ID = '22222222-2222-4222-8222-222222222222'
const EVENT_ID = '11111111-1111-4111-8111-111111111111'

/** Doble mínimo de supabase-js: cada tabla responde sus filas, encadenable. */
function supabaseDouble(tables) {
  return {
    from(table) {
      const rows = tables[table] ?? []
      const builder = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        order: () => builder,
        limit: () => builder,
        or: () => builder,
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (resolve, reject) => Promise.resolve({ data: rows, error: null }).then(resolve, reject),
      }
      return builder
    },
  }
}

const TABLES = {
  ticket_orders: [
    {
      id: ORDER_ID,
      event_id: EVENT_ID,
      reference: 'TORD-1',
      status: 'aprobado',
      provider: 'manual',
      created_at: '2026-12-01T10:00:00.000Z',
      approved_at: '2026-12-01T12:00:00.000Z',
      event: { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' },
    },
  ],
  tickets: [{ id: 't1', ticket_code: 'TCK-1', attendee_name: 'Camila', status: 'pagada', attendee_dni: '30111222' }],
  check_ins: [{ ticket_id: 't1', gate: 'A', scanned_at: '2026-12-12T09:00:00.000Z', scanned_by_label: 'Ana' }],
}

async function withApp(run, { role = 'admin_maximal', tables = TABLES } = {}) {
  const staff = await buildStaffUser({ role, email: `${role}@trace.test` })
  const prisma = createPrismaDouble([staff])
  const app = createApp({
    prisma,
    supabaseAdmin: supabaseDouble(tables),
    ticketRepository: {},
    platformSettingsRepository: { get: async () => ({}) },
    env: { ...process.env, NODE_ENV: 'test', SHARED_RATE_LIMIT_ENABLED: 'false' },
  })
  const server = listen(app)
  try {
    const { cookie } = await loginStaff(server.url, { email: staff.email })
    const get = (path) => fetch(`${server.url}${path}`, { headers: authHeaders(cookie) })
    await run({ get })
  } finally {
    await server.close()
  }
}

describe('GET /api/tickets/orders/:id/trace', () => {
  it('Finanzas lee la línea de tiempo completa, sin DNI', async () => {
    await withApp(async ({ get }) => {
      const response = await get(`/api/tickets/orders/${ORDER_ID}/trace`)
      expect(response.status).toBe(200)
      const { trace } = await response.json()
      expect(trace.order.reference).toBe('TORD-1')
      expect(trace.events.map((event) => event.type)).toEqual([
        'order.created',
        'order.approved',
        'ticket.checked_in',
      ])
      expect(trace.findings).toContainEqual({ key: 'all_entered', count: 1, tone: 'success' })
      expect(JSON.stringify(trace)).not.toContain('30111222')
    })
  })

  it('una orden que no existe es 404 y un id inválido 400', async () => {
    await withApp(
      async ({ get }) => {
        expect((await get(`/api/tickets/orders/${ORDER_ID}/trace`)).status).toBe(404)
        expect((await get('/api/tickets/orders/no-es-uuid/trace')).status).toBe(400)
      },
      { tables: {} },
    )
  })

  it('una cuenta sin lectura de cobros no la ve', async () => {
    await withApp(
      async ({ get }) => {
        const response = await get(`/api/tickets/orders/${ORDER_ID}/trace`)
        expect([401, 403]).toContain(response.status)
      },
      { role: 'viewer_plu_usa' },
    )
  })
})
