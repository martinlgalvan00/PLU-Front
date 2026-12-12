import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

/**
 * Venta en puerta: el puesto de Seguridad (cuenta compartida del evento) carga
 * la venta, sube la foto del comprobante y la habilita en el acto
 * (`door-approve`), o la descarta liberando el cupo (`door-discard`).
 */

const ORDER_ID = '22222222-2222-4222-8222-222222222222'
const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const TICKET_TYPE_ID = '33333333-3333-4333-8333-333333333333'
const PITBULL = 'pitbull-classic-2026'
const PROOF_PATH = `${ORDER_ID}/1700000000000-comprobante.jpg`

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
      // `serializeUser` le deja al puesto sólo el escaneo.
      permissions: ['admin.checkin.execute'],
      eventId,
      eventSlug,
    },
  }
}

function adminSession() {
  return {
    user: {
      id: 'admin-1',
      email: 'admin-1@plu.test',
      role: 'admin_maximal',
      permissions: ['admin.payments.approve', 'admin.tickets.enable', 'admin.checkin.execute'],
    },
  }
}

function doorOrder(overrides = {}) {
  return {
    id: ORDER_ID,
    status: 'pendiente',
    provider: 'manual',
    manual_payment_channel: 'bank_transfer',
    payment_proof_path: null,
    event_slug: PITBULL,
    // Creada por staff (token derivado de la clave): no es una compra pública.
    staff_sale: true,
    ...overrides,
  }
}

function approvedResult({ duplicate = false } = {}) {
  return {
    order: {
      id: ORDER_ID,
      event_id: EVENT_ID,
      status: 'aprobado',
      buyer_email: 'compra@example.com',
      buyer_name: 'Camila Rearte',
      reference: 'TORD-puerta1',
    },
    tickets: [{ id: 't1', is_primary_credential: true }],
    duplicate,
  }
}

function manualBody(overrides = {}) {
  return {
    eventSlug: PITBULL,
    attendees: [{ fullName: 'Camila Rearte', dni: '30111222', ticketTypeId: TICKET_TYPE_ID }],
    buyer: { name: 'Camila Rearte', email: 'compra@example.com' },
    manualPaymentChannel: 'cash_pitbull',
    ...overrides,
  }
}

