/**
 * paymentValidationService.js — PLU ARG
 *
 * Reglas de "¿esta orden se puede validar y con qué evidencia?", en un solo
 * lugar.
 *
 * Antes cada pantalla las reimplementaba: Finanzas exigía comprobante abierto,
 * la ficha del atleta aprobaba a ciegas y la cola del dashboard armaba su
 * propio objeto de revisión dentro de `buildPendingActions`. Tres criterios
 * distintos sobre la misma acción — acreditar plata — con el agravante de que
 * el más laxo era el que no mostraba el comprobante.
 *
 * Acá viven la elegibilidad y el mapeo a la forma que consume
 * `PaymentValidationDialog`. El backend sigue siendo la última palabra:
 * `approve_athlete_payment_order` rechaza Mercado Pago y sólo admite órdenes
 * manuales abiertas (ver docs/BUSINESS_RULES.md,
 * "Finanzas puede aprobar solamente métodos manuales"). Esto evita ofrecer una
 * acción que la base va a negar, no la reemplaza.
 * `approve_athlete_payment_order` rechaza Mercado Pago, exige comprobante en
 * transferencia (salvo override auditado) y sólo admite órdenes abiertas
 * (ver docs/BUSINESS_RULES.md). Esto evita ofrecer una acción que la base va
 * a negar, no la reemplaza.
 */

/** Único método que Finanzas puede acreditar a mano. */
export const MANUAL_PAYMENT_METHOD = 'manual_link'

/** Efectivo en sede: se cobra en la puerta y no deja archivo adjunto. */
export const CASH_PAYMENT_CHANNEL = 'cash_pitbull'

/** Motivo mínimo para acreditar transferencia/Wise sin comprobante. */
export const PROOF_OVERRIDE_REASON_MIN_LENGTH = 8

/** Estados que todavía esperan una decisión operativa. */
export const OPEN_ORDER_STATUSES = Object.freeze(['pendiente', 'validacion_manual'])

/**
 * Estados en los que el comprobante ya no es lo que hay que revisar y puede darse
 * de baja (a la papelera). Espejo de `proof_trash` en la base, que es quien manda.
 */
export const PROOF_TRASHABLE_STATUSES = Object.freeze(['aprobado', 'rechazado'])

function channelOf(order) {
  return order?.manualPaymentChannel ?? order?.manual_payment_channel ?? 'bank_transfer'
}

function proofPathOf(order) {
  const raw = order?.paymentProofPath ?? order?.payment_proof_path ?? null
  return typeof raw === 'string' ? raw.trim() || null : raw
}

export function isOpenOrder(order) {
  return OPEN_ORDER_STATUSES.includes(order?.status)
}

export function isManualOrder(order) {
  return order?.method === MANUAL_PAYMENT_METHOD
}

export function isCashOrder(order) {
  return isManualOrder(order) && channelOf(order) === CASH_PAYMENT_CHANNEL
}

export function hasPaymentProof(order) {
  return Boolean(proofPathOf(order))
}

/**
 * Qué decirle al operador sobre el comprobante de una orden, para mostrarlo en
 * cada fila sin abrir nada. `kind`:
 * - `none`: no hay orden (inscripción sin cobro asociado).
 * - `provider`: Mercado Pago, que no genera archivo — la plata la confirma el webhook.
 * - `cash`: efectivo en sede, que se cobra en la puerta sin adjunto.
 * - `attached`: transferencia con archivo; `uploadedAt` dice cuándo lo subió.
 * - `archived`: tuvo archivo y la retención automática lo eliminó de Storage.
 * - `missing`: transferencia sin archivo. `needsAttention` marca el caso que de
 *   verdad frena una decisión (orden abierta); en una cerrada es solo un dato.
 * `channel` distingue transferencia bancaria de Wise.
 */
export function describePaymentProof(order) {
  if (!order) return { kind: 'none' }
  if (!isManualOrder(order)) return { kind: 'provider' }
  const channel = channelOf(order)
  if (channel === CASH_PAYMENT_CHANNEL) return { kind: 'cash', channel }
  const uploadedAt = order.paymentProofUploadedAt ?? order.payment_proof_uploaded_at ?? null
  if (hasPaymentProof(order)) return { kind: 'attached', channel, uploadedAt }
  const purgedAt = order.paymentProofPurgedAt ?? order.payment_proof_purged_at ?? null
  if (purgedAt) return { kind: 'archived', channel, purgedAt }
  return { kind: 'missing', channel, needsAttention: isOpenOrder(order) }
}

/**
 * Órdenes que necesitan evidencia para otros flujos operativos, como el
 * check-in. La aprobación administrativa tiene una regla distinta: Finanzas
 * puede decidir también sobre una transferencia sin archivo.
 * Transferencia/Wise abierta sin archivo: se puede validar, pero el diálogo
 * exige motivo de override (la RPC lo vuelve a chequear).
 */
export function requiresProofOverride(order) {
  return isManualOrder(order) && isOpenOrder(order) && !isCashOrder(order) && !hasPaymentProof(order)
}

export function isProofOverrideReasonValid(reason) {
  return typeof reason === 'string' && reason.trim().length >= PROOF_OVERRIDE_REASON_MIN_LENGTH
}

