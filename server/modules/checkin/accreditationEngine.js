import { HttpError } from '../../lib/errors.js'

/**
 * Motor de acreditación (fase 03): el contrato de resultado y la llamada a
 * `staff_accredit`, la RPC que reserva la clave de idempotencia, corre el
 * ingreso y guarda el veredicto en una sola transacción.
 *
 * La base es la fuente de verdad: este módulo no guarda estado, no tiene
 * caché ni locks propios. Cualquier instancia del backend llega al mismo
 * resultado porque la unicidad vive en dos índices únicos de la base
 * (ingreso por ventana y clave de operación). Ver docs/ACCREDITATION_ENGINE.md.
 */

export const ACCREDITATION_OUTCOMES = Object.freeze({
  ACCEPTED: 'ACCEPTED',
  ALREADY_CHECKED_IN: 'ALREADY_CHECKED_IN',
  INVALID_SIGNATURE: 'INVALID_SIGNATURE',
  INVALID_TICKET: 'INVALID_TICKET',
  WRONG_EVENT: 'WRONG_EVENT',
  REVOKED: 'REVOKED',
  CANCELLED: 'CANCELLED',
  NOT_ELIGIBLE: 'NOT_ELIGIBLE',
  WRONG_GATE: 'WRONG_GATE',
  OPERATOR_UNAUTHORIZED: 'OPERATOR_UNAUTHORIZED',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  OPERATION_PENDING: 'OPERATION_PENDING',
  TEMPORARY_FAILURE: 'TEMPORARY_FAILURE',
  UNKNOWN_OUTCOME: 'UNKNOWN_OUTCOME',
})

const O = ACCREDITATION_OUTCOMES

/** Veredictos de negocio: definitivos para esa clave, se guardan y se repiten. */
export const BUSINESS_OUTCOMES = new Set([
  O.ACCEPTED,
  O.ALREADY_CHECKED_IN,
  O.INVALID_SIGNATURE,
  O.INVALID_TICKET,
  O.WRONG_EVENT,
  O.REVOKED,
  O.CANCELLED,
  O.NOT_ELIGIBLE,
  O.WRONG_GATE,
  O.OPERATOR_UNAUTHORIZED,
])

/**
 * Técnicos: no dicen nada de la credencial. Un timeout nunca es "inválida".
 * El cliente reintenta con la MISMA clave; si el primer intento commiteó, el
 * reintento devuelve ese resultado (replayed) y no un segundo ingreso.
 */
export const RETRYABLE_OUTCOMES = new Set([
  O.OPERATION_PENDING,
  O.TEMPORARY_FAILURE,
  O.UNKNOWN_OUTCOME,
])

export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/

const DEFAULT_TIMEOUT_MS = 6_000

/**
 * Interruptor operativo, apagado por defecto: el motor necesita la migración
 * 20280103100000 en la base. Se enciende con ACCREDITATION_ENGINE=on después
 * de aplicarla; apagarlo vuelve al camino previo sin tocar la base.
 */
export function accreditationEngineEnabled(env = process.env) {
  return String(env?.ACCREDITATION_ENGINE ?? '').trim().toLowerCase() === 'on'
}

/** La base no tiene staff_accredit (migración sin aplicar): no se ejecutó nada. */
export function isEngineMissing(verdict) {
  return verdict?.technicalCode === 'PGRST202' || verdict?.technicalCode === '42883'
}

/**
 * Lee la clave del header `Idempotency-Key`. Sin header devuelve null (el
 * cliente viejo sigue por el camino previo); un header mal formado es un 400:
 * aceptarlo en silencio dejaría al cliente creyendo que reintenta seguro.
 */
export function readIdempotencyKey(req) {
  const raw = req?.get?.('Idempotency-Key') ?? req?.headers?.['idempotency-key']
  if (raw == null || raw === '') return null
  const key = String(raw).trim()
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw new HttpError(400, 'La clave de idempotencia es inválida.', { code: 'idempotency_key_invalid' })
  }
  return key
}

