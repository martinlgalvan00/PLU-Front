import { TICKET_PASS_CLOSED_STATUSES } from './ticketPassWatch.js'

/**
 * Etapas de una compra de entradas que todavía no tiene QR, para que el
 * comprador sepa dónde está y qué falta. Sólo describe: no confirma ni mueve
 * ningún pago (eso lo decide el servidor).
 *
 * - Mercado Pago y efectivo: creada → pago → QR.
 * - Transferencia / Wise: creada → pago y comprobante → validación → QR.
 *
 * Devuelve `null` cuando no hay nada que seguir: sin orden, ya acreditada
 * (la billetera con el QR ocupa su lugar) o cerrada (rechazada, cancelada,
 * reembolsada).
 *
 * @param {{ status?: string, paymentMethod?: string, manualPaymentChannel?: string|null,
 *   paymentProofUploadedAt?: string|null, paymentProofPath?: string|null }|null} order
 * @param {{ proofUploaded?: boolean }} [options] `proofUploaded`: el comprobante
 *   se acaba de subir en esta pantalla y la orden todavía no lo refleja.
 * @returns {{ steps: { key: string, state: 'done'|'current'|'todo' }[], currentKey: string }|null}
 */
export function ticketOrderProgress(order, { proofUploaded = false } = {}) {
  const status = order?.status
  if (!order || !status || status === 'aprobado' || TICKET_PASS_CLOSED_STATUSES.has(status)) {
    return null
  }

  const manual = order.paymentMethod === 'manual' || order.paymentMethod === 'transferencia'
  const needsProof = manual && order.manualPaymentChannel !== 'cash_pitbull'

  let keys
  let currentKey
  if (needsProof) {
    keys = ['created', 'proof', 'review', 'ready']
    const proofSent = Boolean(
      proofUploaded ||
      order.paymentProofUploadedAt ||
      order.paymentProofPath ||
      status === 'validacion_manual',
    )
    currentKey = proofSent ? 'review' : 'proof'
  } else {
    keys = ['created', 'pay', 'ready']
    currentKey = 'pay'
  }

  const currentIndex = keys.indexOf(currentKey)
  return {
    currentKey,
    steps: keys.map((key, index) => ({
      key,
      state: index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'todo',
    })),
  }
}
