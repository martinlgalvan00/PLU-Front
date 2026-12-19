import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'
import { HttpError } from '../server/lib/errors.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

/**
 * "Aprobar QRs" (antes "Cargadas desde el celular"): la persona de la fila compra por transferencia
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

function memoryMails() {
  const logs = new Map()
  return {
    async beginEmail(input) {
      if (logs.has(input.idempotencyKey)) {
        return { created: false, emailLog: logs.get(input.idempotencyKey) }
      }
      const emailLog = { id: input.idempotencyKey, status: 'sending', params: input.params }
      logs.set(input.idempotencyKey, emailLog)
      return { created: true, emailLog }
    },
    async completeEmail(id, patch) {
      const next = { ...logs.get(id), ...patch, id }
      logs.set(id, next)
      return next
    },
    async findSuppression() {
      return null
    },
  }
}

function confirmation(email = 'camila@example.com') {
  return {
    order: {
      id: ORDER_ID,
      event_id: EVENT_ID,
      status: 'aprobado',
      buyer_name: 'Camila Rearte',
      buyer_email: email,
      reference: 'TORD-AB12CD',
    },
    event: { title: 'Pitbull Classic', slug: PITBULL, starts_at: '2026-12-12T12:00:00.000Z' },
    tickets: [
      {
        id: 't1',
        is_primary_credential: true,
        ticket_code: 'TCK-00001441',
        qr_token: '33333333-3333-4333-8333-333333333333',
        gate_code: 'K4M-7QP',
        attendee_name: 'Camila Rearte',
        credential_label: 'Espectador',
        status: 'pagada',
      },
    ],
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
    notificationRepository: memoryMails(),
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
      expect(repo.listDoorQueue).toHaveBeenCalledWith(EVENT_ID, {
        limit: 200,
        includeApproved: false,
      })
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

  it('marca la pendiente que repite una compra aprobada, sin mandar el mail', async () => {
    const listApprovedForBuyers = vi.fn(async () => [
      queueRow({ id: 'o-ok', reference: 'TORD-OK1234', status: 'aprobado' }),
    ])
    await withQueueApp(
      async ({ get }) => {
        const body = await (await get(`/door-queue/${PITBULL}`)).json()
        expect(listApprovedForBuyers).toHaveBeenCalledWith(EVENT_ID, {
          athleteIds: [undefined],
          emails: ['camila@example.com'],
        })
        expect(body.orders[0].duplicateOf).toMatchObject({ reference: 'TORD-OK1234', total: 1 })
        expect(JSON.stringify(body)).not.toContain('camila@example.com')
      },
      {
        repo: {
          listDoorQueue: vi.fn(async () => [queueRow({ status: 'pendiente' })]),
          listApprovedForBuyers,
        },
      },
    )
  })

  it('si no puede leer las aprobadas, la fila sale igual', async () => {
    await withQueueApp(
      async ({ get }) => {
        const response = await get(`/door-queue/${PITBULL}`)
        expect(response.status).toBe(200)
        const body = await response.json()
        expect(body.orders).toHaveLength(1)
        expect(body.orders[0].duplicateOf).toBeUndefined()
      },
      {
        repo: {
          listDoorQueue: vi.fn(async () => [queueRow({ status: 'pendiente' })]),
          listApprovedForBuyers: vi.fn(async () => {
            throw new Error('caída')
          }),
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

  it('el DNI de quien compró para otros encuentra su compra (12/12)', async () => {
    const family = queueRow({
      buyer_name: 'Bruno Ferreyra',
      buyer_athlete_id: 'athlete-comprador',
      manual_payment_channel: 'cash_pitbull',
      payment_proof_path: null,
      amount: 75000,
      tickets: [
        { attendee_name: 'Lucía Ferreyra', attendee_dni: '31222333', ticket_types: { name: 'PG' } },
        { attendee_name: 'Ana Rossi', attendee_dni: '31444555', ticket_types: { name: 'PG' } },
      ],
    })
    const athleteIdsByDni = vi.fn(async () => ['athlete-comprador'])
    const findDoorDniCredentials = vi.fn(async () => ({ tickets: [], athlete: null }))
    await withQueueApp(
      async ({ get }) => {
        const body = await (await get(`/door-queue/${PITBULL}?q=30.999.888`)).json()
        expect(athleteIdsByDni).toHaveBeenCalledWith('30.999.888')
        expect(body.orders).toHaveLength(1)
        expect(body.orders[0]).toMatchObject({ kind: 'cash', boughtByQuery: true, buyerName: 'Bruno Ferreyra' })
        expect(body.dniStatus).toBeUndefined()
        expect(JSON.stringify(body)).not.toContain('athlete-comprador')
      },
      { repo: { listDoorQueue: vi.fn(async () => [family]), athleteIdsByDni, findDoorDniCredentials } },
    )
  })

  it('si falla la búsqueda del comprador, la fila responde con lo demás', async () => {
    const athleteIdsByDni = vi.fn(async () => {
      throw new Error('timeout')
    })
    await withQueueApp(
      async ({ get }) => {
        const response = await get(`/door-queue/${PITBULL}?q=30111222`)
        expect(response.status).toBe(200)
        expect((await response.json()).orders).toHaveLength(1)
      },
      { repo: { athleteIdsByDni, findDoorDniCredentials: vi.fn(async () => ({ tickets: [], athlete: null })) } },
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
      expect(repo.approve).toHaveBeenCalledWith(ORDER_ID, expect.anything(), {
        overrideReason: null,
      })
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
      // Sin búsqueda, solo las pendientes; buscando, también las aprobadas
      // (para reenviar el QR o corregir el mail).
      expect(repo.listDoorQueue.mock.calls[0][1]).toEqual({ limit: 200, includeApproved: false })
      expect(repo.listDoorQueue.mock.calls[1][1].limit).toBeGreaterThan(200)
      expect(repo.listDoorQueue.mock.calls[1][1].includeApproved).toBe(true)
    })
  })

  it('transferencia sin comprobante, sin foto ni confirmación: 409', async () => {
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

  it('Mercado Pago o Wise no pasan por acá: 409', async () => {
    for (const overrides of [
      { provider: 'mercadopago', manual_payment_channel: null },
      { manual_payment_channel: 'wise' },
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

describe('Aprobar QRs: efectivo y transferencia sin comprobante', () => {
  const cashOrder = () =>
    queuedOrder({ manual_payment_channel: 'cash_pitbull', payment_proof_path: null })
  const bareTransfer = () => queuedOrder({ payment_proof_path: null })

  it('efectivo: con "cobré" aprueba y manda el QR por mail', async () => {
    await withQueueApp(
      async ({ post, repo, send }) => {
        const response = await post(`/orders/${ORDER_ID}/door-enable`, { cashCollected: true })
        expect(response.status).toBe(200)
        expect(repo.approve).toHaveBeenCalledWith(ORDER_ID, expect.anything(), {
          overrideReason: null,
        })
        await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
      },
      { repo: { findOrderForDoorApproval: vi.fn(async () => cashOrder()) } },
    )
  })

  it('efectivo sin confirmar que se cobró: 400 y no aprueba', async () => {
    await withQueueApp(
      async ({ post, repo }) => {
        expect((await post(`/orders/${ORDER_ID}/door-enable`, {})).status).toBe(400)
        expect(repo.approve).not.toHaveBeenCalled()
      },
      { repo: { findOrderForDoorApproval: vi.fn(async () => cashOrder()) } },
    )
  })

  it('transferencia vista en el celular, sin foto: aprueba con motivo auditado', async () => {
    await withQueueApp(
      async ({ post, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-enable`, { withoutProof: true })
        expect(response.status).toBe(200)
        expect(repo.approve).toHaveBeenCalledWith(ORDER_ID, expect.anything(), {
          overrideReason: expect.stringContaining('sin foto del comprobante'),
        })
      },
      { repo: { findOrderForDoorApproval: vi.fn(async () => bareTransfer()) } },
    )
  })

  it('transferencia con la foto sacada en la puerta: la registra y aprueba', async () => {
    const proofPath = `${ORDER_ID}/puerta.jpg`
    await withQueueApp(
      async ({ post, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-enable`, { proofPath })
        expect(response.status).toBe(200)
        expect(repo.registerStaffProof).toHaveBeenCalledWith(ORDER_ID, proofPath)
        expect(repo.approve).toHaveBeenCalledWith(ORDER_ID, expect.anything(), {
          overrideReason: null,
        })
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () => bareTransfer()),
          proofObjectExists: vi.fn(async () => true),
          registerStaffProof: vi.fn(async () => ({})),
        },
      },
    )
  })

  it('una foto de otra compra o que no se subió: 400', async () => {
    await withQueueApp(
      async ({ post, repo }) => {
        const other = '99999999-9999-4999-8999-999999999999/x.jpg'
        expect((await post(`/orders/${ORDER_ID}/door-enable`, { proofPath: other })).status).toBe(
          400,
        )
        const mine = `${ORDER_ID}/x.jpg`
        expect((await post(`/orders/${ORDER_ID}/door-enable`, { proofPath: mine })).status).toBe(
          400,
        )
        expect(repo.registerStaffProof).not.toHaveBeenCalled()
        expect(repo.approve).not.toHaveBeenCalled()
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () => bareTransfer()),
          proofObjectExists: vi.fn(async () => false),
          registerStaffProof: vi.fn(),
        },
      },
    )
  })

  it('campos de más en el cuerpo: 400', async () => {
    await withQueueApp(async ({ post, repo }) => {
      const response = await post(`/orders/${ORDER_ID}/door-enable`, {
        overrideReason: 'x'.repeat(20),
      })
      expect(response.status).toBe(400)
      expect(repo.approve).not.toHaveBeenCalled()
    })
  })

  it('pide dónde subir la foto solo para una transferencia sin comprobante', async () => {
    const upload = { fileName: 'comprobante.jpg', contentType: 'image/jpeg', size: 1000 }
    await withQueueApp(
      async ({ post, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-proof-upload`, upload)
        expect(response.status).toBe(201)
        expect((await response.json()).proofUpload.path).toBe(`${ORDER_ID}/a.jpg`)
        expect(repo.createStaffProofUpload).toHaveBeenCalledWith(ORDER_ID, 'comprobante.jpg')
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () => bareTransfer()),
          createStaffProofUpload: vi.fn(async () => ({ path: `${ORDER_ID}/a.jpg`, token: 't' })),
        },
      },
    )
    await withQueueApp(
      async ({ post, repo }) => {
        expect((await post(`/orders/${ORDER_ID}/door-proof-upload`, upload)).status).toBe(409)
        expect(repo.createStaffProofUpload).not.toHaveBeenCalled()
      },
      { repo: { createStaffProofUpload: vi.fn() } },
    )
  })
})

describe('Aprobar QRs: aprobadas, reenvío y mail', () => {
  const approvedOrder = () => queuedOrder({ status: 'aprobado' })

  it('buscando aparecen las aprobadas, con una pista del mail y sin el mail entero', async () => {
    await withQueueApp(
      async ({ get }) => {
        const body = await (await get(`/door-queue/${PITBULL}?q=camila`)).json()
        expect(body.orders).toHaveLength(1)
        expect(body.orders[0]).toMatchObject({ kind: 'approved', emailHint: 'ca•••@example.com' })
        expect(JSON.stringify(body)).not.toContain('camila@example.com')
      },
      {
        repo: {
          listDoorQueue: vi.fn(async () => [queueRow({ status: 'aprobado' })]),
        },
      },
    )
  })

  it('reenvía el QR de una compra aprobada al mail que tiene', async () => {
    await withQueueApp(
      async ({ post, send }) => {
        const response = await post(`/orders/${ORDER_ID}/door-resend`)
        expect(response.status).toBe(200)
        const body = await response.json()
        expect(body).toEqual({ mail: 'sent', emailHint: 'ca•••@example.com' })
        expect(send).toHaveBeenCalledTimes(1)
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () => approvedOrder()),
          findOrderForConfirmation: vi.fn(async () => confirmation()),
        },
      },
    )
  })

  it('entrega los pases de una compra aprobada para compartir, y queda auditado (12/12)', async () => {
    const pass = {
      orderId: ORDER_ID,
      ticketId: 'tkt-1',
      attendeeName: 'Camila Rearte',
      attendeeDni: '30111222',
      ticketCode: 'TCK-00000412',
      gateCode: 'PHU-SUA',
      qrToken: 'qr-token-1',
    }
    await withQueueApp(
      async ({ post, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-passes`)
        expect(response.status).toBe(200)
        expect(response.headers.get('cache-control')).toContain('no-store')
        const body = await response.json()
        // El DNI completo no sale al teléfono de la puerta (13/12).
        expect(body).toEqual({ passes: [{ ...pass, attendeeDni: '••••1222' }] })
        expect(JSON.stringify(body)).not.toContain('30111222')
        expect(repo.listOrderPasses).toHaveBeenCalledWith(ORDER_ID)
        expect(repo.recordAudit).toHaveBeenCalledWith(
          expect.objectContaining({
            action: 'ticket.door_passes_shared',
            entityType: 'ticket_order',
            entityId: ORDER_ID,
            actorId: expect.stringContaining('puerta-1'),
            metadata: expect.objectContaining({ eventSlug: PITBULL, tickets: 1 }),
          }),
        )
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () => approvedOrder()),
          listOrderPasses: vi.fn(async () => [pass]),
          recordAudit: vi.fn(async () => {}),
        },
      },
    )
  })

  it('sin auditoría no entrega pases: si falla el registro, 500 (12/12)', async () => {
    await withQueueApp(
      async ({ post }) => {
        const response = await post(`/orders/${ORDER_ID}/door-passes`)
        expect(response.status).toBe(500)
        expect(JSON.stringify(await response.json())).not.toContain('qr-token-1')
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () => approvedOrder()),
          listOrderPasses: vi.fn(async () => [{ orderId: ORDER_ID, qrToken: 'qr-token-1' }]),
          recordAudit: vi.fn(async () => {
            throw new Error('audit caída')
          }),
        },
      },
    )
  })

  it('no entrega pases de una compra sin aprobar ni de otro evento (12/12)', async () => {
    await withQueueApp(
      async ({ post, repo }) => {
        expect((await post(`/orders/${ORDER_ID}/door-passes`)).status).toBe(409)
        expect(repo.listOrderPasses).not.toHaveBeenCalled()
      },
      { repo: { listOrderPasses: vi.fn() } },
    )
    await withQueueApp(
      async ({ post, repo }) => {
        expect((await post(`/orders/${ORDER_ID}/door-passes`)).status).toBe(403)
        expect(repo.listOrderPasses).not.toHaveBeenCalled()
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () =>
            queuedOrder({ status: 'aprobado', event_slug: 'otro-2027' }),
          ),
          listOrderPasses: vi.fn(),
        },
      },
    )
  })

  it('no reenvía una compra que todavía no está aprobada: 409', async () => {
    await withQueueApp(
      async ({ post, send, repo }) => {
        expect((await post(`/orders/${ORDER_ID}/door-resend`)).status).toBe(409)
        expect(repo.findOrderForConfirmation).not.toHaveBeenCalled()
        expect(send).not.toHaveBeenCalled()
      },
      { repo: { findOrderForConfirmation: vi.fn() } },
    )
  })

  it('corrige el mail de una compra aprobada y reenvía el QR al nuevo', async () => {
    await withQueueApp(
      async ({ post, repo, send }) => {
        const response = await post(`/orders/${ORDER_ID}/door-email`, {
          email: ' SofiRamirezCardoso@Gmail.com ',
        })
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ emailHint: 'so•••@gmail.com', mail: 'sent' })
        expect(repo.changeBuyerEmail).toHaveBeenCalledWith(
          ORDER_ID,
          'sofiramirezcardoso@gmail.com',
          expect.stringContaining('puerta-1'),
        )
        expect(send).toHaveBeenCalledTimes(1)
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () => approvedOrder()),
          changeBuyerEmail: vi.fn(async (_id, email) => ({
            order: { id: ORDER_ID, status: 'aprobado', buyer_email: email },
          })),
          findOrderForConfirmation: vi.fn(async () => confirmation('sofiramirezcardoso@gmail.com')),
        },
      },
    )
  })

  it('mail inválido: 400 sin tocar la compra', async () => {
    await withQueueApp(
      async ({ post, repo }) => {
        expect((await post(`/orders/${ORDER_ID}/door-email`, { email: 'no-es-mail' })).status).toBe(
          400,
        )
        expect(repo.changeBuyerEmail).not.toHaveBeenCalled()
      },
      { repo: { changeBuyerEmail: vi.fn() } },
    )
  })

  it('seguridad de otro evento no reenvía ni cambia mails: 403', async () => {
    await withQueueApp(
      async ({ post, repo, send }) => {
        expect((await post(`/orders/${ORDER_ID}/door-resend`)).status).toBe(403)
        expect((await post(`/orders/${ORDER_ID}/door-email`, { email: 'a@b.co' })).status).toBe(403)
        expect(repo.changeBuyerEmail).not.toHaveBeenCalled()
        expect(send).not.toHaveBeenCalled()
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () =>
            queuedOrder({ status: 'aprobado', event_slug: 'otro-2027' }),
          ),
          changeBuyerEmail: vi.fn(),
        },
      },
    )
  })

  it('una compra cancelada no cambia de mail desde la puerta: 409', async () => {
    await withQueueApp(
      async ({ post, repo }) => {
        expect((await post(`/orders/${ORDER_ID}/door-email`, { email: 'a@b.co' })).status).toBe(409)
        expect(repo.changeBuyerEmail).not.toHaveBeenCalled()
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () => queuedOrder({ status: 'cancelado' })),
          changeBuyerEmail: vi.fn(),
        },
      },
    )
  })
})

describe('GET /door-person/:eventSlug (venta en puerta: ¿ya figura este DNI?)', () => {
  const pendingCash = {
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
      cancelled_at: null,
      buyer_email: 'lucia.paz@gmail.com',
    },
  }

  it('con una compra anterior devuelve el nombre, qué pasa y el mail enmascarado', async () => {
    const findDoorDniCredentials = vi.fn(async () => ({ tickets: [pendingCash], athlete: null }))
    await withQueueApp(
      async ({ get }) => {
        const response = await get(`/door-person/${PITBULL}?dni=40.999.888`)
        expect(response.status).toBe(200)
        expect(response.headers.get('cache-control')).toContain('no-store')
        const body = await response.json()
        expect(body.person).toEqual({
          status: 'cash_pending',
          name: 'Lucía Paz',
          emailHint: 'lu•••@gmail.com',
        })
        expect(findDoorDniCredentials).toHaveBeenCalledWith(EVENT_ID, '40.999.888')
        // El puesto es compartido: ni el mail ni el DNI completos.
        expect(JSON.stringify(body)).not.toContain('lucia.paz@gmail.com')
        expect(JSON.stringify(body)).not.toContain('40999888')
      },
      { repo: { findDoorDniCredentials } },
    )
  })

  it('un competidor del torneo vuelve como atleta, sin mail', async () => {
    const findDoorDniCredentials = vi.fn(async () => ({
      tickets: [],
      athlete: { full_name: 'Valeria Núñez' },
    }))
    await withQueueApp(
      async ({ get }) => {
        const body = await (await get(`/door-person/${PITBULL}?dni=30111222`)).json()
        expect(body.person).toEqual({ status: 'athlete', name: 'Valeria Núñez', emailHint: null })
      },
      { repo: { findDoorDniCredentials } },
    )
  })

  it('un DNI que nadie usó o a medio tipear no trae a nadie (y el incompleto ni se busca)', async () => {
    const findDoorDniCredentials = vi.fn(async () => ({ tickets: [], athlete: null }))
    await withQueueApp(
      async ({ get }) => {
        expect((await (await get(`/door-person/${PITBULL}?dni=30111222`)).json()).person).toBeNull()
        expect((await (await get(`/door-person/${PITBULL}?dni=3011`)).json()).person).toBeNull()
        expect((await (await get(`/door-person/${PITBULL}?dni=Rearte`)).json()).person).toBeNull()
        expect(findDoorDniCredentials).toHaveBeenCalledTimes(1)
      },
      { repo: { findDoorDniCredentials } },
    )
  })

  it('un puesto de otro evento no puede consultar', async () => {
    const findDoorDniCredentials = vi.fn(async () => ({ tickets: [pendingCash], athlete: null }))
    await withQueueApp(
      async ({ get }) => {
        const response = await get(`/door-person/otro-evento?dni=40999888`)
        expect(response.status).toBe(403)
        expect(findDoorDniCredentials).not.toHaveBeenCalled()
      },
      { repo: { findDoorDniCredentials } },
    )
  })
})

// 12/12, pedido del usuario: todo el staff de Seguridad da de alta y de baja.
describe('Aprobar QRs: dar de baja y deshacer', () => {
  const rejectedOrder = { id: ORDER_ID, event_id: EVENT_ID, status: 'rechazado', buyer_email: 'camila@example.com', buyer_name: 'Camila Rearte', amount: 20000, updated_at: '2026-12-12T18:00:00.000Z' }

  it('rechaza una pendiente con motivo y le avisa al comprador', async () => {
    const reject = vi.fn(async () => ({ order: rejectedOrder }))
    await withQueueApp(
      async ({ post, send }) => {
        const response = await post(`/orders/${ORDER_ID}/door-reject`, { reason: 'Transferencia de otro monto' })
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ orderId: ORDER_ID, status: 'rechazado' })
        expect(reject).toHaveBeenCalledWith(ORDER_ID, 'Transferencia de otro monto', expect.stringContaining('puerta-1'))
        await vi.waitFor(() => expect(send).toHaveBeenCalled())
      },
      { repo: { reject } },
    )
  })

  it('sin comprobante (efectivo) cancela la compra abierta en vez de rechazarla', async () => {
    const reject = vi.fn()
    const cancel = vi.fn()
    const cancelOpen = vi.fn(async () => ({ order: { ...rejectedOrder, status: 'cancelado' }, reasonSaved: true }))
    await withQueueApp(
      async ({ post }) => {
        const response = await post(`/orders/${ORDER_ID}/door-reject`, { reason: 'No vino a pagar' })
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ orderId: ORDER_ID, status: 'cancelado' })
        expect(reject).not.toHaveBeenCalled()
        // Nunca la cancelación que también anula aprobadas.
        expect(cancel).not.toHaveBeenCalled()
        expect(cancelOpen).toHaveBeenCalledWith(ORDER_ID, 'No vino a pagar', expect.any(String))
      },
      {
        repo: {
          reject,
          cancel,
          cancelOpen,
          findOrderForDoorApproval: vi.fn(async () =>
            queuedOrder({ manual_payment_channel: 'cash_pitbull', payment_proof_path: null }),
          ),
        },
      },
    )
  })

  // Auditoría 13/12: otro guardia la aprueba entre la lectura (pendiente) y
  // la cancelación. La cancelación se niega con la fila trabada: 409, sin mail.
  it('si otro guardia la aprobó en el medio, el rechazo no la anula: 409 y sin mail', async () => {
    const cancel = vi.fn()
    const cancelOpen = vi.fn(async () => {
      throw new HttpError(409, 'Esta compra ya no está pendiente.')
    })
    await withQueueApp(
      async ({ post, send }) => {
        const response = await post(`/orders/${ORDER_ID}/door-reject`, { reason: 'No vino a pagar' })
        expect(response.status).toBe(409)
        expect(cancel).not.toHaveBeenCalled()
        expect(cancelOpen).toHaveBeenCalledTimes(1)
        expect(send).not.toHaveBeenCalled()
      },
      {
        repo: {
          cancel,
          cancelOpen,
          findOrderForDoorApproval: vi.fn(async () =>
            queuedOrder({ manual_payment_channel: 'cash_pitbull', payment_proof_path: null }),
          ),
        },
      },
    )
  })

  it('sin motivo no rechaza: 400', async () => {
    const reject = vi.fn()
    await withQueueApp(
      async ({ post }) => {
        expect((await post(`/orders/${ORDER_ID}/door-reject`, { reason: '' })).status).toBe(400)
        expect(reject).not.toHaveBeenCalled()
      },
      { repo: { reject } },
    )
  })

  it('una ya aprobada no se rechaza: se da de baja', async () => {
    const reject = vi.fn()
    await withQueueApp(
      async ({ post }) => {
        expect((await post(`/orders/${ORDER_ID}/door-reject`, { reason: 'Error de carga' })).status).toBe(409)
        expect(reject).not.toHaveBeenCalled()
      },
      { repo: { reject, findOrderForDoorApproval: vi.fn(async () => queuedOrder({ status: 'aprobado' })) } },
    )
  })

  it('da de baja una aprobada: la RPC revoca los QR y la respuesta no trae datos de la compra', async () => {
    const cancel = vi.fn(async () => ({ order: { ...rejectedOrder, status: 'cancelado' }, tickets: [{ id: 't1' }] }))
    await withQueueApp(
      async ({ post }) => {
        const response = await post(`/orders/${ORDER_ID}/door-cancel`, { reason: 'Vendida dos veces' })
        expect(response.status).toBe(200)
        const body = await response.json()
        expect(body).toEqual({ orderId: ORDER_ID, status: 'cancelado' })
        expect(cancel).toHaveBeenCalledWith(ORDER_ID, 'Vendida dos veces', expect.any(String))
      },
      { repo: { cancel, findOrderForDoorApproval: vi.fn(async () => queuedOrder({ status: 'aprobado' })) } },
    )
  })

  it('Mercado Pago no se da de baja desde la puerta: 409', async () => {
    const cancel = vi.fn()
    await withQueueApp(
      async ({ post }) => {
        expect((await post(`/orders/${ORDER_ID}/door-cancel`, { reason: 'Pidió la devolución' })).status).toBe(409)
        expect(cancel).not.toHaveBeenCalled()
      },
      {
        repo: {
          cancel,
          findOrderForDoorApproval: vi.fn(async () => queuedOrder({ status: 'aprobado', provider: 'mercado_pago', manual_payment_channel: null })),
        },
      },
    )
  })

  it('deshacer: la vuelve a activar y reenvía el QR', async () => {
    const reinstate = vi.fn(async () => approvedResult())
    await withQueueApp(
      async ({ post }) => {
        const response = await post(`/orders/${ORDER_ID}/door-reinstate`)
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ orderId: ORDER_ID, status: 'aprobado' })
        expect(reinstate).toHaveBeenCalledWith(ORDER_ID, expect.any(String))
      },
      {
        repo: {
          reinstate,
          findOrderForDoorApproval: vi.fn(async () =>
            queuedOrder({ status: 'cancelado', cancelled_from_status: 'aprobado' }),
          ),
        },
      },
    )
  })

  it('un rechazo no se deshace desde la puerta: lo acreditaría sin cobro', async () => {
    const reinstate = vi.fn()
    await withQueueApp(
      async ({ post }) => {
        expect((await post(`/orders/${ORDER_ID}/door-reinstate`)).status).toBe(409)
        expect(reinstate).not.toHaveBeenCalled()
      },
      {
        repo: {
          reinstate,
          findOrderForDoorApproval: vi.fn(async () =>
            queuedOrder({ status: 'cancelado', cancelled_from_status: 'pendiente' }),
          ),
        },
      },
    )
  })

  it('deshacer una que sigue activa: 409', async () => {
    const reinstate = vi.fn()
    await withQueueApp(
      async ({ post }) => {
        expect((await post(`/orders/${ORDER_ID}/door-reinstate`)).status).toBe(409)
        expect(reinstate).not.toHaveBeenCalled()
      },
      { repo: { reinstate, findOrderForDoorApproval: vi.fn(async () => queuedOrder({ status: 'aprobado' })) } },
    )
  })

  it('seguridad de otro evento no da de baja ni deshace: 403', async () => {
    const cancel = vi.fn()
    const reinstate = vi.fn()
    const reject = vi.fn()
    await withQueueApp(
      async ({ post }) => {
        expect((await post(`/orders/${ORDER_ID}/door-reject`, { reason: 'No corresponde' })).status).toBe(403)
        expect((await post(`/orders/${ORDER_ID}/door-cancel`, { reason: 'No corresponde' })).status).toBe(403)
        expect((await post(`/orders/${ORDER_ID}/door-reinstate`)).status).toBe(403)
        expect(reject).not.toHaveBeenCalled()
        expect(cancel).not.toHaveBeenCalled()
        expect(reinstate).not.toHaveBeenCalled()
      },
      {
        repo: {
          reject,
          cancel,
          reinstate,
          findOrderForDoorApproval: vi.fn(async () => queuedOrder({ event_slug: 'otro-2027', status: 'aprobado' })),
        },
      },
    )
  })

  it('con la validación de entradas apagada: no da de baja', async () => {
    const cancel = vi.fn()
    await withQueueApp(
      async ({ post }) => {
        expect((await post(`/orders/${ORDER_ID}/door-cancel`, { reason: 'Vendida dos veces' })).status).not.toBe(200)
        expect(cancel).not.toHaveBeenCalled()
      },
      {
        repo: { cancel, findOrderForDoorApproval: vi.fn(async () => queuedOrder({ status: 'aprobado' })) },
        settings: { ticketValidationEnabled: false },
      },
    )
  })
})

describe('GET /door-queue/:eventSlug?view=all («Todas las entradas»)', () => {
  function soldRow(overrides = {}) {
    return queueRow({
      status: 'aprobado',
      provider: 'manual',
      manual_payment_channel: 'bank_transfer',
      approved_at: '2026-12-12T12:05:00.000Z',
      mailIssue: { status: 'bounced', at: '2026-12-12T12:06:00.000Z' },
      tickets: [
        {
          ticket_code: 'TCK-00001441',
          attendee_name: 'Camila Rearte',
          attendee_dni: '30111222',
          is_primary_credential: true,
          gate_code: 'K4M-7QP',
          access_activated_at: '2026-12-12T14:00:00.000Z',
          status: 'pagada',
          ticket_types: { name: 'PG' },
        },
      ],
      ...overrides,
    })
  }

  function coordinatorSession() {
    return {
      user: {
        id: 'coord-1',
        email: 'coord@plu.test',
        role: 'coordinador_seguridad',
        permissions: ['admin.checkin.execute', 'admin.tickets.enable'],
        eventId: EVENT_ID,
        eventSlug: PITBULL,
      },
    }
  }

  it('el puesto ve todo lo vendido con resumen, sin mail, DNI ni código de puerta', async () => {
    await withQueueApp(
      async ({ get, repo }) => {
        const response = await get(`/door-queue/${PITBULL}?view=all`)
        expect(response.status).toBe(200)
        const body = await response.json()
        expect(repo.listDoorOrders).toHaveBeenCalledWith(EVENT_ID)
        expect(repo.listDoorQueue).not.toHaveBeenCalled()
        expect(body.summary).toMatchObject({ approved: 1, entered: 1, mailIssues: 1 })
        expect(body.orders[0]).toMatchObject({ kind: 'approved', emailHint: 'ca•••@example.com' })
        expect(body.orders[0].attendees[0].entered).toBe(true)
        const raw = JSON.stringify(body)
        expect(raw).not.toContain('camila@example.com')
        expect(raw).not.toContain('30111222')
        expect(raw).not.toContain('K4M-7QP')
      },
      { repo: { listDoorOrders: vi.fn(async () => [soldRow()]) } },
    )
  })

  it('el Administrador de Seguridad ve el mail y el código para dictarlo', async () => {
    await withQueueApp(
      async ({ get }) => {
        const body = await (await get(`/door-queue/${PITBULL}?view=all`)).json()
        expect(body.orders[0].emailHint).toBe('camila@example.com')
        expect(body.orders[0].attendees[0].gateCode).toBe('K4M-7QP')
        expect(JSON.stringify(body)).not.toContain('30111222')
      },
      { session: coordinatorSession(), repo: { listDoorOrders: vi.fn(async () => [soldRow()]) } },
    )
  })

  it('seguridad de otro evento: 403 sin leer las entradas', async () => {
    const listDoorOrders = vi.fn(async () => [soldRow()])
    await withQueueApp(
      async ({ get }) => {
        const response = await get('/door-queue/otro-torneo-2027?view=all')
        expect(response.status).toBe(403)
        expect(listDoorOrders).not.toHaveBeenCalled()
      },
      { repo: { listDoorOrders } },
    )
  })
})

/**
 * Compras duplicadas (13/12): en el Pitbull 11 de 42 pendientes eran compras en
 * efectivo abandonadas de gente que después pagó por transferencia.
 */
