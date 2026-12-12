import { describe, expect, it } from 'vitest'
import { doorShortCode, ticketDoorCode } from '../src/lib/ticketDoorCode.js'
import { buildDoorQueue } from '../server/modules/ticketing/doorQueue.js'

const order = (extra = {}) => ({
  status: 'pendiente',
  provider: 'manual',
  manualPaymentChannel: 'bank_transfer',
  reference: 'TORD-2d32bc7e3c09e1ee',
  amount: 25000,
  currency: 'ARS',
  paymentProofUploadedAt: '2026-12-12T13:00:00Z',
  ...extra,
})

describe('código corto de la compra para la puerta', () => {
  it('son los últimos 6 caracteres, en mayúscula: lo que «Aprobar QRs» busca', () => {
    expect(doorShortCode('TORD-2d32bc7e3c09e1ee')).toBe('09E1EE')
  })

  it('nunca son sólo números: la puerta tomaría el código como un DNI', () => {
    // ...c0123456 → "123456" sería un DNI; se alarga hasta tener una letra.
    expect(doorShortCode('TORD-9a8b7c6dfc0123456')).toBe('C0123456')
  })

  it('una referencia toda de números lleva el prefijo: la puerta la sigue encontrando', () => {
    expect(doorShortCode('TORD-0123456789012345')).toBe('TORD0123456789012345')
  })

  it('sin referencia no hay código', () => {
    expect(doorShortCode(null)).toBe('')
    expect(doorShortCode('TORD-')).toBe('')
  })
})

describe('qué se le dice a quien compró para la puerta', () => {
  it('transferencia con comprobante: que muestre el código, la puerta la aprueba', () => {
    expect(ticketDoorCode(order())).toEqual({
      kind: 'proof',
      code: '09E1EE',
      reference: 'TORD-2d32bc7e3c09e1ee',
      amount: 25000,
      currency: 'ARS',
    })
  })

  it('efectivo en el lugar: muestra el código para pagar ahí', () => {
    expect(
      ticketDoorCode(order({ manualPaymentChannel: 'cash_pitbull', paymentProofUploadedAt: null }))
        .kind,
    ).toBe('cash')
  })

  it('transferencia sin foto: no hay código, lo que tiene que hacer es subirla', () => {
    expect(ticketDoorCode(order({ paymentProofUploadedAt: null }))).toBeNull()
  })

  it('una foto recién subida cuenta aunque la orden todavía no la traiga', () => {
    expect(
      ticketDoorCode(order({ paymentProofUploadedAt: null }), { proofUploaded: true }).kind,
    ).toBe('proof')
  })

  it('Wise no: «Aprobar QRs» no lo lista, el código no llevaría a ningún lado', () => {
    expect(ticketDoorCode(order({ manualPaymentChannel: 'wise_transfer' }))).toBeNull()
  })

  it('aprobada, cancelada, Mercado Pago o cortesía: no hay nada que mostrar en la puerta', () => {
    expect(ticketDoorCode(order({ status: 'aprobado' }))).toBeNull()
    expect(ticketDoorCode(order({ status: 'cancelado' }))).toBeNull()
    expect(
      ticketDoorCode(order({ provider: 'mercado_pago', manualPaymentChannel: null })),
    ).toBeNull()
    expect(ticketDoorCode(order({ manualPaymentChannel: 'courtesy' }))).toBeNull()
    expect(ticketDoorCode(order({ reference: null }))).toBeNull()
    expect(ticketDoorCode(null)).toBeNull()
  })
})

describe('el código que se muestra lo encuentra «Aprobar QRs»', () => {
  const references = [
    'TORD-2d32bc7e3c09e1ee',
    'TORD-9a8b7c6dfc0123456',
    'TORD-0123456789012345',
    'tord-abcdef',
  ]

  it.each(references)('%s', (reference) => {
    const row = {
      id: reference,
      status: 'pendiente',
      manual_payment_channel: 'cash_pitbull',
      reference,
      tickets: [],
    }
    const other = { ...row, id: 'otra', reference: 'TORD-ffffffffffffff00' }
    const found = buildDoorQueue([row, other], doorShortCode(reference))
    expect(found.map((entry) => entry.id)).toEqual([reference])
  })
})

describe('Mis entradas: billetera con entradas de otra compra', () => {
  it('marca la billetera que junta la compra propia con la entrada de otra compra', async () => {
    const { walletsFromMine } = await import('../src/hooks/useAccountTickets.js')
    const event = { eventSlug: 'pitbull', eventTitle: 'Pitbull' }
    const [mixed] = walletsFromMine({
      orders: [
        {
          order: { ...event, status: 'pendiente', reference: 'TORD-aaaaaa111111' },
          tickets: [{ id: 'a', status: 'pendiente_pago' }],
        },
      ],
      attendeeTickets: [
        {
          order: { ...event, status: 'pendiente', reference: null },
          ticket: { id: 'b', status: 'pendiente_pago' },
        },
      ],
    })
    expect(mixed.references).toEqual(['TORD-aaaaaa111111'])
    expect(mixed.foreignTickets).toBe(true)

    const [own] = walletsFromMine({
      orders: [
        {
          order: { ...event, status: 'pendiente', reference: 'TORD-aaaaaa111111' },
          tickets: [{ id: 'a', status: 'pendiente_pago' }],
        },
      ],
    })
    expect(own.foreignTickets).toBe(false)
  })
})