async function withDoorApp(run, { session = stationSession(), repo = {}, settings = {} } = {}) {
  readSessionFromRequest.mockResolvedValue(session)
  const send = vi.fn().mockResolvedValue({ messageId: 'brevo-1' })
  const ticketRepository = {
    createOrder: vi.fn(async () => ({
      order: { id: ORDER_ID, status: 'pendiente', provider: 'manual' },
      tickets: [{ id: 't1', is_primary_credential: true }],
      duplicate: false,
    })),
    approve: vi.fn(async () => approvedResult()),
    findOrderForDoorApproval: vi.fn(async () => doorOrder()),
    proofObjectExists: vi.fn(async () => true),
    registerStaffProof: vi.fn(async () => ({
      order: doorOrder({ payment_proof_path: PROOF_PATH }),
    })),
    cancel: vi.fn(async () => ({ order: doorOrder({ status: 'cancelado' }) })),
    createStaffProofUpload: vi.fn(async (orderId, fileName) => ({
      path: `${orderId}/1700000000000-${fileName}`,
      token: 'signed-token',
    })),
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
    const post = (path, body) =>
      fetch(`${server.url}/api/tickets${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      })
    await run({ post, send, repo: ticketRepository })
  } finally {
    await server.close()
  }
}

afterEach(() => {
  vi.clearAllMocks()
})

describe('POST /orders/manual desde el puesto de Seguridad', () => {
  it('seguridad del evento (seguridad_plu_arg) vende en efectivo en su evento', async () => {
    await withDoorApp(async ({ post, repo, send }) => {
      const response = await post('/orders/manual', manualBody())
      expect(response.status).toBe(201)
      expect((await response.json()).approved).toBe(true)
      expect(repo.approve).toHaveBeenCalledTimes(1)
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    })
  })

  it('seguridad del evento vende por transferencia y recibe dónde subir el comprobante', async () => {
    await withDoorApp(async ({ post, repo }) => {
      const response = await post(
        '/orders/manual',
        manualBody({
          manualPaymentChannel: 'bank_transfer',
          proof: { fileName: 'comprobante.jpg', contentType: 'image/jpeg', size: 90_000 },
        }),
      )
      expect(response.status).toBe(201)
      const body = await response.json()
      expect(body.approved).toBe(false)
      expect(body.proofUpload.path.startsWith(`${ORDER_ID}/`)).toBe(true)
      expect(repo.approve).not.toHaveBeenCalled()
    })
  })

  it('seguridad del evento no vende en otro evento (403, sin crear la orden)', async () => {
    await withDoorApp(async ({ post, repo }) => {
      const response = await post('/orders/manual', manualBody({ eventSlug: 'otro-torneo-2027' }))
      expect(response.status).toBe(403)
      expect(repo.createOrder).not.toHaveBeenCalled()
    })
  })

  it('el puesto no deja una transferencia sin comprobante: 400 sin crear la orden', async () => {
    await withDoorApp(async ({ post, repo }) => {
      const response = await post(
        '/orders/manual',
        manualBody({ manualPaymentChannel: 'bank_transfer' }),
      )
      expect(response.status).toBe(400)
      expect((await response.json()).error).toMatch(/comprobante/i)
      expect(repo.createOrder).not.toHaveBeenCalled()
    })
  })

  it('transferencia sin foto (12/12): la habilita en el acto, con motivo auditado y mail', async () => {
    await withDoorApp(async ({ post, repo, send }) => {
      const response = await post(
        '/orders/manual',
        manualBody({ manualPaymentChannel: 'bank_transfer', withoutProof: true }),
      )
      expect(response.status).toBe(201)
      const body = await response.json()
      expect(body.approved).toBe(true)
      expect(body.proofUpload).toBeUndefined()
      expect(repo.approve).toHaveBeenCalledWith(
        ORDER_ID,
        expect.anything(),
        { overrideReason: expect.stringMatching(/sin foto del comprobante/) },
      )
      expect(repo.approve.mock.calls[0][2].overrideReason.length).toBeGreaterThanOrEqual(8)
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    })
  })

  it('transferencia sin foto con la validación pausada: 409 sin crear la orden', async () => {
    await withDoorApp(
      async ({ post, repo }) => {
        const response = await post(
          '/orders/manual',
          manualBody({ manualPaymentChannel: 'bank_transfer', withoutProof: true }),
        )
        expect(response.status).toBe(409)
        expect(repo.createOrder).not.toHaveBeenCalled()
      },
      { settings: { ticketValidationEnabled: false } },
    )
  })

  it('«sin foto» y foto a la vez, o «sin foto» en efectivo: 400 sin crear la orden', async () => {
    await withDoorApp(async ({ post, repo }) => {
      const both = await post(
        '/orders/manual',
        manualBody({
          manualPaymentChannel: 'bank_transfer',
          withoutProof: true,
          proof: { fileName: 'comprobante.jpg', contentType: 'image/jpeg', size: 90_000 },
        }),
      )
      expect(both.status).toBe(400)
      const cash = await post('/orders/manual', manualBody({ withoutProof: true }))
      expect(cash.status).toBe(400)
      expect(repo.createOrder).not.toHaveBeenCalled()
    })
  })

  it('Finanzas sigue pudiendo cargar una transferencia sin comprobante (flujo de dos pasos)', async () => {
    await withDoorApp(
      async ({ post }) => {
        const response = await post(
          '/orders/manual',
          manualBody({ manualPaymentChannel: 'bank_transfer' }),
        )
        expect(response.status).toBe(201)
      },
      { session: adminSession() },
    )
  })

  it('seguridad_plu_arg sin evento asignado: 403 aunque tenga sesión', async () => {
    await withDoorApp(
      async ({ post, repo }) => {
        const response = await post('/orders/manual', manualBody())
        expect(response.status).toBe(403)
        expect(repo.createOrder).not.toHaveBeenCalled()
      },
      { session: stationSession({ eventSlug: null, eventId: null }) },
    )
  })
})

describe('POST /orders/:orderId/door-approve', () => {
  it('aprueba una venta en puerta con comprobante y manda el mail', async () => {
    await withDoorApp(async ({ post, repo, send }) => {
      const response = await post(`/orders/${ORDER_ID}/door-approve`, { proofPath: PROOF_PATH })
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.approved).toBe(true)
      expect(body.tickets).toHaveLength(1)
      expect(repo.registerStaffProof).toHaveBeenCalledWith(ORDER_ID, PROOF_PATH)
      expect(repo.approve).toHaveBeenCalledTimes(1)
      expect(repo.approve.mock.calls[0][0]).toBe(ORDER_ID)
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    })
  })

  it('consulta el archivo y la configuración en paralelo con la orden', async () => {
    let releaseOrder
    const order = new Promise((resolve) => {
      releaseOrder = () => resolve(doorOrder())
    })
    const proofObjectExists = vi.fn(async () => true)
    await withDoorApp(
      async ({ post }) => {
        const pending = post(`/orders/${ORDER_ID}/door-approve`, { proofPath: PROOF_PATH })
        // La orden todavía no volvió y el archivo ya se está verificando.
        await vi.waitFor(() => expect(proofObjectExists).toHaveBeenCalledTimes(1))
        releaseOrder()
        expect((await pending).status).toBe(200)
      },
      { repo: { findOrderForDoorApproval: vi.fn(() => order), proofObjectExists } },
    )
  })

  it('si falla la verificación del archivo, una orden ajena igual responde 409 (no 503)', async () => {
    await withDoorApp(
      async ({ post }) => {
        const response = await post(`/orders/${ORDER_ID}/door-approve`, { proofPath: PROOF_PATH })
        expect(response.status).toBe(409)
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () => doorOrder({ staff_sale: false })),
          proofObjectExists: vi.fn(async () => {
            throw Object.assign(new Error('Storage caído'), { status: 503 })
          }),
        },
      },
    )
  })

  it('rechaza si el archivo no existe en Storage (400, sin aprobar)', async () => {
    await withDoorApp(
      async ({ post, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-approve`, { proofPath: PROOF_PATH })
        expect(response.status).toBe(400)
        expect(repo.registerStaffProof).not.toHaveBeenCalled()
        expect(repo.approve).not.toHaveBeenCalled()
      },
      { repo: { proofObjectExists: vi.fn(async () => false) } },
    )
  })

  it('rechaza una orden pública (provider mercadopago): 409', async () => {
    await withDoorApp(
      async ({ post, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-approve`, { proofPath: PROOF_PATH })
        expect(response.status).toBe(409)
        expect(repo.approve).not.toHaveBeenCalled()
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () => doorOrder({ provider: 'mercadopago' })),
        },
      },
    )
  })

  it('una compra pública pendiente (no creada por staff) no se habilita: 409 sin approve', async () => {
    await withDoorApp(
      async ({ post, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-approve`, { proofPath: PROOF_PATH })
        expect(response.status).toBe(409)
        expect(repo.registerStaffProof).not.toHaveBeenCalled()
        expect(repo.approve).not.toHaveBeenCalled()
      },
      { repo: { findOrderForDoorApproval: vi.fn(async () => doorOrder({ staff_sale: false })) } },
    )
  })

  it('rechaza una orden en efectivo: 409', async () => {
    await withDoorApp(
      async ({ post, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-approve`, { proofPath: PROOF_PATH })
        expect(response.status).toBe(409)
        expect(repo.approve).not.toHaveBeenCalled()
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () =>
            doorOrder({ manual_payment_channel: 'cash_pitbull' }),
          ),
        },
      },
    )
  })

  it('rechaza una orden que ya tenía otro comprobante: 409', async () => {
    await withDoorApp(
      async ({ post, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-approve`, { proofPath: PROOF_PATH })
        expect(response.status).toBe(409)
        expect(repo.approve).not.toHaveBeenCalled()
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () =>
            doorOrder({ payment_proof_path: `${ORDER_ID}/otro.jpg` }),
          ),
        },
      },
    )
  })

  it('rechaza una ruta de otra carpeta: 400', async () => {
    await withDoorApp(async ({ post, repo }) => {
      const response = await post(`/orders/${ORDER_ID}/door-approve`, {
        proofPath: '99999999-9999-4999-8999-999999999999/x.jpg',
      })
      expect(response.status).toBe(400)
      expect(repo.approve).not.toHaveBeenCalled()
    })
  })

  it('reintento sobre orden ya aprobada, aun con otro proofPath: 200 sin segundo mail', async () => {
    await withDoorApp(
      async ({ post, repo, send }) => {
        const response = await post(`/orders/${ORDER_ID}/door-approve`, {
          proofPath: `${ORDER_ID}/1800000000000-otra.jpg`,
        })
        expect(response.status).toBe(200)
        const body = await response.json()
        expect(body.approved).toBe(true)
        expect(body.tickets).toHaveLength(1)
        expect(repo.registerStaffProof).not.toHaveBeenCalled()
        expect(send).not.toHaveBeenCalled()
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () =>
            doorOrder({ status: 'aprobado', payment_proof_path: PROOF_PATH }),
          ),
          approve: vi.fn(async () => approvedResult({ duplicate: true })),
        },
      },
    )
  })

  it('seguridad de otro evento: 403', async () => {
    await withDoorApp(
      async ({ post, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-approve`, { proofPath: PROOF_PATH })
        expect(response.status).toBe(403)
        expect(repo.approve).not.toHaveBeenCalled()
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () =>
            doorOrder({ event_slug: 'otro-torneo-2027' }),
          ),
        },
      },
    )
  })

  it('orden inexistente: 404', async () => {
    await withDoorApp(
      async ({ post }) => {
        const response = await post(`/orders/${ORDER_ID}/door-approve`, { proofPath: PROOF_PATH })
        expect(response.status).toBe(404)
      },
      { repo: { findOrderForDoorApproval: vi.fn(async () => null) } },
    )
  })

  it('un administrador global también habilita', async () => {
    await withDoorApp(
      async ({ post }) => {
        const response = await post(`/orders/${ORDER_ID}/door-approve`, { proofPath: PROOF_PATH })
        expect(response.status).toBe(200)
      },
      { session: adminSession() },
    )
  })
})

describe('POST /orders/:orderId/door-discard', () => {
  it('una compra pública pendiente (no creada por staff) no se descarta: 409 sin cancel', async () => {
    await withDoorApp(
      async ({ post, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-discard`, {})
        expect(response.status).toBe(409)
        expect(repo.cancel).not.toHaveBeenCalled()
      },
      { repo: { findOrderForDoorApproval: vi.fn(async () => doorOrder({ staff_sale: false })) } },
    )
  })

  it('cancela una venta en puerta pendiente sin mandar mail', async () => {
    await withDoorApp(async ({ post, repo, send }) => {
      const response = await post(`/orders/${ORDER_ID}/door-discard`, {})
      expect(response.status).toBe(200)
      expect(repo.cancel).toHaveBeenCalledWith(
        ORDER_ID,
        'Venta en puerta descartada',
        expect.stringMatching(/puerta-1@plu\.test$/),
      )
      expect(send).not.toHaveBeenCalled()
    })
  })

  it('rechaza una orden con comprobante: 409', async () => {
    await withDoorApp(
      async ({ post, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-discard`, {})
        expect(response.status).toBe(409)
        expect(repo.cancel).not.toHaveBeenCalled()
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () =>
            doorOrder({ payment_proof_path: PROOF_PATH }),
          ),
        },
      },
    )
  })

  it('de una orden aprobada: 409 sin llamar a cancel', async () => {
    await withDoorApp(
      async ({ post, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-discard`, {})
        expect(response.status).toBe(409)
        expect(repo.cancel).not.toHaveBeenCalled()
      },
      { repo: { findOrderForDoorApproval: vi.fn(async () => doorOrder({ status: 'aprobado' })) } },
    )
  })

  it('de otro evento: 403', async () => {
    await withDoorApp(
      async ({ post, repo }) => {
        const response = await post(`/orders/${ORDER_ID}/door-discard`, {})
        expect(response.status).toBe(403)
        expect(repo.cancel).not.toHaveBeenCalled()
      },
      {
        repo: {
          findOrderForDoorApproval: vi.fn(async () =>
            doorOrder({ event_slug: 'otro-torneo-2027' }),
          ),
        },
      },
    )
  })
})