// Errores que la base levanta DURANTE la función, antes de cualquier commit:
// la transacción se deshizo y no quedó nada escrito. Lista blanca a
// propósito: una caída de conexión (clase 08) o un backend terminado (57P*)
// puede llegar después del COMMIT, y ahí no se sabe.
const ROLLED_BACK_CODES = new Set([
  '55P03', // lock_not_available (lock_timeout)
  '57014', // query_canceled (statement_timeout)
  '40001', // serialization_failure
  '40P01', // deadlock_detected
  '53000', '53100', '53200', '53300', '53400', // recursos insuficientes al empezar
  'PGRST000', // no se pudo conectar a la base
  'PGRST003', // timeout esperando una conexión del pool
])

/**
 * Clasifica una respuesta fallida de PostgREST.
 * - Un código que sólo se produce antes del commit -> TEMPORARY_FAILURE.
 * - Cualquier otra cosa (red, timeout propio, conexión cortada, 5xx de un
 *   intermediario): el commit pudo haber pasado -> UNKNOWN_OUTCOME.
 * En los dos casos el cliente reintenta con la misma clave sin riesgo.
 */
export function classifyRpcFailure({ error }) {
  const code = error?.code ? String(error.code) : ''
  if (code === 'PLU01') return { outcome: null, badRequest: true, code }
  if (ROLLED_BACK_CODES.has(code)) return { outcome: O.TEMPORARY_FAILURE, code }
  return { outcome: O.UNKNOWN_OUTCOME, code: code || null }
}

function withTimeout(builder, timeoutMs) {
  if (!timeoutMs || typeof builder?.abortSignal !== 'function') return builder
  return builder.abortSignal(AbortSignal.timeout(timeoutMs))
}

/**
 * Acredita una credencial. Nunca tira por fallas técnicas: devuelve un
 * veredicto (TEMPORARY_FAILURE / UNKNOWN_OUTCOME) para que la ruta responda
 * con un contrato explícito. Sólo tira 400 ante un pedido mal formado.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase cliente service_role
 * @param {{
 *   eventId: string, actorId: string, deviceId?: string|null, idempotencyKey: string,
 *   kind: 'ticket'|'registration', qrToken?: string|null, registrationId?: string|null,
 *   gate?: string|null, actorLabel?: string|null, zoneScope?: string|null,
 *   force?: string|null, reason?: string|null, expectedGeneration?: number|null,
 *   fingerprint?: Record<string, unknown>,
 * }} input
 */
export async function accredit(supabase, input, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (!supabase) return { outcome: O.TEMPORARY_FAILURE, retryable: true, technicalCode: 'no_database' }
  let response
  try {
    response = await withTimeout(
      supabase.rpc('staff_accredit', {
        p_event_id: input.eventId,
        p_actor_id: input.actorId,
        p_device_id: input.deviceId ?? null,
        p_idempotency_key: input.idempotencyKey,
        p_kind: input.kind,
        p_qr_token: input.kind === 'ticket' ? input.qrToken : null,
        p_registration_id: input.kind === 'registration' ? input.registrationId : null,
        p_gate: input.gate ?? null,
        p_actor_label: input.actorLabel ?? null,
        p_zone_scope: input.zoneScope ?? null,
        p_force: input.force ?? null,
        p_reason: input.reason ?? null,
        p_expected_generation: input.expectedGeneration ?? null,
        p_fingerprint: input.fingerprint ?? {},
      }),
      timeoutMs,
    )
  } catch {
    // Abort o red caída antes de la respuesta: no sabemos si commiteó.
    return unknownOutcome(input.idempotencyKey, 'transport')
  }
  if (response?.error) {
    const failure = classifyRpcFailure(response)
    if (failure.badRequest) {
      throw new HttpError(400, response.error.message || 'Pedido de acreditación inválido.', {
        code: failure.code,
      })
    }
    return {
      outcome: failure.outcome,
      idempotencyKey: input.idempotencyKey,
      retryable: true,
      technicalCode: failure.code,
    }
  }
  const verdict = response?.data
  if (!verdict || typeof verdict.outcome !== 'string') {
    return unknownOutcome(input.idempotencyKey, 'empty_response')
  }
  return { ...verdict, retryable: RETRYABLE_OUTCOMES.has(verdict.outcome) }
}

