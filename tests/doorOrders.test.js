import { describe, expect, it } from 'vitest'
import { buildDoorOrders, doorOrderKind } from '../server/modules/ticketing/doorQueue.js'

/**
 * «Aprobar QRs → Todas las entradas» (12/12): todo lo vendido del evento para
 * Seguridad. El puesto compartido lo ve enmascarado; el Administrador de
 * Seguridad, con el mail y el código de puerta para resolver "no me llegó".
 */

function order(overrides = {}) {
  return {
    id: 'o-1',
    reference: 'TORD-4c39dc76ce3ed136',
    status: 'aprobado',
    provider: 'manual',
    manual_payment_channel: 'bank_transfer',
    payment_proof_path: 'o-1/comprobante.jpg',
    buyer_name: 'Magali Villalba',
    buyer_email: 'magali@example.com',
    amount: 15000,
    currency: 'ARS',
    created_at: '2026-12-11T21:00:00.000Z',
    approved_at: '2026-12-12T00:14:00.000Z',
    cancelled_at: null,
    rejected_at: null,
    cancelled_from_status: null,
    mailIssue: null,
    tickets: [
      {
        ticket_code: 'TCK-00001385',
        attendee_name: 'Magali Villalba',
        attendee_dni: '40932763',
        is_primary_credential: true,
        gate_code: '8X3-JW2',
        access_activated_at: null,
        status: 'pagada',
        ticket_types: { name: 'Público general' },
      },
    ],
    ...overrides,
  }
}

describe('doorOrderKind', () => {
  it('distingue lo aprobado, lo que espera, el pago online sin terminar y lo cerrado', () => {
    expect(doorOrderKind(order())).toBe('approved')
    expect(doorOrderKind(order({ status: 'pendiente' }))).toBe('proof')
    expect(
      doorOrderKind(order({ status: 'pendiente', manual_payment_channel: 'cash_pitbull' })),
    ).toBe('cash')
    expect(doorOrderKind(order({ status: 'creado', provider: 'mercado_pago' }))).toBe('online')
    expect(doorOrderKind(order({ status: 'cancelado' }))).toBe('expired')
    expect(
      doorOrderKind(order({ status: 'cancelado', cancelled_at: '2026-12-12T15:00:00.000Z' })),
    ).toBe('closed')
    expect(doorOrderKind(order({ status: 'rechazado', rejected_at: '2026-12-12T15:00:00Z' }))).toBe(
      'closed',
    )
    expect(doorOrderKind(order({ status: 'reembolsado' }))).toBe('closed')
  })
})

describe('buildDoorOrders', () => {
  it('el puesto compartido no ve el mail entero, el DNI ni el código de puerta', () => {
    const { orders } = buildDoorOrders([order()])
    expect(orders[0].emailHint).toBe('ma•••@example.com')
    expect(orders[0].attendees[0].dniTail).toBe('•••763')
    expect(orders[0].attendees[0].gateCode).toBeUndefined()
    const raw = JSON.stringify(orders)
    expect(raw).not.toContain('magali@example.com')
    expect(raw).not.toContain('40932763')
    expect(raw).not.toContain('8X3-JW2')
  })

  it('el Administrador de Seguridad ve el mail y el código para dictarlo', () => {
    const { orders } = buildDoorOrders([order()], '', { full: true })
    expect(orders[0].emailHint).toBe('magali@example.com')
    expect(orders[0].attendees[0].gateCode).toBe('8X3-JW2')
    expect(JSON.stringify(orders)).not.toContain('40932763')
  })

  it('marca el mail que rebotó, quién entró y la baja que se puede deshacer', () => {
    const { orders } = buildDoorOrders([
      order({ mailIssue: { status: 'bounced', at: '2026-12-12T00:14:00.000Z' } }),
      order({
        id: 'o-2',
        tickets: [{ ...order().tickets[0], access_activated_at: '2026-12-12T14:00:00.000Z' }],
      }),
      order({
        id: 'o-3',
        status: 'cancelado',
        cancelled_at: '2026-12-12T16:00:00.000Z',
        cancelled_from_status: 'aprobado',
      }),
    ])
    const byId = Object.fromEntries(orders.map((entry) => [entry.id, entry]))
    expect(byId['o-1'].mailIssue).toEqual({ status: 'bounced', at: '2026-12-12T00:14:00.000Z' })
    expect(byId['o-2'].attendees[0].entered).toBe(true)
    expect(byId['o-1'].attendees[0].entered).toBe(false)
    expect(byId['o-3']).toMatchObject({ kind: 'closed', reinstatable: true })
    expect(byId['o-1'].reinstatable).toBe(false)
  })

  it('el resumen cuenta todo el evento aunque la búsqueda filtre', () => {
    const { orders, summary } = buildDoorOrders(
      [
        order({ mailIssue: { status: 'bounced', at: null } }),
        order({
          id: 'o-2',
          buyer_name: 'Otra Persona',
          tickets: [
            {
              ...order().tickets[0],
              attendee_name: 'Otra Persona',
              attendee_dni: '30111222',
              access_activated_at: '2026-12-12T14:00:00.000Z',
            },
          ],
        }),
        order({ id: 'o-3', status: 'pendiente' }),
        order({ id: 'o-4', status: 'rechazado', rejected_at: '2026-12-12T15:00:00Z' }),
        order({ id: 'o-1' }),
      ],
      'Otra Persona',
    )
    expect(orders.map((entry) => entry.id)).toEqual(['o-2'])
    expect(summary).toEqual({
      approved: 2,
      pending: 1,
      closed: 1,
      mailIssues: 1,
      tickets: 2,
      entered: 1,
    })
  })

  it('un pedazo de DNI no lista a nadie, igual que en la fila', () => {
    expect(buildDoorOrders([order()], '763').orders).toEqual([])
    expect(buildDoorOrders([order()], '40.932.763').orders).toHaveLength(1)
  })
})