describe('POST /orders/door-courtesy (alta sin cargo en la puerta)', () => {
  const COACH = [
    { id: 'tc-1', is_primary_credential: true, credential_label: 'Espectador' },
    { id: 'tc-2', is_primary_credential: false, credential_label: 'ENTRENADOR' },
  ]

  function courtesyBody(guest = {}) {
    return {
      eventSlug: PITBULL,
      ticketTypeId: TICKET_TYPE_ID,
      guest: { fullName: 'Sofía Entrenadora', dni: '28.444.555', email: '', ...guest },
    }
  }

  function issued({ email = null } = {}) {
    return vi.fn(async () => ({
      issued: [
        {
          order: {
            id: ORDER_ID,
            event_id: EVENT_ID,
            status: 'aprobado',
            amount: 0,
            buyer_name: 'Sofía Entrenadora',
            buyer_email: email,
            reference: 'TORD-cortesia',
          },
          tickets: COACH,
        },
      ],
      skipped: [],
    }))
  }

  it('el puesto habilita a un entrenador con sus dos QR, sin rótulo de invitado', async () => {
    const issueGuestTickets = issued()
    await withDoorApp(
      async ({ post, send }) => {
        const response = await post('/orders/door-courtesy', courtesyBody())
        expect(response.status).toBe(201)
        const body = await response.json()
        expect(body.approved).toBe(true)
        expect(body.tickets.map((ticket) => ticket.credential_label)).toEqual([
          'Espectador',
          'ENTRENADOR',
        ])
        expect(issueGuestTickets).toHaveBeenCalledWith(
          {
            eventSlug: PITBULL,
            ticketTypeId: TICKET_TYPE_ID,
            guests: [{ fullName: 'Sofía Entrenadora', dni: '28444555', email: '' }],
            label: null,
          },
          expect.anything(),
        )
        // Sin mail cargado no se intenta mandar nada.
        expect(send).not.toHaveBeenCalled()
      },
      { repo: { issueGuestTickets } },
    )
  })

  it('con mail, le manda la entrada', async () => {
    await withDoorApp(
      async ({ post, send }) => {
        const response = await post(
          '/orders/door-courtesy',
          courtesyBody({ email: 'sofi@example.com' }),
        )
        expect(response.status).toBe(201)
        await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
      },
      { repo: { issueGuestTickets: issued({ email: 'sofi@example.com' }) } },
    )
  })

  it('si la persona ya tiene entrada: 409 con código, sin emitir otra', async () => {
    await withDoorApp(
      async ({ post }) => {
        const response = await post('/orders/door-courtesy', courtesyBody())
        expect(response.status).toBe(409)
        const body = await response.json()
        expect(body.code).toBe('already_has_ticket')
      },
      {
        repo: {
          issueGuestTickets: vi.fn(async () => ({
            issued: [],
            skipped: [
              { fullName: 'Sofía Entrenadora', dni: '28444555', reason: 'already_has_ticket' },
            ],
          })),
        },
      },
    )
  })

  it('el puesto no da altas de otro evento: 403 sin tocar la base', async () => {
    const issueGuestTickets = issued()
    await withDoorApp(
      async ({ post }) => {
        const response = await post('/orders/door-courtesy', {
          ...courtesyBody(),
          eventSlug: 'otro-torneo-2027',
        })
        expect(response.status).toBe(403)
        expect(issueGuestTickets).not.toHaveBeenCalled()
      },
      { repo: { issueGuestTickets } },
    )
  })

  it('DNI inválido: 400', async () => {
    const issueGuestTickets = issued()
    await withDoorApp(
      async ({ post }) => {
        const response = await post('/orders/door-courtesy', courtesyBody({ dni: '12' }))
        expect(response.status).toBe(400)
        expect(issueGuestTickets).not.toHaveBeenCalled()
      },
      { repo: { issueGuestTickets } },
    )
  })

  it('administración (sin evento asignado) también puede', async () => {
    await withDoorApp(
      async ({ post }) => {
        const response = await post('/orders/door-courtesy', courtesyBody())
        expect(response.status).toBe(201)
      },
      { session: adminSession(), repo: { issueGuestTickets: issued() } },
    )
  })
})
