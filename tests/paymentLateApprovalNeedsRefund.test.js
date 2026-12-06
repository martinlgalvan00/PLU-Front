import { describe, expect, it, vi } from 'vitest'
import { createPaymentNotificationService } from '../server/modules/notifications/paymentNotificationService.js'

/**
 * Pago aprobado después del vencimiento, sin cupo (migración 20271211100000):
 * la base no reabre la orden ni emite entradas. El mail de confirmación con
 * los pases no puede salir: no hay pases que mostrar.
 */
const ORDEN_ENTRADAS = {
  id: '7c1d7a52-1111-4a11-9a11-000000000001',
  kind: 'ticket',
  amount: 12000,
  currency: 'ARS',
  method: 'mercado_pago',
  reference: 'TORD-tardia',
  displayConcept: 'Entrada general',
  payerEmail: 'comprador@example.test',
}

function notificador() {
  const send = vi.fn().mockResolvedValue({ status: 'sent' })
  return {
    send,
    notify: createPaymentNotificationService({ dispatcher: { configured: true, send }, env: {} }),
  }
}

const PAGO_APROBADO = { status: 'aprobado', externalPaymentId: '9123', amount: 12000 }

describe('pago tardío sin cupo', () => {
  it('no manda la confirmación cuando la orden quedó para devolver', async () => {
    const { send, notify } = notificador()

    await notify({
      order: ORDEN_ENTRADAS,
      payment: PAGO_APROBADO,
      result: { order: { status: 'cancelado' }, needsRefund: true, tickets: [] },
      orderStatus: 'cancelado',
    })

    expect(send).not.toHaveBeenCalled()
  })

  it('con la orden honrada la confirmación sale como siempre', async () => {
    const { send, notify } = notificador()

    await notify({
      order: ORDEN_ENTRADAS,
      payment: PAGO_APROBADO,
      result: { order: { status: 'aprobado' }, needsRefund: false, tickets: [] },
      orderStatus: 'aprobado',
    })

    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0][0]).toBe('payment_confirmation')
  })
})