describe('Aprobar QRs: compras que ya tienen entrada pagada', () => {
  const OTHER_ORDER = '44444444-4444-4444-8444-444444444444'

  function pendingAttendees(overrides = {}) {
    return {
      id: ORDER_ID,
      event_id: EVENT_ID,
      status: 'pendiente',
      provider: 'manual',
      buyer_email: 'comprador.prueba@example.com',
      buyer_athlete_id: null,
      reference: 'TORD-PEND01',
      tickets: [{ attendee_dni: '30111222', ticket_type_id: 'tt-general', status: 'pendiente_pago' }],
      ...overrides,
    }
  }

  function paidTicket(overrides = {}) {
    return {
      attendee_dni: '30.111.222',
      ticket_type_id: 'tt-general',
      order_id: OTHER_ORDER,
      ticket_orders: { reference: 'TORD-PAGA99', status: 'aprobado' },
      ...overrides,
    }
  }

  it('si la persona ya tiene su entrada pagada en otra compra: 409 con código y sin aprobar', async () => {
    await withQueueApp(
      async ({ post, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-enable`)
        expect(response.status).toBe(409)
        const body = await response.json()
        expect(body.code).toBe('attendees_already_covered')
        expect(body.error).toContain('…PAGA99')
        expect(repo.approve).not.toHaveBeenCalled()
      },
      {
        repo: {
          findOrderAttendees: vi.fn(async () => pendingAttendees()),
          findPaidTicketsByDni: vi.fn(async () => [paidTicket()]),
        },
      },
    )
  })

  it('con un pase de OTRO tipo pagado (otro día) no es un duplicado: aprueba', async () => {
    await withQueueApp(
      async ({ post, repo }) => {
        expect((await post(`/orders/${ORDER_ID}/door-enable`)).status).toBe(200)
        expect(repo.approve).toHaveBeenCalledTimes(1)
      },
      {
        repo: {
          findOrderAttendees: vi.fn(async () => pendingAttendees()),
          findPaidTicketsByDni: vi.fn(async () => [paidTicket({ ticket_type_id: 'tt-dia2' })]),
          listPendingManualOrders: vi.fn(async () => []),
        },
      },
    )
  })

  it('si sólo algunas personas están cubiertas, aprueba igual', async () => {
    await withQueueApp(
      async ({ post, repo }) => {
        expect((await post(`/orders/${ORDER_ID}/door-enable`)).status).toBe(200)
        expect(repo.approve).toHaveBeenCalledTimes(1)
      },
      {
        repo: {
          findOrderAttendees: vi.fn(async () =>
            pendingAttendees({
              tickets: [
                { attendee_dni: '30111222', ticket_type_id: 'tt-general', status: 'pendiente_pago' },
                { attendee_dni: '41222333', ticket_type_id: 'tt-general', status: 'pendiente_pago' },
              ],
            }),
          ),
          findPaidTicketsByDni: vi.fn(async () => [paidTicket()]),
          listPendingManualOrders: vi.fn(async () => []),
        },
      },
    )
  })

  it('al aprobar cancela, sin mail, las gemelas pendientes del mismo comprador ya cubiertas', async () => {
    const twinCovered = pendingAttendees({
      id: 'gemela-cubierta',
      buyer_email: ' Comprador.Prueba@Example.com ',
      reference: 'TORD-EFEC01',
    })
    const twinOtherPerson = pendingAttendees({
      id: 'gemela-otra-persona',
      reference: 'TORD-EFEC02',
      tickets: [{ attendee_dni: '42555666', ticket_type_id: 'tt-general', status: 'pendiente_pago' }],
    })
    const otherBuyer = pendingAttendees({
      id: 'otro-comprador',
      buyer_email: 'alguien.mas@example.com',
      reference: 'TORD-AJEN01',
    })
    // Antes de aprobar nadie tiene entrada; después, la aprobada cubre a 30111222.
    const findPaidTicketsByDni = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValue([paidTicket({ order_id: ORDER_ID, ticket_orders: { reference: 'TORD-PEND01' } })])
    const cancel = vi.fn(async () => ({}))
    await withQueueApp(
      async ({ post, repo, send }) => {
        expect((await post(`/orders/${ORDER_ID}/door-enable`)).status).toBe(200)
        await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1))
        expect(cancel).toHaveBeenCalledWith(
          'gemela-cubierta',
          expect.stringContaining('ya tienen su entrada pagada'),
          expect.anything(),
        )
        expect(repo.listPendingManualOrders).toHaveBeenCalledWith(EVENT_ID)
        // Sólo el QR de la aprobada: la cancelación no le manda nada al comprador.
        await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
      },
      {
        repo: {
          findOrderAttendees: vi.fn(async () => pendingAttendees()),
          findPaidTicketsByDni,
          listPendingManualOrders: vi.fn(async () => [
            pendingAttendees(),
            twinCovered,
            twinOtherPerson,
            otherBuyer,
          ]),
          cancel,
        },
      },
    )
  })

  it('si cancelar la gemela falla, la aprobación igual responde bien', async () => {
    const findPaidTicketsByDni = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValue([paidTicket({ order_id: ORDER_ID })])
    const cancel = vi.fn(async () => {
      throw new Error('rpc caída')
    })
    await withQueueApp(
      async ({ post }) => {
        const response = await post(`/orders/${ORDER_ID}/door-enable`)
        expect(response.status).toBe(200)
        expect((await response.json()).approved).toBe(true)
        await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1))
      },
      {
        repo: {
          findOrderAttendees: vi.fn(async () => pendingAttendees()),
          findPaidTicketsByDni,
          listPendingManualOrders: vi.fn(async () => [pendingAttendees({ id: 'gemela' })]),
          cancel,
        },
      },
    )
  })

  it('la fila marca «Ya tiene entrada» con el final de la compra que la cubre', async () => {
    await withQueueApp(
      async ({ get }) => {
        const body = await (await get(`/door-queue/${PITBULL}`)).json()
        expect(body.orders[0]).toMatchObject({ alreadyCovered: true, coveredBy: '…PAGA99' })
        expect(JSON.stringify(body)).not.toContain('30111222')
      },
      {
        repo: {
          listDoorQueue: vi.fn(async () => [
            queueRow({
              status: 'pendiente',
              provider: 'manual',
              manual_payment_channel: 'bank_transfer',
              payment_proof_path: `${ORDER_ID}/comprobante.jpg`,
              tickets: [
                {
                  attendee_name: 'Persona Prueba',
                  attendee_dni: '30111222',
                  ticket_type_id: 'tt-general',
                  ticket_types: { name: 'General' },
                },
              ],
            }),
          ]),
          findPaidTicketsByDni: vi.fn(async () => [paidTicket()]),
        },
      },
    )
  })

  it('si la lectura de entradas pagadas falla, la fila sale igual sin marca', async () => {
    await withQueueApp(
      async ({ get }) => {
        const response = await get(`/door-queue/${PITBULL}`)
        expect(response.status).toBe(200)
        const body = await response.json()
        expect(body.orders).toHaveLength(1)
        expect(body.orders[0].alreadyCovered).toBeUndefined()
      },
      {
        repo: {
          listDoorQueue: vi.fn(async () => [
            queueRow({ status: 'pendiente', provider: 'manual', manual_payment_channel: 'bank_transfer' }),
          ]),
          findPaidTicketsByDni: vi.fn(async () => {
            throw new Error('base ocupada')
          }),
        },
      },
    )
  })
})
