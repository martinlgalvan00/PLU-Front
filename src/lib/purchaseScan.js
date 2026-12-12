/**
 * QR de compra: lo muestra quien compró con efectivo o transferencia y
 * todavía no tiene su entrada. Solo identifica la compra para que seguridad
 * la abra en «Aprobar QRs» sin tipear: lleva la referencia (sin datos
 * personales) y no aprueba ni abre la puerta por sí mismo.
 *
 * El prefijo es obligatorio: así nada que el puesto lea como entrada, DNI o
 * código de puerta se confunde con una compra.
 */
const PREFIX = 'PLUCOMPRA:'

/** Referencia como la guarda la base: `TORD-` y hex en minúscula. Tope de largo. */
const REFERENCE = /^TORD-([0-9a-f]{8,32})$/i

/** @param {string | null | undefined} reference */
export function buildPurchaseScan(reference) {
  return reference ? `${PREFIX}${reference}` : ''
}

/**
 * @param {unknown} text lo que leyó la cámara o se tipeó
 * @returns {{ reference: string } | null}
 */
export function parsePurchaseScan(text) {
  if (typeof text !== 'string') return null
  const cleaned = text.trim()
  if (cleaned.slice(0, PREFIX.length).toUpperCase() !== PREFIX) return null
  const match = REFERENCE.exec(cleaned.slice(PREFIX.length))
  return match ? { reference: `TORD-${match[1].toLowerCase()}` } : null
}
