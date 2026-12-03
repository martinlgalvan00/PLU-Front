import { describe, expect, it } from 'vitest'
import { summarizePendingTicketOrders } from '../src/services/ticketOrdersSummary.js'

const proof = (extra) => ({ paymentProofPath: 'proofs/a.png', ...extra })

describe('resumen de órdenes de entradas abiertas', () => {
  it('sin órdenes no hay nada por validar ni por acreditar', () => {
    const empty = { count: 0, toValidate: 0, amount: 0, currency: null }
    expect(summarizePendingTicketOrders([])).toEqual(empty)
    expect(summarizePendingTicketOrders(null)).toEqual(empty)
  })

  it('por validar son sólo las que ya mandaron comprobante', () => {
    expect(
      summarizePendingTicketOrders([
        proof({ amount: 34000, currency: 'ARS' }),
        { amount: 17000, currency: 'ARS' },
      ]),
    ).toEqual({ count: 2, toValidate: 1, amount: 34000, currency: 'ARS' })
  })

  it('suma los importes de una misma moneda', () => {
    expect(
      summarizePendingTicketOrders([
        proof({ amount: 34000, currency: 'ARS' }),
        proof({ amount: '17000', currency: 'ARS' }),
        proof({ amount: 51000 }),
      ]),
    ).toEqual({ count: 3, toValidate: 3, amount: 102000, currency: 'ARS' })
  })

  it('con monedas mezcladas no inventa un total', () => {
    expect(
      summarizePendingTicketOrders([
        proof({ amount: 34000, currency: 'ARS' }),
        proof({ amount: 120, currency: 'USD' }),
      ]),
    ).toEqual({ count: 2, toValidate: 2, amount: null, currency: null })
  })

  it('ignora importes ilegibles en vez de devolver NaN', () => {
    expect(
      summarizePendingTicketOrders([
        proof({ amount: 'x', currency: 'ARS' }),
        proof({ amount: 5000, currency: 'ARS' }),
      ]),
    ).toEqual({ count: 2, toValidate: 2, amount: 5000, currency: 'ARS' })
  })
})
