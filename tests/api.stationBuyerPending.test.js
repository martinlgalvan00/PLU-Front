import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

// 12/12, caso real: una persona compró 5 entradas en efectivo para su familia. En
// el puesto, su DNI lo mostraba como competidor que ya entró, sin ninguna
// señal de la compra sin cobrar. Ahora la respuesta del DNI la resume.

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'

const headers = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

const session = {
  user: {
    id: 'puerta-1',
    email: 'puerta-1@plu.test',
    role: 'seguridad_plu_arg',
    permissions: ['admin.checkin.execute'],
    eventId: EVENT_ID,
    eventSlug: 'torneo-a',
    securityZone: { name: 'Puerta principal', scope: 'gate_tickets' },
  },
}

function supabaseDouble() {
  const event = {
    id: EVENT_ID,
    slug: 'torneo-a',
    ends_at: '2099-01-01T12:00:00Z',
    event_days: [{ date: '2099-01-01' }],
  }
  const chain = (rows) => {
    const self = {
      select: () => self,
      eq: () => self,
      in: () => self,
      neq: () => self,
      order: () => self,
      gte: () => self,
      limit: async () => ({ data: rows, error: null }),
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    }
    return self
  }
  return {
    from: (table) => {
      if (table === 'events') return chain([event])
      if (['tickets', 'check_ins'].includes(table)) return chain([])
      return {
        upsert: () => ({ select: async () => ({ data: [], error: null }) }),
        insert: async () => ({ data: null, error: null }),
      }
    },
  }
}

function appWith(repo) {
  return createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: supabaseDouble(),
    ticketRepository: {
      resolveEventIdBySlug: vi.fn(async () => EVENT_ID),
      lookupCheckinCredentials: vi.fn(async () => []),
      locateTicketForCheckIn: vi.fn(async () => null),
      getRegistrationEventId: vi.fn(async () => EVENT_ID),
      ...repo,
    },
    env: { ...process.env, NODE_ENV: 'test' },
  })
}

const familyOrder = {
  id: 'o-familia',
  amount: 75000,
  currency: 'ARS',
  manual_payment_channel: 'cash_pitbull',
  payment_proof_path: null,
  tickets: Array.from({ length: 5 }, () => ({ status: 'pendiente_pago', is_primary_credential: true })),
}

function scan(server, code, extra = {}) {
  return fetch(`${server.url}/api/tickets/checkin/station`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ eventSlug: 'torneo-a', code, ...extra }),
  })
}

afterEach(() => vi.clearAllMocks())

describe('puesto: lo que compró para otros quien se busca por DNI', () => {
  it('el DNI tipeado trae cantidad, monto y canal; sin nombres ni ids', async () => {
    readSessionFromRequest.mockResolvedValue(session)
    const athleteIdsByDni = vi.fn(async () => ['athlete-comprador'])
    const findBuyerPendingOrders = vi.fn(async () => [familyOrder])
    const server = listen(appWith({ athleteIdsByDni, findBuyerPendingOrders }))
    try {
      const body = await (await scan(server, 'DNI:30999888', { dniEntry: 'typed', mode: 'preview' })).json()
      expect(body.buyerPending).toEqual({ entries: 5, amount: 75000, currency: 'ARS', channel: 'cash' })
      expect(athleteIdsByDni).toHaveBeenCalledWith('30999888')
      expect(findBuyerPendingOrders).toHaveBeenCalledWith(EVENT_ID, ['athlete-comprador'])
      expect(JSON.stringify(body)).not.toContain('athlete-comprador')
      expect(JSON.stringify(body)).not.toContain('o-familia')
    } finally {
      await server.close()
    }
  })

  it('sin compras pendientes como comprador, la respuesta no cambia', async () => {
    readSessionFromRequest.mockResolvedValue(session)
    const server = listen(
      appWith({
        athleteIdsByDni: vi.fn(async () => ['athlete-x']),
        findBuyerPendingOrders: vi.fn(async () => []),
      }),
    )
    try {
      const body = await (await scan(server, 'DNI:30999888', { dniEntry: 'typed', mode: 'preview' })).json()
      expect(body).not.toHaveProperty('buyerPending')
    } finally {
      await server.close()
    }
  })

  it('si la lectura del comprador falla, el escaneo responde igual', async () => {
    readSessionFromRequest.mockResolvedValue(session)
    const server = listen(
      appWith({
        athleteIdsByDni: vi.fn(async () => {
          throw new Error('timeout')
        }),
      }),
    )
    try {
      const response = await scan(server, 'DNI:30999888', { dniEntry: 'typed', mode: 'preview' })
      expect(response.status).toBe(200)
      expect(await response.json()).not.toHaveProperty('buyerPending')
    } finally {
      await server.close()
    }
  })

  it('un QR no dispara la lectura del comprador', async () => {
    readSessionFromRequest.mockResolvedValue(session)
    const athleteIdsByDni = vi.fn(async () => [])
    const server = listen(appWith({ athleteIdsByDni }))
    try {
      await scan(server, 'f6666666-6666-4666-8666-666666666666', { mode: 'preview' })
      expect(athleteIdsByDni).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })
})
