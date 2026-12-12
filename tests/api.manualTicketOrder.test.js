import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import {
  authHeaders,
  buildStaffUser,
  createPrismaDouble,
  loginStaff,
} from './integration/helpers/staffSession.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * Venta de mostrador: un operador carga una venta que se cerró por fuera del
 * checkout público (efectivo en la puerta, transferencia recibida por
 * privado). A diferencia de POST /orders, efectivo se auto-aprueba en el
 * mismo request; transferencia queda `pendiente` y sigue el circuito de
 * validación existente.
 */

const ORDER_ID = '22222222-2222-4222-8222-222222222222'
const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const TICKET_TYPE_ID = '33333333-3333-4333-8333-333333333333'

function attendee(overrides = {}) {
  return { fullName: 'Camila Rearte', dni: '30111222', ticketTypeId: TICKET_TYPE_ID, ...overrides }
}

function manualOrderBody(overrides = {}) {
  return {
    eventSlug: 'pitbull-classic-2026',
    attendees: [attendee()],
    buyer: { name: 'Juan Operador', email: 'compra@example.com' },
    manualPaymentChannel: 'cash_pitbull',
    ...overrides,
  }
}

function pendingOrder(overrides = {}) {
  return {
    id: ORDER_ID,
    event_id: EVENT_ID,
    status: 'pendiente',
    provider: 'manual',
    manual_payment_channel: 'bank_transfer',
    buyer_name: 'Juan Operador',
    buyer_email: 'compra@example.com',
    reference: 'TORD-manual1',
    updated_at: '2026-03-10T12:00:00.000Z',
    ...overrides,
  }
}

function approvedOrder(overrides = {}) {
  return pendingOrder({
    status: 'aprobado',
    manual_payment_channel: 'cash_pitbull',
    ...overrides,
  })
}

function ticketRows() {
  return [{ id: 't1', is_primary_credential: true }]
}

async function withApp(
  run,
  {
    createOrder,
    approve,
    role = 'admin_maximal',
    eventAccess = null,
    send: sendOverride,
    settings = {},
    repo = {},
    staffOverrides = {},
  } = {},
) {
  const staff = {
    ...(await buildStaffUser({
      role,
      email: 'mostrador@plu.test',
      eventAccess,
    })),
    ...staffOverrides,
  }
  const send = sendOverride ?? vi.fn().mockResolvedValue({ messageId: 'brevo-1' })

  const app = createApp({
    prisma: createPrismaDouble([staff]),
    supabaseAdmin: null,
    ticketRepository: { createOrder, approve, ...repo },
    athleteRepository: { findEventSummary: async () => null },
    platformSettingsRepository: { get: async () => settings },
    brevo: { send, configured: true },
    env: { ...process.env, NODE_ENV: 'test', VITE_APP_URL: 'https://plu.test' },
  })

  const server = listen(app)
  try {
    const { cookie } = await loginStaff(server.url, { email: 'mostrador@plu.test' })
    const post = (body) =>
      fetch(`${server.url}/api/tickets/orders/manual`, {
        method: 'POST',
        headers: authHeaders(cookie),
        body: JSON.stringify(body),
      })
    await run({ post, send })
  } finally {
    await server.close()
  }
}

const VERCEL_REQUEST_CONTEXT = Symbol.for('@vercel/request-context')