/**
 * Órdenes que el botón de validar puede tocar. Efectivo sin archivo (cobro
 * presencial), transferencia con comprobante, o transferencia sin archivo
 * vía override de staff con motivo auditado.
 */
export function canValidateManualOrder(order) {
  if (!isManualOrder(order) || !isOpenOrder(order)) return false
  return isCashOrder(order) || hasPaymentProof(order) || requiresProofOverride(order)
}

/**
 * Ordenes manuales abiertas que Finanzas puede aprobar. La falta de archivo
 * no bloquea la decision humana; el backend registra la aprobacion y su actor.
 */
export function canApproveManualOrder(order) {
  return isManualOrder(order) && isOpenOrder(order)
}

/**
 * Órdenes que el flujo normal de validación ya no puede tocar pero todavía
 * tienen arreglo: un cobro de Mercado Pago que quedó rechazado o cancelado, o
 * una transferencia rechazada cuyo dinero terminó entrando igual. Son las
 * candidatas a acreditación manual — mismo criterio en Finanzas, Inscripciones
 * y Afiliaciones, para no ofrecer el botón donde el backend lo va a negar.
 */
export function canForceSettleOrder(order) {
  if (!order || order.status === 'aprobado') return false
  return order.method === 'mercado_pago' || order.status === 'rechazado'
}

/**
 * Filas de Cobros que se pueden dar de baja: todo lo que no se cobró. Espejo de
 * `staff_delete_athlete_payment_order`, que es quien manda (además rechaza las
 * órdenes con movimientos en el libro de pagos, que acá no se ven).
 */
export function canDeleteAthleteOrder(order) {
  if (!order) return false
  if (order.status === 'aprobado' || order.status === 'reembolsado') return false
  if (hasPaymentProof(order)) return false
  const declaredAt = order.manualPaymentDeclaredAt ?? order.manual_payment_declared_at ?? null
  if (declaredAt && (isOpenOrder(order) || order.status === 'creado')) return false
  const entitlementsAt = order.financedEntitlementsAt ?? order.financed_entitlements_at ?? null
  const revokedAt =
    order.financedEntitlementsRevokedAt ?? order.financed_entitlements_revoked_at ?? null
  if (entitlementsAt && !revokedAt) return false
  return true
}

/**
 * Con el interruptor de validación del concepto apagado no se acredita ni se
 * rechaza esa orden. El combo pesa en los dos: acredita afiliación e
 * inscripción en la misma transacción, así que alcanza uno congelado.
 */
export function canValidateConcept(concept, validationEnabled = {}) {
  if (concept === 'combo') {
    return validationEnabled.membership !== false && validationEnabled.registration !== false
  }
  return validationEnabled[concept] !== false
}

/**
 * Orden manual abierta de una inscripción. Es lo que habilita cobrar en la
 * puerta: la fila de check-in conoce su inscripción, no su orden.
 */
export function findOpenManualOrderForRegistration(payments = [], registration) {
  const orderId = registration?.paymentOrderId ?? registration?.payment_order_id ?? null
  if (!orderId) return null
  const order = payments.find((item) => item.id === orderId) ?? null
  return order && canValidateManualOrder(order) ? order : null
}

/**
 * Forma que consume `PaymentValidationDialog`. `subject`, `documentId` y
 * `detail` son lo que el operador cruza contra el comprobante antes de decidir;
 * el resto es la decisión previa, para no revalidar a ciegas algo ya rechazado.
 */
export function buildPaymentValidationItem(
  order,
  { athlete = null, detail = null, meta = null, mode = 'validate' } = {},
) {
  if (!order) return null
  return {
    mode,
    type: 'payment',
    paymentId: order.id,
    status: order.status ?? null,
    concept: order.concept ?? order.conceptType ?? null,
    // Solo la aprobacion normal de una orden manual de atleta puede omitir el
    // archivo. El modo settle conserva su propia guarda.
    allowApprovalWithoutProof: isManualOrder(order),
    hasProof: hasPaymentProof(order),
    cashAtPitbull: isCashOrder(order),
    requiresProofOverride: requiresProofOverride(order),
    paymentProofPath: proofPathOf(order),
    paymentProofUploadedAt:
      order.paymentProofUploadedAt ?? order.payment_proof_uploaded_at ?? null,
    subject: athlete?.fullName ?? athlete?.full_name ?? '—',
    documentId: athlete?.documentId ?? athlete?.document_id ?? null,
    detail,
    meta,
    notes: order.notes ?? null,
    rejectedBy: order.rejectedBy ?? order.rejected_by ?? null,
    rejectionReason: order.rejectionReason ?? order.rejection_reason ?? null,
    rejectedAt: order.rejectedAt ?? order.rejected_at ?? null,
    // El diálogo necesita saber si rechazar esta orden revoca una afiliación
    // o inscripción ya habilitada por financiamiento, para avisarlo antes de
    // confirmar (no después).
    financingAllowed: order.financingAllowed === true || order.financing_allowed === true,
    financedEntitlementsAt: order.financedEntitlementsAt ?? order.financed_entitlements_at ?? null,
    financedPaymentDueAt:
      order.financedPaymentDueAt ?? order.financed_payment_due_at ?? null,
  }
}
