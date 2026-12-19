import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import {
  cancelCoveredTwins,
  coveredMessage,
  findCoverage,
  referenceTail,
  sameBuyer,
} from '../server/modules/ticketing/orderCoverage.js'
import {
  authHeaders,
  buildStaffUser,
  createPrismaDouble,
  loginStaff,
} from './integration/helpers/staffSession.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

const ORDER_ID = '22222222-2222-4222-8222-222222222222'
const EVENT_ID = '11111111-1111-4111-8111-111111111111'

function order(tickets, overrides = {}) {
  return { id: 'pendiente-1', event_id: EVENT_ID, status: 'pendiente', tickets, ...overrides }
}

function paid(dni, typeId = 'tt-general', reference = 'TORD-PAGA99') {
  return { attendee_dni: dni, ticket_type_id: typeId, order_id: 'aprobada-1', ticket_orders: { reference } }
}

describe('findCoverage', () => {
  it('cubierta si todas las personas tienen entrada pagada del mismo tipo', () => {
    const coverage = findCoverage(
      order([
        { attendee_dni: '30111222', ticket_type_id: 'tt-general' },
        { attendee_dni: '41.222.333', ticket_type_id: 'tt-general' },
      ]),
      [paid('30.111.222'), paid('041222333')],
    )
    expect(coverage).toEqual({ reference: 'TORD-PAGA99', people: 2 })
    expect(coveredMessage(coverage)).toBe(
      'Estas 2 personas ya tienen su entrada pagada en la compra …PAGA99. No hace falta aprobar esta compra.',
    )
  })

  it('no cubierta si falta una persona, si el tipo es otro o si un DNI no se lee', () => {
    const two = order([
      { attendee_dni: '30111222', ticket_type_id: 'tt-general' },
      { attendee_dni: '41222333', ticket_type_id: 'tt-general' },
    ])
    expect(findCoverage(two, [paid('30111222')])).toBeNull()
    expect(findCoverage(order([{ attendee_dni: '30111222', ticket_type_id: 'tt-general' }]), [paid('30111222', 'tt-dia2')])).toBeNull()
    expect(findCoverage(order([{ attendee_dni: '', ticket_type_id: 'tt-general' }]), [paid('30111222')])).toBeNull()
  })

  it('una entrada de la misma compra no se cubre a sí misma; las anuladas no cuentan', () => {
    const self = { ...paid('30111222'), order_id: 'pendiente-1' }
    expect(findCoverage(order([{ attendee_dni: '30111222', ticket_type_id: 'tt-general' }]), [self])).toBeNull()
    const coverage = findCoverage(
      order([
        { attendee_dni: '30111222', ticket_type_id: 'tt-general' },
        { attendee_dni: '41222333', ticket_type_id: 'tt-general', status: 'cancelada' },
      ]),
      [paid('30111222')],
    )
    expect(coverage?.people).toBe(1)
  })
})

describe('sameBuyer y referenceTail', () => {
  it('mismo mail sin importar mayúsculas ni espacios, o misma cuenta', () => {
    expect(sameBuyer({ buyer_email: ' A@Example.com' }, { buyer_email: 'a@example.com' })).toBe(true)
    expect(sameBuyer({ buyer_athlete_id: 'x' }, { buyer_athlete_id: 'x', buyer_email: 'b@example.com' })).toBe(true)
    expect(sameBuyer({ buyer_email: 'a@example.com' }, { buyer_email: 'b@example.com' })).toBe(false)
    expect(sameBuyer({ buyer_email: '' }, { buyer_email: '' })).toBe(false)
  })

  it('el final de la referencia', () => {
    expect(referenceTail('TORD-ab12cd')).toBe('…AB12CD')
    expect(referenceTail(null)).toBe('')
  })
})

describe('cancelCoveredTwins', () => {
  it('si la lectura falla, no tira: loguea y no cancela nada', async () => {
    const logger = { warn: vi.fn(), info: vi.fn() }
    const repo = {
      listPendingManualOrders: vi.fn(async () => {
        throw new Error('caída')
      }),
      cancel: vi.fn(),
    }
    await expect(cancelCoveredTwins(repo, order([]), 'actor', logger)).resolves.toEqual([])
    expect(repo.cancel).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith('tickets.twin_lookup_failed', expect.any(Object))
  })
})

describe('POST /api/tickets/orders/:id/approve (panel) con la persona ya cubierta', () => {
  it('responde 409 con código y no aprueba', async () => {
    const approve = vi.fn()
    const staff = await buildStaffUser({ email: 'finanzas@plu.test' })
    const app = createApp({
      prisma: createPrismaDouble([staff]),
      supabaseAdmin: null,
      ticketRepository: {
        approve,
        findOrderAttendees: vi.fn(async () =>
          order([{ attendee_dni: '30111222', ticket_type_id: 'tt-general' }], { id: ORDER_ID }),
        ),
        findPaidTicketsByDni: vi.fn(async () => [paid('30111222')]),
      },
      athleteRepository: { findEventSummary: async () => null },
      platformSettingsRepository: { get: async () => ({}) },
      brevo: { send: vi.fn(), configured: true },
      env: { ...process.env, NODE_ENV: 'test' },
    })
    const server = listen(app)
    try {
      const { cookie } = await loginStaff(server.url, { email: 'finanzas@plu.test' })
      const response = await fetch(`${server.url}/api/tickets/orders/${ORDER_ID}/approve`, {
        method: 'POST',
        headers: authHeaders(cookie),
      })
      expect(response.status).toBe(409)
      const body = await response.json()
      expect(body.code).toBe('attendees_already_covered')
      expect(body.error).toBe(
        'Esta persona ya tiene su entrada pagada en la compra …PAGA99. No hace falta aprobar esta compra.',
      )
      expect(approve).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })
})
