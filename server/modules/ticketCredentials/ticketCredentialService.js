import { HttpError } from '../../lib/errors.js'
import { logger } from '../../lib/logger.js'
import {
  encodeTicketCredential,
  looksLikeSignedTicketCredential,
  serializeTicketClaims,
  ticketSigningInput,
} from '../../../shared/ticketCredential.js'
import {
  MANIFEST_TYPE,
  MANIFEST_VERSION,
  bytesToBase64Url,
  manifestBodyDigest,
  manifestHeaderBytes,
  verifyTicketCredential,
} from '../../../shared/ticketCredentialVerifier.js'

/**
 * ticketCredentialService.js — PLU ARG
 *
 * Emisión (TicketCredentialIssuer), resolución online
 * (TicketCredentialVerifier + LegacyTicketCompatibility del lado servidor) y
 * firma de manifiestos (OfflineManifestService).
 *
 * La regla de compatibilidad, en una línea: una credencial firmada resuelve
 * al MISMO `tickets.qr_token` que el QR viejo de esa entrada, y desde ahí
 * sigue el camino de siempre hasta `staff_check_in_ticket`. Los dos QR
 * comparten fila, lock y el índice único de ingresos: no hay forma de entrar
 * dos veces mostrando uno y después el otro.
 */

/** Margen después del fin del evento: la vigencia criptográfica es un techo, no la regla del día. */
export const CREDENTIAL_GRACE_SECONDS = 30 * 24 * 60 * 60
/** Sin fechas conocidas, el techo es generoso: la vigencia real la decide la base. */
export const CREDENTIAL_FALLBACK_LIFETIME_SECONDS = 400 * 24 * 60 * 60
export const MANIFEST_TTL_SECONDS = 48 * 60 * 60

function toSeconds(value) {
  if (!value) return null
  const ms = value instanceof Date ? value.getTime() : Date.parse(value)
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null
}

/**
 * Ventana criptográfica de la credencial.
 *
 *   notBefore = alta de la entrada (antes de eso no existía)
 *   expiresAt = el fin más tardío conocido (evento o vigencia de la entrada)
 *               + 30 días
 *
 * Es deliberadamente ancha: el día, la jornada y la excepción de acceso los
 * sigue decidiendo `staff_check_in_ticket`. Una ventana corta haría que un QR
 * impreso deje de valer si el evento se corre unos días; con 30 días de
 * margen eso sólo pasa con una reprogramación larga, y ahí se reemite.
 */
export function ticketCredentialWindow({ createdAt, eventEndsAt, validUntil }) {
  const notBefore = toSeconds(createdAt)
  if (notBefore === null) return null
  const ends = [toSeconds(eventEndsAt), toSeconds(validUntil)].filter((value) => value !== null)
  const lastKnown = ends.length > 0 ? Math.max(...ends) : notBefore + CREDENTIAL_FALLBACK_LIFETIME_SECONDS
  const expiresAt = Math.max(lastKnown, notBefore) + CREDENTIAL_GRACE_SECONDS
  return { notBefore, expiresAt }
}

/**
 * Texto del QR firmado de una entrada, o null si no se puede emitir (sin
 * claves de emisión, sin datos). Nunca tira: si falla, la entrada sigue con
 * su QR de siempre y nadie se queda sin entrar por un problema de firma.
 *
 * Determinista: misma entrada, misma clave activa y mismas fechas => mismo
 * texto. Pedir el QR diez veces no cambia la imagen.
 *
 * @param {object} keys proveedor de `ticketSigningKeys.js`
 * @param {{ id: string, event_id: string, credential_generation?: number,
 *   created_at: string, event_ends_at?: string|null, valid_until?: string|null }} ticket
 */
export function issueTicketCredential(keys, ticket) {
  if (!keys?.canIssue || !ticket?.id || !ticket?.event_id) return null
  try {
    const window = ticketCredentialWindow({
      createdAt: ticket.created_at,
      eventEndsAt: ticket.event_ends_at,
      validUntil: ticket.valid_until,
    })
    if (!window) return null
    const body = serializeTicketClaims({
      kid: keys.activeKid,
      ticketId: String(ticket.id).toLowerCase(),
      eventId: String(ticket.event_id).toLowerCase(),
      generation: Number(ticket.credential_generation ?? 0),
      ...window,
    })
    return encodeTicketCredential(body, keys.sign(ticketSigningInput(body)))
  } catch (error) {
    logger.warn('ticket_credential.issue_failed', { ticketId: ticket.id, message: error?.message })
    return null
  }
}

const REJECTION_MESSAGES = {
  unknown_key: 'La firma de esta entrada no es de una clave autorizada.',
  key_revoked: 'Esta entrada fue firmada con una clave revocada. Buscala por DNI o código.',
  key_expired: 'La clave que firmó esta entrada ya no se acepta.',
  wrong_issuer: 'Esta entrada no la emitió PLU.',
  wrong_environment: 'Esta entrada es de otro entorno (prueba o desarrollo).',
  bad_signature: 'La firma de esta entrada no es válida: el QR fue alterado.',
  wrong_event: 'Esta entrada es de otro evento.',
  not_yet_valid: 'Esta entrada todavía no está vigente.',
  expired: 'La credencial de esta entrada venció.',
}

