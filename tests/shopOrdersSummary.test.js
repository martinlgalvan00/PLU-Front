import { describe, expect, it } from 'vitest'
import { filterShopOrders, summarizeShopOrders } from '../shared/shopOrdersSummary.js'

const ORDERS = [
  {
    id: '1',
    reference: 'TND-111',
    status: 'pendiente',
    amount: 45000,
    buyerName: 'Lucía Pérez',
    buyerEmail: 'lucia@example.com',
    fulfilledAt: null,
    needsRefund: false,
    items: [{ title: 'Buzo Pitbull', sizeLabel: 'M', quantity: 1 }],
  },
  {
    id: '2',
    reference: 'TND-222',
    status: 'aprobado',
    amount: 30000,
    buyerName: 'Martín Gómez',
    buyerEmail: 'martin@example.com',
    fulfilledAt: null,
    needsRefund: false,
    items: [{ title: 'Remera PLU', sizeLabel: 'L', quantity: 1 }],
  },
  {
    id: '3',
    reference: 'TND-333',
    status: 'aprobado',
    amount: 60000,
    buyerName: 'Sofía Morales',
    buyerEmail: 'sofia@example.com',
    fulfilledAt: '2026-10-12T10:00:00.000Z',
    needsRefund: true,
    items: [{ title: 'Remera PLU', sizeLabel: 'S', quantity: 2 }],
  },
  {
    id: '4',
    reference: 'TND-444',
    status: 'cancelado',
    amount: 20000,
    buyerName: 'Diego Ruiz',
    buyerEmail: 'diego@example.com',
    fulfilledAt: null,
    needsRefund: false,
    items: [{ title: 'Muñequeras', sizeLabel: null, quantity: 1 }],
  },
]

describe('shopOrdersSummary', () => {
  it('resume conteos por estado, recaudación y pendientes de entrega', () => {
    const summary = summarizeShopOrders(ORDERS)
    expect(summary).toEqual({
      total: 4,
      counts: {
        all: 4,
        pendiente: 1,
        aprobado: 2,
        cancelado: 1,
        vencido: 0,
        entregado: 1,
      },
      pendingFulfillment: 1,
      collectedAmount: 90000,
      pendingAmount: 45000,
      needsRefund: 1,
    })
  })

  it('filtra por estado y búsqueda libre sobre referencia, comprador o producto', () => {
    expect(filterShopOrders(ORDERS, { status: 'aprobado' }).map((o) => o.id)).toEqual(['2', '3'])
    expect(filterShopOrders(ORDERS, { status: 'all', query: 'pitbull' }).map((o) => o.id)).toEqual([
      '1',
    ])
    expect(filterShopOrders(ORDERS, { status: 'all', query: 'TND-444' }).map((o) => o.id)).toEqual([
      '4',
    ])
    expect(filterShopOrders(ORDERS, { status: 'aprobado', query: 'sofía' }).map((o) => o.id)).toEqual(
      ['3'],
    )
  })
})