function unknownOutcome(idempotencyKey, technicalCode) {
  return { outcome: O.UNKNOWN_OUTCOME, idempotencyKey, retryable: true, technicalCode }
}

/** El resultado guardado de una operación, o null si no existe (o no terminó). */
export async function getAccreditationOperation(
  supabase,
  { eventId, actorId, deviceId, idempotencyKey },
  { timeoutMs = DEFAULT_TIMEOUT_MS } = {},
) {
  const { data, error } = await withTimeout(
    supabase.rpc('staff_get_checkin_operation', {
      p_event_id: eventId,
      p_actor_id: actorId,
      p_device_id: deviceId ?? null,
      p_idempotency_key: idempotencyKey,
    }),
    timeoutMs,
  )
  if (error) {
    throw new HttpError(503, 'No se pudo consultar la operación.', { code: 'temporary_failure' })
  }
  return data ?? null
}

/** Lo que viaja al cliente: sin el resultado completo de la RPC (titular). */
export function publicVerdict(verdict) {
  return {
    outcome: verdict.outcome,
    operationId: verdict.operationId ?? null,
    idempotencyKey: verdict.idempotencyKey ?? null,
    replayed: Boolean(verdict.replayed),
    retryable: RETRYABLE_OUTCOMES.has(verdict.outcome),
    errorCode: verdict.errorCode ?? null,
    completedAt: verdict.completedAt ?? null,
    checkIn: verdict.checkIn ?? null,
  }
}

const FALLBACK_MESSAGES = {
  [O.ALREADY_CHECKED_IN]: 'Esta credencial ya ingresó.',
  [O.INVALID_TICKET]: 'Credencial no encontrada.',
  [O.WRONG_EVENT]: 'Esta credencial es de otro evento.',
  [O.REVOKED]: 'Esta credencial fue reemitida: pedí el QR vigente.',
  [O.CANCELLED]: 'Esta credencial está cancelada.',
  [O.NOT_ELIGIBLE]: 'Esta credencial no habilita el ingreso ahora.',
  [O.WRONG_GATE]: 'La credencial no habilita esta zona.',
  [O.IDEMPOTENCY_CONFLICT]: 'Esta clave ya se usó para otro pedido.',
  [O.OPERATION_PENDING]: 'La operación sigue en curso. Reintentá en un momento.',
  [O.TEMPORARY_FAILURE]: 'No se pudo confirmar el ingreso. Reintentá: no se registró nada.',
  [O.UNKNOWN_OUTCOME]: 'No sabemos si el ingreso quedó registrado. Reintentá: no se duplica.',
}

/**
 * Convierte un veredicto que no es ACCEPTED en el error HTTP que la puerta ya
 * entiende (mismos status y códigos PLU que el camino previo), con el
 * veredicto canónico adjunto en `details.accreditation`.
 */
export function verdictToHttpError(verdict) {
  const accreditation = publicVerdict(verdict)
  const message = verdict.message || FALLBACK_MESSAGES[verdict.outcome] || 'No se pudo acreditar.'
  const details = (code) => ({ code, accreditation })
  switch (verdict.outcome) {
    case O.ALREADY_CHECKED_IN:
      return new HttpError(409, message, details('PLU06'))
    case O.INVALID_TICKET:
      return new HttpError(404, message, details('PLU02'))
    case O.WRONG_EVENT:
      return new HttpError(403, message, details('event_scope'))
    case O.REVOKED:
      return new HttpError(409, message, details('credential_reissued'))
    case O.CANCELLED:
    case O.NOT_ELIGIBLE:
    case O.WRONG_GATE:
      return new HttpError(409, message, details(verdict.errorCode ?? 'PLU05'))
    case O.IDEMPOTENCY_CONFLICT:
      return new HttpError(409, message, details('idempotency_conflict'))
    case O.OPERATION_PENDING:
      return new HttpError(409, message, details('operation_pending'))
    case O.TEMPORARY_FAILURE:
      return new HttpError(503, message, details('temporary_failure'))
    default:
      return new HttpError(503, FALLBACK_MESSAGES[O.UNKNOWN_OUTCOME], details('unknown_outcome'))
  }
}
