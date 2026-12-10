import { looksLikeSignedTicketCredential } from '../../shared/ticketCredential.js'
import {
  createVerificationKeyRegistry,
  verifyCheckinManifest,
  verifyTicketCredential,
} from '../../shared/ticketCredentialVerifier.js'

/**
 * signedTicketOffline.js — PLU ARG
 *
 * Qué puede decir un puesto SIN SEÑAL ante un QR firmado ("PT1:"). Es una
 * función pura sobre lo que el dispositivo ya tiene: el registro de claves
 * públicas y el último manifiesto firmado que aceptó. No acredita nada: la
 * cola offline y `staff_check_in_ticket` siguen siendo quienes registran el
 * ingreso.
 *
 * Cada respuesta separa lo que se sabe:
 *
 *   signatureValid    la credencial la emitió PLU y no se alteró
 *   statusKnown       la entrada figura en el manifiesto (estado a la hora
 *                     de la última sincronización, `statusAsOf`)
 *   eligible          según ese estado: pagada, vigente, no reemplazada
 *   identityChecked   siempre false: el titular lo coteja el operador
 *   localAdmission    siempre false acá: lo pone la cola al encolar
 *   globalConfirmed   siempre false offline: sólo la base lo confirma
 *
 * Una firma válida NUNCA alcanza para admitir: una entrada vendida después
 * de la última sincronización da `signed_unknown` (a revisión), no verde.
 */

export const SIGNED_OFFLINE_STATE = Object.freeze({
  INVALID: 'invalid',
  SIGNED_UNKNOWN: 'signed_unknown',
  SUPERSEDED: 'superseded',
  NOT_ELIGIBLE: 'not_eligible',
  ALREADY_IN: 'already_in',
  ELIGIBLE: 'eligible',
})

/**
 * Registro a partir de lo que bajó el puesto (`GET /api/ticket-credentials/keys`).
 * Tira si la lista trae algo que no es una clave pública Ed25519 válida.
 */
export function registryFromKeySet(keySet) {
  return createVerificationKeyRegistry(keySet?.keys ?? [], {
    issuer: keySet?.issuer,
    environment: keySet?.environment,
  })
}

/**
 * Verifica la lista recién bajada antes de reemplazar la guardada.
 * `previous` es `{ sequence, revision }` del último manifiesto aceptado.
 */
export async function acceptSignedManifest(response, { registry, eventSlug, previous, now = new Date() }) {
  if (!response || typeof response !== 'object') return { ok: false, reason: 'malformed' }
  const { manifestSignature, ...body } = response
  const result = await verifyCheckinManifest(body, manifestSignature, {
    registry,
    expectedEventSlug: eventSlug,
    now,
    lastAcceptedSequence: previous?.sequence,
    lastAcceptedRevision: previous?.revision,
  })
  if (!result.ok) return result
  return {
    ok: true,
    reason: null,
    body,
    accepted: { sequence: Number(result.header.sequence), revision: result.header.revision ?? null },
    statusAsOf: result.header.issuedAt,
    expiresAt: result.header.expiresAt,
  }
}

/** Índice por ticketId de las entradas del manifiesto (una vez por lista). */
export function indexManifestTickets(tickets) {
  const index = new Map()
  for (const row of tickets ?? []) {
    if (row?.ticketId) index.set(String(row.ticketId).toLowerCase(), row)
  }
  return index
}

function answer(state, extra) {
  return {
    state,
    signatureValid: false,
    statusKnown: false,
    eligible: false,
    identityChecked: false,
    localAdmission: false,
    globalConfirmed: false,
    entry: null,
    reason: null,
    ...extra,
  }
}

// Sin dato (lista vieja) no se niega acá: decide el resto del puesto como hasta hoy.
const ELIGIBLE_VALIDITY = new Set([undefined, null, 'valid'])

/**
 * @param {string} code texto escaneado
 * @param {{ registry: object, eventId: string, manifestIndex: Map<string, object>|null,
 *   statusAsOf?: string|null, now?: Date }} context
 */
export async function evaluateSignedTicketOffline(code, context) {
  if (!looksLikeSignedTicketCredential(code)) {
    return answer(SIGNED_OFFLINE_STATE.INVALID, { reason: 'not_signed_credential' })
  }
  const { registry, eventId, manifestIndex = null, statusAsOf = null, now = new Date() } = context ?? {}
  const verification = await verifyTicketCredential(code, { registry, expectedEventId: eventId, now })
  if (!verification.ok) {
    return answer(SIGNED_OFFLINE_STATE.INVALID, {
      reason: verification.reason,
      signatureValid: verification.signatureValid,
    })
  }

  const { claims } = verification
  const signed = { signatureValid: true, claims, statusAsOf }
  const entry = manifestIndex?.get(claims.ticketId) ?? null
  if (!entry) {
    // Auténtica pero desconocida para este dispositivo: vendida o reemitida
    // después de la última lista. No se admite sin señal.
    return answer(SIGNED_OFFLINE_STATE.SIGNED_UNKNOWN, { ...signed, reason: 'not_in_manifest' })
  }
  const known = { ...signed, statusKnown: true, entry }
  const current = Number(entry.credentialGeneration ?? 0)
  // Más vieja que la lista: la reemplazó una reemisión (la captura de antes).
  // Más nueva: la reemitieron DESPUÉS de bajar la lista, y es la que vale; el
  // teléfono todavía no la conoce, igual que una entrada vendida después.
  if (claims.generation < current) {
    return answer(SIGNED_OFFLINE_STATE.SUPERSEDED, { ...known, reason: 'superseded' })
  }
  if (claims.generation > current) {
    return answer(SIGNED_OFFLINE_STATE.SIGNED_UNKNOWN, { ...signed, reason: 'reissued_after_manifest' })
  }
  if (entry.status !== 'pagada') {
    return answer(SIGNED_OFFLINE_STATE.NOT_ELIGIBLE, { ...known, reason: `status_${entry.status ?? 'unknown'}` })
  }
  if (!ELIGIBLE_VALIDITY.has(entry.validityStatus)) {
    return answer(SIGNED_OFFLINE_STATE.NOT_ELIGIBLE, { ...known, reason: `validity_${entry.validityStatus}` })
  }
  if (entry.checkedInAt) {
    return answer(SIGNED_OFFLINE_STATE.ALREADY_IN, { ...known, reason: 'checked_in' })
  }
  return answer(SIGNED_OFFLINE_STATE.ELIGIBLE, { ...known, eligible: true })
}
