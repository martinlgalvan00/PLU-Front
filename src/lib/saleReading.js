/**
 * saleReading.js — PLU ARG
 *
 * Lectura de una venta para quien administra. El estado guardado no se toca:
 * la fila dice una de cuatro palabras y el detalle (canal, motivo, comprobante)
 * explica cuál fue el caso.
 *
 * Confirmada: el derecho ya está otorgado.
 * Observada: hay que mirarla (comprobante o inscripción marcada).
 * Pendiente: la orden existe y todavía falta el pago.
 * Baja: se cerró. No libera el pago por sí sola.
 */

const CONFIRMED = new Set(['confirmada', 'pagada', 'acreditada', 'aprobado', 'acreditado'])
const OBSERVED = new Set(['observada', 'validacion_manual', 'en_revision', 'revision_pendiente'])
const PENDING = new Set([
  'pendiente_pago',
  'pendiente',
  'creado',
  'esperando_comprobante',
  'esperando_pago',
  'esperando_pago_en_sede',
  'procesando',
])
const CLOSED = new Set([
  'cancelada',
  'cancelado',
  'rechazado',
  'reembolsada',
  'reembolsado',
])

const TONE = {
  confirmed: 'success',
  observed: 'warning',
  pending: 'warning',
  closed: 'danger',
}

/**
 * @param {string | null | undefined} status
 * @returns {'confirmed' | 'observed' | 'pending' | 'closed' | null}
 */
export function saleReading(status) {
  const value = String(status ?? '').toLowerCase()
  if (CONFIRMED.has(value)) return 'confirmed'
  if (OBSERVED.has(value)) return 'observed'
  if (PENDING.has(value)) return 'pending'
  if (CLOSED.has(value)) return 'closed'
  return null
}

export function saleReadingTone(reading) {
  return TONE[reading] ?? 'neutral'
}
