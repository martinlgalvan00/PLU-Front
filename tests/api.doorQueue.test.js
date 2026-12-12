import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

/**
 * "Cargadas desde el celular": la persona de la fila compra por transferencia
 * desde el link del grupo y sube la foto; la puerta la busca (`door-queue`),
 * mira el comprobante (`door-proof`) y la habilita (`door-enable`).
 */

const ORDER_ID = '22222222-2222-4222-8222-222222222222'
const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const PITBULL = 'pitbull-classic-2026'

const headers = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

function stationSession({ eventSlug = PITBULL, eventId = EVENT_ID } = {}) {
  return {
    user: {
      id: 'puerta-1',
      email: 'puerta-1@plu.test',
      role: 'seguridad_plu_arg',
      permissions: ['admin.checkin.execute'],
      eventId,
      eventSlug,
    },
  }
}

function queuedOrder(overrides = {}) {
  return {
    id: ORDER_ID,
    status: 'pendiente',
    provider: 'manual',
    manual_payment_channel: 'bank_transfer',
    payment_proof_path: `${ORDER_ID}/comprobante.jpg`,
    event_slug: PITBULL,
    staff_sale: false,
    ...overrides,
  }
}

function queueRow(overrides = {}) {
  return {
    id: ORDER_ID,
    reference: 'TORD-AB12CD',
    buyer_name: 'Camila Rearte',
    buyer_email: 'camila@example.com',
    amount: 20000,
    currency: 'ARS',
    created_at: '2026-12-12T12:00:00.000Z',
    payment_proof_uploaded_at: '2026-12-12T12:01:00.000Z',
    tickets: [
      { attendee_name: 'Camila Rearte', attendee_dni: '30111222', ticket_types: { name: 'PG' } },
    ],
    ...overrides,
  }
}

function approvedResult({ duplicate = false } = {}) {
  return {
    order: {
      id: ORDER_ID,
      event_id: EVENT_ID,
      status: 'aprobado',
      buyer_email: 'camila@example.com',
      buyer_name: 'Camila Rearte',
      reference: 'TORD-AB12CD',
    },
    tickets: [{ id: 't1', is_primary_credential: true }],
    duplicate,
  }
}