/**
 * Resuelve un QR firmado al `qr_token` de su entrada, o tira.
 *
 * Contrato de seguridad:
 *   - Si el texto se presenta como firmado ("PT<n>:"), se verifica y punto.
 *     Una firma inválida NUNCA cae al camino del QR viejo (anti-downgrade).
 *   - El ticketId firmado no es el qr_token: aunque se lo extraiga del QR, no
 *     sirve como QR viejo.
 *   - La generación firmada tiene que ser la actual de la entrada: al
 *     reemitir, las credenciales firmadas anteriores quedan revocadas.
 *   - El resultado identifica la entrada. Habilitación (pago, día, zona) y
 *     consumo (uso único) los sigue decidiendo `staff_check_in_ticket`.
 *
 * @param {{ keys: object, loadTicket: (ticketId: string) => Promise<object|null>,
 *   now?: () => Date }} deps
 */
export function createSignedTicketResolver({ keys, loadTicket, now = () => new Date() }) {
  return {
    isSigned: looksLikeSignedTicketCredential,

    async resolve(rawCode, { expectedEventId = null } = {}) {
      const registry = keys?.registry
      if (!registry) {
        throw new HttpError(503, 'La verificación de entradas firmadas no está disponible.', {
          code: 'TICKET_CREDENTIAL_UNAVAILABLE',
        })
      }
      const result = await verifyTicketCredential(rawCode, { registry, expectedEventId, now: now() })
      if (!result.ok) {
        logger.info('ticket_credential.rejected', {
          stage: result.stage,
          reason: result.reason,
          kid: result.kid ?? null,
        })
        throw new HttpError(400, REJECTION_MESSAGES[result.reason] ?? 'Credencial de entrada inválida.', {
          code: 'TICKET_CREDENTIAL_INVALID',
          reason: result.reason,
          stage: result.stage,
        })
      }
      const { claims } = result
      const ticket = await loadTicket(claims.ticketId)
      if (!ticket) throw new HttpError(404, 'Entrada no encontrada.')
      // La fila manda. Si la base dice otro evento, el QR no es de esta entrada.
      if (String(ticket.event_id).toLowerCase() !== claims.eventId) {
        throw new HttpError(400, REJECTION_MESSAGES.wrong_event, {
          code: 'TICKET_CREDENTIAL_INVALID',
          reason: 'wrong_event',
          stage: 'resolution',
        })
      }
      const current = Number(ticket.credential_generation ?? 0)
      if (claims.generation !== current) {
        throw new HttpError(409, 'Este QR fue reemplazado por uno nuevo. Pedile al titular el actual.', {
          code: 'TICKET_CREDENTIAL_SUPERSEDED',
          reason: claims.generation < current ? 'superseded' : 'generation_ahead',
        })
      }
      return {
        qrToken: String(ticket.qr_token),
        ticketId: claims.ticketId,
        eventId: claims.eventId,
        kid: claims.kid,
        generation: claims.generation,
      }
    },
  }
}

/**
 * Lectura mínima de la entrada para resolver un QR firmado. Si la columna
 * `credential_generation` todavía no existe (migración sin aplicar), lee sin
 * ella: sin la columna no pudo haber reemisiones, así que la generación es 0.
 */
export function supabaseSignedTicketLoader(client) {
  return async (ticketId) => {
    let result = await client
      .from('tickets')
      .select('id, event_id, qr_token, credential_generation')
      .eq('id', ticketId)
      .maybeSingle()
    if (result.error && /credential_generation/.test(String(result.error.message ?? ''))) {
      result = await client.from('tickets').select('id, event_id, qr_token').eq('id', ticketId).maybeSingle()
    }
    if (result.error) {
      throw new HttpError(500, 'No se pudo leer la entrada.', { code: 'TICKET_LOOKUP_FAILED' })
    }
    return result.data ?? null
  }
}

/**
 * Firma la lista offline de un evento (OfflineManifestService).
 *
 * Devuelve `{ header, kid, alg, signature }` para mandar como
 * `manifestSignature` junto a la lista, sin cambiar sus campos. El puesto
 * verifica la firma ANTES de usar la lista y rechaza una más vieja que la
 * última aceptada (`sequence`).
 *
 * `sequence` es el reloj del servidor en milisegundos: crece entre descargas.
 * Dos instancias con relojes corridos pueden dar una secuencia apenas menor,
 * y el puesto se quedaría con la anterior. Por eso el puesto acepta igual una
 * con la misma `revision` (mismo contenido).
 *
 * @returns {Promise<object|null>} null si no hay clave de emisión
 */
export async function signCheckinManifest(keys, body, { eventSlug, revision = null, now = new Date() }) {
  if (!keys?.canIssue) return null
  const header = {
    typ: MANIFEST_TYPE,
    v: MANIFEST_VERSION,
    iss: keys.issuer,
    env: keys.environment,
    kid: keys.activeKid,
    eventSlug: String(eventSlug).toLowerCase(),
    revision: revision == null ? null : String(revision),
    sequence: now.getTime(),
    issuedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + MANIFEST_TTL_SECONDS * 1000).toISOString(),
    bodyDigest: await manifestBodyDigest(body),
  }
  const signature = keys.sign(manifestHeaderBytes(header))
  return { header, kid: keys.activeKid, alg: 'Ed25519', signature: bytesToBase64Url(signature) }
}