describe('POST /api/tickets/orders/manual', () => {
  it('Organizador de un evento: vende en su evento (antes 403 con el guard global)', async () => {
    const createOrder = vi
      .fn()
      .mockResolvedValue({ order: pendingOrder(), tickets: ticketRows(), duplicate: false })
    const approve = vi
      .fn()
      .mockResolvedValue({ order: approvedOrder(), tickets: ticketRows(), duplicate: false })

    await withApp(
      async ({ post }) => {
        const response = await post(manualOrderBody())
        expect(response.status).toBe(201)
        expect((await response.json()).approved).toBe(true)
        expect(createOrder).toHaveBeenCalledTimes(1)
      },
      { createOrder, approve, eventAccess: [{ eventId: EVENT_ID, eventSlug: 'pitbull-classic-2026' }] },
    )
  })

  it('Organizador de un evento: no vende en otro evento (403, sin crear la orden)', async () => {
    const createOrder = vi.fn()
    const approve = vi.fn()

    await withApp(
      async ({ post }) => {
        const response = await post(manualOrderBody({ eventSlug: 'otro-torneo-2027' }))
        expect(response.status).toBe(403)
        expect((await response.json()).code).toBe('event_not_assigned')
        expect(createOrder).not.toHaveBeenCalled()
        expect(approve).not.toHaveBeenCalled()
      },
      { createOrder, approve, eventAccess: [{ eventId: EVENT_ID, eventSlug: 'pitbull-classic-2026' }] },
    )
  })

  it('efectivo en Vercel: responde con el QR sin esperar al mail, que sigue con waitUntil', async () => {
    const createOrder = vi
      .fn()
      .mockResolvedValue({ order: pendingOrder(), tickets: ticketRows(), duplicate: false })
    const approve = vi
      .fn()
      .mockResolvedValue({ order: approvedOrder(), tickets: ticketRows(), duplicate: false })
    // Brevo colgado: si la venta lo esperara, la respuesta no llegaría nunca.
    let releaseMail
    const send = vi.fn(
      () =>
        new Promise((resolve) => {
          releaseMail = () => resolve({ messageId: 'brevo-1' })
        }),
    )
    const pending = []
    globalThis[VERCEL_REQUEST_CONTEXT] = { get: () => ({ waitUntil: (promise) => pending.push(promise) }) }
    try {
      await withApp(
        async ({ post }) => {
          const response = await post(manualOrderBody({ manualPaymentChannel: 'cash_pitbull' }))
          expect(response.status).toBe(201)
          expect((await response.json()).approved).toBe(true)
          // El mail quedó en manos de waitUntil, todavía sin salir.
          expect(pending).toHaveLength(1)
          await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
          releaseMail()
          await Promise.all(pending)
        },
        { createOrder, approve, send },
      )
    } finally {
      delete globalThis[VERCEL_REQUEST_CONTEXT]
    }
  })

  it('efectivo con la validación pausada: 409 sin crear una orden que quede colgada', async () => {
    const createOrder = vi.fn()
    const approve = vi.fn()

    await withApp(
      async ({ post }) => {
        const response = await post(manualOrderBody({ manualPaymentChannel: 'cash_pitbull' }))
        expect(response.status).toBe(409)
        expect((await response.json()).code).toBe('TICKET_VALIDATION_DISABLED')
        expect(createOrder).not.toHaveBeenCalled()
        expect(approve).not.toHaveBeenCalled()
      },
      { createOrder, approve, settings: { ticketValidationEnabled: false } },
    )
  })

  it('efectivo: crea la orden, la aprueba en el mismo request y avisa por mail', async () => {
    const createOrder = vi
      .fn()
      .mockResolvedValue({ order: pendingOrder(), tickets: ticketRows(), duplicate: false })
    const approve = vi
      .fn()
      .mockResolvedValue({ order: approvedOrder(), tickets: ticketRows(), duplicate: false })

    await withApp(
      async ({ post, send }) => {
        const response = await post(manualOrderBody({ manualPaymentChannel: 'cash_pitbull' }))
        expect(response.status).toBe(201)
        const body = await response.json()
        expect(body.approved).toBe(true)
        expect(body.order.status).toBe('aprobado')
        expect(createOrder).toHaveBeenCalledTimes(1)
        const [payload] = createOrder.mock.calls[0]
        expect(payload.provider).toBe('manual')
        expect(payload.staffActor).toMatch(/mostrador@plu\.test$/)
        expect(approve).toHaveBeenCalledWith(ORDER_ID, expect.stringMatching(/mostrador@plu\.test$/))
        expect(send).toHaveBeenCalledTimes(1)
      },
      { createOrder, approve },
    )
  })

  it('transferencia: crea la orden y la deja pendiente, sin aprobar ni mandar mail', async () => {
    const createOrder = vi
      .fn()
      .mockResolvedValue({ order: pendingOrder(), tickets: ticketRows(), duplicate: false })
    const approve = vi.fn()

    await withApp(
      async ({ post, send }) => {
        const response = await post(manualOrderBody({ manualPaymentChannel: 'bank_transfer' }))
        expect(response.status).toBe(201)
        const body = await response.json()
        expect(body.approved).toBe(false)
        expect(body.order.status).toBe('pendiente')
        expect(approve).not.toHaveBeenCalled()
        expect(send).not.toHaveBeenCalled()
      },
      { createOrder, approve },
    )
  })

  it('sin ningún permiso de puerta responde 403 y no crea la orden', async () => {
    const createOrder = vi.fn()
    const approve = vi.fn()

    await withApp(
      async ({ post }) => {
        const response = await post(manualOrderBody())
        expect(response.status).toBe(403)
        expect(createOrder).not.toHaveBeenCalled()
      },
      { createOrder, approve, role: 'viewer_plu_usa' },
    )
  })

  it('un tercer asistente con el mismo DNI responde 400 antes de tocar el repositorio', async () => {
    const createOrder = vi.fn()
    const approve = vi.fn()

    await withApp(
      async ({ post }) => {
        const response = await post(
          manualOrderBody({
            // Dos con el mismo DNI valen (una entrada de 1 día por día); la tercera sobra.
            attendees: [attendee(), attendee(), attendee({ fullName: 'Otro Nombre' })],
          }),
        )
        expect(response.status).toBe(400)
        expect(createOrder).not.toHaveBeenCalled()
      },
      { createOrder, approve },
    )
  })

  it('más de 10 asistentes responde 400 (el mismo tope que el checkout y la RPC)', async () => {
    const createOrder = vi.fn()
    const approve = vi.fn()

    await withApp(
      async ({ post }) => {
        const response = await post(
          manualOrderBody({
            attendees: Array.from({ length: 11 }, (_, index) =>
              attendee({ dni: String(30111222 + index) }),
            ),
          }),
        )
        expect(response.status).toBe(400)
        expect(createOrder).not.toHaveBeenCalled()
      },
      { createOrder, approve },
    )
  })

  it('10 asistentes llegan a la RPC', async () => {
    const createOrder = vi
      .fn()
      .mockResolvedValue({ order: pendingOrder(), tickets: ticketRows(), duplicate: false })
    const approve = vi.fn()

    await withApp(
      async ({ post }) => {
        const response = await post(
          manualOrderBody({
            manualPaymentChannel: 'bank_transfer',
            attendees: Array.from({ length: 10 }, (_, index) =>
              attendee({ dni: String(30111222 + index) }),
            ),
          }),
        )
        expect(response.status).toBe(201)
        expect(createOrder.mock.calls[0][0].attendees).toHaveLength(10)
      },
      { createOrder, approve },
    )
  })
})

