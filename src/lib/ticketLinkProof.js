const LINK_PROOF_CHANNELS = new Set(['bank_transfer', 'wise_transfer'])

/**
 * ¿La compra que abrió el link del mail espera la foto de la transferencia?
 * Mismo criterio que el servidor (`requireBuyerLinkOrder` en tickets.js): sólo
 * con la firma del link, una transferencia abierta y sin comprobante todavía.
 */
export function needsProofByLink(order, openKey) {
  return Boolean(
    openKey &&
      order &&
      ['creado', 'pendiente'].includes(order.status) &&
      LINK_PROOF_CHANNELS.has(order.manualPaymentChannel) &&
      !order.paymentProofUploadedAt,
  )
}