async function withQueueApp(run, { session = stationSession(), repo = {}, settings = {} } = {}) {
  readSessionFromRequest.mockResolvedValue(session)
  const send = vi.fn().mockResolvedValue({ messageId: 'brevo-1' })
  const ticketRepository = {
    resolveEventIdBySlug: vi.fn(async () => EVENT_ID),
    listDoorQueue: vi.fn(async () => [queueRow()]),
    findOrderForDoorApproval: vi.fn(async () => queuedOrder()),
    approve: vi.fn(async () => approvedResult()),
    ...repo,
  }
  const app = createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: null,
    ticketRepository,
    athleteRepository: { findEventSummary: async () => null },
    platformSettingsRepository: { get: async () => settings },
    brevo: { send, configured: true },
    env: { ...process.env, NODE_ENV: 'test', VITE_APP_URL: 'https://plu.test' },
  })
  const server = listen(app)
  try {
    const request = (method) => (path, body) =>
      fetch(`${server.url}/api/tickets${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    await run({ get: request('GET'), post: request('POST'), send, repo: ticketRepository })
  } finally {
    await server.close()
  }
}

afterEach(() => {
  vi.clearAllMocks()
})

describe('GET /door-queue/:eventSlug', () => {
  it('el puesto ve las transferencias con comprobante de su evento, sin mail ni DNI completo', async () => {
    await withQueueApp(async ({ get, repo }) => {
      const response = await get(`/door-queue/${PITBULL}`)
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toContain('no-store')
      const body = await response.json()
      expect(repo.listDoorQueue).toHaveBeenCalledWith(EVENT_ID, { limit: 200 })
      expect(body.orders).toHaveLength(1)
      expect(body.orders[0].attendees[0].dniTail).toBe('•••222')
      const raw = JSON.stringify(body)
      expect(raw).not.toContain('30111222')
      expect(raw).not.toContain('camila@example.com')
    })
  })

  it('filtra por el DNI que muestra la persona', async () => {
    await withQueueApp(
      async ({ get }) => {
        const body = await (await get(`/door-queue/${PITBULL}?q=40999888`)).json()
        expect(body.orders.map((order) => order.id)).toEqual(['o-2'])
      },
      {
        repo: {
          listDoorQueue: vi.fn(async () => [
            queueRow(),
            queueRow({ id: 'o-2', tickets: [{ attendee_name: 'Otro', attendee_dni: '40999888' }] }),
          ]),
        },
      },
    )
  })

  it('seguridad de otro evento: 403 sin leer la lista', async () => {
    await withQueueApp(async ({ get, repo }) => {
      const response = await get('/door-queue/otro-torneo-2027')
      expect(response.status).toBe(403)
      expect(repo.listDoorQueue).not.toHaveBeenCalled()
    })
  })

  it('evento inexistente: 404', async () => {
    await withQueueApp(
      async ({ get }) => {
        expect((await get(`/door-queue/${PITBULL}`)).status).toBe(404)
      },
      { repo: { resolveEventIdBySlug: vi.fn(async () => null) } },
    )
  })
  it('un DNI que no está en la fila dice qué pasa con esa persona (efectivo en el lugar)', async () => {
    const findDoorDniCredentials = vi.fn(async () => ({
      tickets: [
        {
          status: 'pendiente_pago',
          attendee_name: 'Lucía Paz',
          attendee_dni: '40999888',
          ticket_orders: {
            status: 'pendiente',
            provider: 'manual',
            manual_payment_channel: 'cash_pitbull',
            payment_proof_path: null,
            amount: 25000,
            currency: 'ARS',
          },
        },
      ],
      athlete: null,
    }))
    await withQueueApp(
      async ({ get }) => {
        const body = await (await get(`/door-queue/${PITBULL}?q=40.999.888`)).json()
        expect(body.orders).toEqual([])
        expect(body.dniStatus).toEqual({ status: 'cash_pending', name: 'Lucía Paz', amount: 25000, currency: 'ARS' })
        expect(findDoorDniCredentials).toHaveBeenCalledWith(EVENT_ID, '40.999.888')
        expect(JSON.stringify(body)).not.toContain('40999888')
      },
      { repo: { findDoorDniCredentials } },
    )
  })

  it('si el DNI está en la fila no hace falta explicar nada', async () => {
    const findDoorDniCredentials = vi.fn(async () => ({ tickets: [], athlete: null }))
    await withQueueApp(
      async ({ get }) => {
        const body = await (await get(`/door-queue/${PITBULL}?q=30111222`)).json()
        expect(body.orders).toHaveLength(1)
        expect(body.dniStatus).toBeUndefined()
      },
      { repo: { findDoorDniCredentials } },
    )
  })

  it('nombre, código o DNI a medias: no busca el DNI aparte', async () => {
    const findDoorDniCredentials = vi.fn(async () => ({ tickets: [], athlete: null }))
    await withQueueApp(
      async ({ get }) => {
        for (const q of ['Rearte', 'AB12CD', '3011']) {
          const body = await (await get(`/door-queue/${PITBULL}?q=${q}`)).json()
          expect(body.dniStatus).toBeUndefined()
        }
        expect(findDoorDniCredentials).not.toHaveBeenCalled()
      },
      { repo: { findDoorDniCredentials } },
    )
  })

  it('si la búsqueda del DNI falla, la fila igual responde y dice "nadie" sin inventar', async () => {
    const findDoorDniCredentials = vi.fn(async () => {
      throw new Error('timeout')
    })
    await withQueueApp(
      async ({ get }) => {
        const response = await get(`/door-queue/${PITBULL}?q=40999888`)
        expect(response.status).toBe(200)
        const body = await response.json()
        expect(body.orders).toEqual([])
        expect(body.dniStatus).toBeUndefined()
      },
      { repo: { findDoorDniCredentials } },
    )
  })

})

describe('POST /orders/:orderId/door-enable', () => {
  it('habilita una compra pública con comprobante y manda el mail', async () => {
    await withQueueApp(async ({ post, repo, send }) => {
      const response = await post(`/orders/${ORDER_ID}/door-enable`)
      expect(response.status).toBe(200)
      expect((await response.json()).approved).toBe(true)
      expect(repo.approve).toHaveBeenCalledWith(ORDER_ID, expect.anything())
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    })
  })

  it('la respuesta no le pasa al puesto mail, DNI ni QR de la compra', async () => {
    await withQueueApp(async ({ post }) => {
      const response = await post(`/orders/${ORDER_ID}/door-enable`)
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body).toEqual({
        order: { id: ORDER_ID, status: 'aprobado' },
        tickets: [],
        approved: true,
        duplicate: false,
      })
    })
  })

  it('carrera: la RPC dice duplicate y el puesto tampoco recibe las entradas', async () => {
    await withQueueApp(
      async ({ post }) => {
        const body = await (await post(`/orders/${ORDER_ID}/door-enable`)).json()
        expect(body).toMatchObject({ duplicate: true, tickets: [] })
        expect(JSON.stringify(body)).not.toContain('camila@example.com')
      },
      { repo: { approve: vi.fn(async () => approvedResult({ duplicate: true })) } },
    )
  })

  it('cuenta global con solo check-in: no habilita compras públicas', async () => {
    await withQueueApp(
      async ({ post, get, repo }) => {
        expect((await post(`/orders/${ORDER_ID}/door-enable`)).status).toBe(403)
        expect((await get(`/door-queue/${PITBULL}`)).status).toBe(403)
        expect(repo.approve).not.toHaveBeenCalled()
      },
      {
        session: {
          user: {
            id: 'operador-1',
            email: 'operador@plu.test',
            role: 'operador_puerta',
            permissions: ['admin.checkin.execute'],
          },
        },
      },
    )
  })

  it('cuenta global de Finanzas: habilita en cualquier evento', async () => {
    await withQueueApp(
      async ({ post }) => {
        expect((await post(`/orders/${ORDER_ID}/door-enable`)).status).toBe(200)
      },
      {
        session: {
          user: {
            id: 'fin-1',
            email: 'fin@plu.test',
            role: 'finanzas',
            permissions: ['admin.payments.approve'],
          },
        },
      },
    )
  })

  it('al buscar, la base trae más que la lista corta', async () => {
    await withQueueApp(async ({ get, repo }) => {
      await get(`/door-queue/${PITBULL}`)
      await get(`/door-queue/${PITBULL}?q=30111222`)
      expect(repo.listDoorQueue.mock.calls[0][1]).toEqual({ limit: 200 })
      expect(repo.listDoorQueue.mock.calls[1][1].limit).toBeGreaterThan(200)
    })
  })

  it('sin comprobante no se habilita: 409', async () => {
    await withQueueApp(
      async ({ post, repo }) => {
        expect((await post(`/orders/${ORDER_ID}/door-enable`)).status).toBe(409)
        expect(repo.approve).not.toHaveBeenCalled()
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () => queuedOrder({ payment_proof_path: null })),
        },
      },
    )
  })

  it('Mercado Pago o efectivo no pasan por acá: 409', async () => {
    for (const overrides of [
      { provider: 'mercadopago', manual_payment_channel: null },
      { manual_payment_channel: 'cash_pitbull' },
    ]) {
      await withQueueApp(
        async ({ post, repo }) => {
          expect((await post(`/orders/${ORDER_ID}/door-enable`)).status).toBe(409)
          expect(repo.approve).not.toHaveBeenCalled()
        },
        { repo: { findOrderForDoorApproval: vi.fn(async () => queuedOrder(overrides)) } },
      )
    }
  })

  it('una compra cancelada o rechazada no vuelve por la puerta: 409', async () => {
    await withQueueApp(
      async ({ post, repo }) => {
        expect((await post(`/orders/${ORDER_ID}/door-enable`)).status).toBe(409)
        expect(repo.approve).not.toHaveBeenCalled()
      },
      {
        repo: { findOrderForDoorApproval: vi.fn(async () => queuedOrder({ status: 'cancelado' })) },
      },
    )
  })

  it('dos guardias a la vez: la segunda sabe que ya está, sin mail ni entradas ajenas', async () => {
    await withQueueApp(
      async ({ post, send, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-enable`)
        expect(response.status).toBe(200)
        const body = await response.json()
        expect(body).toMatchObject({ approved: true, duplicate: true, tickets: [] })
        expect(repo.approve).not.toHaveBeenCalled()
        await new Promise((resolve) => setTimeout(resolve, 50))
        expect(send).not.toHaveBeenCalled()
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () => queuedOrder({ status: 'aprobado' })),
        },
      },
    )
  })

  it('seguridad de otro evento: 403', async () => {
    await withQueueApp(
      async ({ post, repo }) => {
        expect((await post(`/orders/${ORDER_ID}/door-enable`)).status).toBe(403)
        expect(repo.approve).not.toHaveBeenCalled()
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () => queuedOrder({ event_slug: 'otro-2027' })),
        },
      },
    )
  })

  it('con la validación de entradas apagada: no aprueba', async () => {
    await withQueueApp(
      async ({ post, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-enable`)
        expect(response.status).toBeGreaterThanOrEqual(400)
        expect(repo.approve).not.toHaveBeenCalled()
      },
      { settings: { ticketValidationEnabled: false } },
    )
  })
})

describe('GET /orders/:orderId/door-proof', () => {
  it('no muestra el comprobante de una compra que ya no espera en la puerta: 409', async () => {
    await withQueueApp(
      async ({ get }) => {
        expect((await get(`/orders/${ORDER_ID}/door-proof`)).status).toBe(409)
      },
      {
        repo: { findOrderForDoorApproval: vi.fn(async () => queuedOrder({ status: 'aprobado' })) },
      },
    )
  })

  it('seguridad de otro evento: 403', async () => {
    await withQueueApp(
      async ({ get }) => {
        expect((await get(`/orders/${ORDER_ID}/door-proof`)).status).toBe(403)
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () => queuedOrder({ event_slug: 'otro-2027' })),
        },
      },
    )
  })
})
