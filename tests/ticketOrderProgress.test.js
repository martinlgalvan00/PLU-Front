import { describe, expect, it } from 'vitest'
import { ticketOrderProgress } from '../src/services/ticketOrderProgress.js'

const states = (progress) => progress.steps.map((step) => `${step.key}:${step.state}`)

describe('etapas de una compra de entradas sin QR', () => {
  it('Mercado Pago: creada y a la espera del pago', () => {
    const progress = ticketOrderProgress({ status: 'pendiente', paymentMethod: 'mercado_pago' })
    expect(states(progress)).toEqual(['created:done', 'pay:current', 'ready:todo'])
    expect(progress.currentKey).toBe('pay')
  })

  it('efectivo no pide comprobante', () => {
    const progress = ticketOrderProgress({
      status: 'pendiente',
      paymentMethod: 'manual',
      manualPaymentChannel: 'cash_pitbull',
    })
    expect(states(progress)).toEqual(['created:done', 'pay:current', 'ready:todo'])
  })

  it('transferencia sin comprobante: falta pagar y subirlo', () => {
    const progress = ticketOrderProgress({ status: 'pendiente', paymentMethod: 'manual' })
    expect(states(progress)).toEqual(['created:done', 'proof:current', 'review:todo', 'ready:todo'])
  })

  it('transferencia con comprobante: pasa a validación', () => {
    for (const order of [
      {
        status: 'pendiente',
        paymentMethod: 'manual',
        paymentProofUploadedAt: '2026-12-03T10:00:00Z',
      },
      { status: 'pendiente', paymentMethod: 'manual', paymentProofPath: 'orders/1.png' },
      { status: 'validacion_manual', paymentMethod: 'manual' },
    ]) {
      expect(ticketOrderProgress(order).currentKey).toBe('review')
    }
    // Recién subido en esta pantalla: la orden todavía no lo refleja.
    expect(
      ticketOrderProgress({ status: 'pendiente', paymentMethod: 'manual' }, { proofUploaded: true })
        .currentKey,
    ).toBe('review')
  })

  it('Wise también es manual y pide comprobante', () => {
    const progress = ticketOrderProgress({
      status: 'pendiente',
      paymentMethod: 'manual',
      manualPaymentChannel: 'wise_transfer',
    })
    expect(progress.currentKey).toBe('proof')
  })

  it('no hay nada que seguir sin orden, acreditada o cerrada', () => {
    expect(ticketOrderProgress(null)).toBeNull()
    expect(ticketOrderProgress({ status: 'aprobado', paymentMethod: 'manual' })).toBeNull()
    for (const status of ['rechazado', 'cancelado', 'reembolsado']) {
      expect(ticketOrderProgress({ status, paymentMethod: 'manual' })).toBeNull()
    }
  })
})
