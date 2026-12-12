import { describe, expect, it } from 'vitest'
import { doorShortCode, ticketDoorCode } from '../src/lib/ticketDoorCode.js'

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
