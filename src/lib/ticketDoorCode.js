/**
 * Lo que quien compró una entrada sin pagar todavía (efectivo en el lugar o
 * transferencia) le muestra a Seguridad en la puerta: un código corto que
 * «Aprobar QRs» encuentra en un toque (12/12, Pitbull: 51 compras esperando y
 * nadie sabía cómo encontrarlas en la puerta).
 *
 * «Aprobar QRs» busca la compra por el final de su referencia (6 o más
 * caracteres, sin guiones ni mayúsculas que importen). Un texto de sólo
 * números lo toma como DNI, así que el código corto siempre lleva una letra.
 */
const MIN_CODE = 6
const PENDING = new Set(['pendiente', 'creado'])
// Sólo los medios que «Aprobar QRs» lista (listDoorQueue): Wise no entra en la
// fila ni en door-enable, y un código que la puerta no encuentra es peor que
// ninguno.
const TRANSFER_CHANNELS = new Set(['bank_transfer'])

export function doorShortCode(reference) {
  const compact = String(reference ?? '')
    .toUpperCase()
    .replace(/^TORD-?/, '')
    .replace(/[^A-Z0-9]/g, '')
  if (compact.length < MIN_CODE) return ''
  for (let length = MIN_CODE; length <= compact.length; length += 1) {
    const tail = compact.slice(-length)
    if (/[A-Z]/.test(tail)) return tail
  }
  // Toda de números: con el prefijo la puerta la busca como referencia, no DNI.
  return `TORD${compact}`
}

/**
 * `{ kind, code, reference, amount, currency }` para una compra que se
 * resuelve en la puerta, o null. `kind`: `cash` (paga ahí) o `proof`
 * (transferencia con foto). Sin foto no hay código: lo que tiene que hacer es
 * subirla, y dos indicaciones a la vez confunden.
 */
export function ticketDoorCode(order, { proofUploaded = false } = {}) {
  if (!order || !PENDING.has(order.status)) return null
  const channel = order.manualPaymentChannel
  const kind =
    channel === 'cash_pitbull'
      ? 'cash'
      : TRANSFER_CHANNELS.has(channel) && (order.paymentProofUploadedAt || proofUploaded)
        ? 'proof'
        : null
  const code = doorShortCode(order.reference)
  if (!kind || !code) return null
  return {
    kind,
    code,
    reference: order.reference,
    amount: order.amount ?? null,
    currency: order.currency ?? null,
  }
}