describe('POST /api/tickets/orders/manual — venta en puerta', () => {
  const PITBULL = 'pitbull-classic-2026'
  const okCreate = () =>
    vi.fn().mockResolvedValue({ order: pendingOrder(), tickets: ticketRows(), duplicate: false })
  const okApprove = () =>
    vi.fn().mockResolvedValue({ order: approvedOrder(), tickets: ticketRows(), duplicate: false })
  const proof = { fileName: 'comprobante.jpg', contentType: 'image/jpeg', size: 120_000 }

  it('coordinador_seguridad vende en su evento', async () => {
    const createOrder = okCreate()
    const approve = okApprove()
    await withApp(
      async ({ post }) => {
        const response = await post(manualOrderBody({ manualPaymentChannel: 'cash_pitbull' }))
        expect(response.status).toBe(201)
      },
      {
        createOrder,
        approve,
        eventAccess: [{ eventId: EVENT_ID, eventSlug: PITBULL }],
        staffOverrides: {
          accessRole: { key: 'coordinador_seguridad', name: 'Administrador de Seguridad', active: true },
        },
      },
    )
  })

  it('cuenta global con payments.approve y sin checkin.execute sigue vendiendo', async () => {
    const createOrder = okCreate()
    const approve = okApprove()
    await withApp(
      async ({ post }) => {
        const response = await post(manualOrderBody({ manualPaymentChannel: 'cash_pitbull' }))
        expect(response.status).toBe(201)
      },
      {
        createOrder,
        approve,
        role: 'operador_plu_arg',
        staffOverrides: {
          accessRole: {
            key: 'finanzas_custom',
            name: 'Finanzas',
            active: true,
            permissions: [{ permissionKey: 'admin.payments.approve' }],
          },
        },
      },
    )
  })

  it('transferencia con proof devuelve proofUpload con carpeta = id de la orden', async () => {
    const createOrder = okCreate()
    const approve = vi.fn()
    const createStaffProofUpload = vi.fn(async (orderId, fileName) => ({
      path: `${orderId}/1700000000000-${fileName}`,
      token: 'signed-token',
    }))
    await withApp(
      async ({ post, send }) => {
        const response = await post(manualOrderBody({ manualPaymentChannel: 'bank_transfer', proof }))
        expect(response.status).toBe(201)
        const body = await response.json()
        expect(body.approved).toBe(false)
        expect(body.proofUpload.path.startsWith(`${ORDER_ID}/`)).toBe(true)
        expect(body.proofUpload.token).toBe('signed-token')
        expect(createStaffProofUpload).toHaveBeenCalledWith(ORDER_ID, 'comprobante.jpg')
        expect(approve).not.toHaveBeenCalled()
        expect(send).not.toHaveBeenCalled()
      },
      { createOrder, approve, repo: { createStaffProofUpload } },
    )
  })

  it('proof con efectivo responde 400', async () => {
    const createOrder = vi.fn()
    const approve = vi.fn()
    await withApp(
      async ({ post }) => {
        const response = await post(manualOrderBody({ manualPaymentChannel: 'cash_pitbull', proof }))
        expect(response.status).toBe(400)
        expect(createOrder).not.toHaveBeenCalled()
      },
      { createOrder, approve },
    )
  })

  it('efectivo en replay (approve devuelve duplicate): 201 sin segundo mail', async () => {
    const createOrder = vi
      .fn()
      .mockResolvedValue({ order: approvedOrder(), tickets: ticketRows(), duplicate: true })
    const approve = vi
      .fn()
      .mockResolvedValue({ order: approvedOrder(), tickets: ticketRows(), duplicate: true })
    await withApp(
      async ({ post, send }) => {
        const response = await post(manualOrderBody({ manualPaymentChannel: 'cash_pitbull' }))
        expect(response.status).toBe(201)
        expect((await response.json()).approved).toBe(true)
        expect(send).not.toHaveBeenCalled()
      },
      { createOrder, approve },
    )
  })

  it('transferencia cerrada para el evento: 409 con el mensaje del servidor', async () => {
    const createOrder = vi.fn()
    const approve = vi.fn()
    await withApp(
      async ({ post }) => {
        const response = await post(manualOrderBody({ manualPaymentChannel: 'bank_transfer', proof }))
        expect(response.status).toBe(409)
        const body = await response.json()
        expect(typeof body.error === 'string' || typeof body.message === 'string').toBe(true)
        expect(createOrder).not.toHaveBeenCalled()
      },
      {
        createOrder,
        approve,
        settings: { paymentChannels: { ticket: { bank_transfer: false } } },
      },
    )
  })
})
