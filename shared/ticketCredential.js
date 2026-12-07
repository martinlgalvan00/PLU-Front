/**
 * ticketCredential.js — PLU ARG
 *
 * Formato de la credencial firmada de una entrada (QR "PT1"). Este módulo es
 * sólo formato: serializa, parsea y valida la forma. No firma ni verifica;
 * eso vive en `ticketCredentialVerifier.js` (verificación, en Node y en el
 * navegador) y en `server/modules/ticketCredentials/` (firma, sólo servidor).
 *
 * Texto del QR:  "PT1:" + base32(cuerpo || firma)
 *
 *   PT1      prefijo = versión del formato. Todo lo que empiece con "PT" y un
 *            dígito es una credencial firmada y NUNCA se trata como QR viejo:
 *            si la firma falla, se rechaza (no hay "fallback" a legacy).
 *   base32   RFC 4648, mayúsculas, sin relleno. Entra entero en el modo
 *            alfanumérico del QR (A-Z, 2-7 y ":"), que ocupa 5,5 bits por
 *            carácter contra 8 del modo byte de la URL vieja, y sobrevive a
 *            lectores que cambian mayúsculas por minúsculas.
 *
 * Cuerpo binario v1 (big endian, largo exacto, sin campos opcionales):
 *
 *   off  len  campo
 *   0    1    versión = 1
 *   1    1    tipo de credencial (1 = admisión de una entrada)
 *   2    1    largo del kid (1..8)
 *   3    k    kid, ASCII [a-z0-9-]
 *   3+k  16   ticketId (tickets.id: NO es el qr_token, no abre nada solo)
 *   +16  16   eventId  (events.id)
 *   +32  1    generación (sube al reemitir; invalida las anteriores)
 *   +33  4    notBefore (segundos Unix)
 *   +37  4    expiresAt (segundos Unix)
 *   +41  64   firma Ed25519 de  CONTEXT || cuerpo
 *
 * Con un kid de 5 caracteres son 113 bytes y 185 caracteres de QR.
 *
 * Qué NO va: nombre, DNI, email, teléfono, montos, el qr_token, permisos o
 * estados (pago, zona, ingreso). Los permisos y el estado cambian después de
 * emitir; se resuelven frescos contra la base (online) o contra el manifiesto
 * firmado (offline). Una firma válida dice "esto lo emitió PLU y nadie lo
 * tocó", nunca "esta persona puede pasar".
 */

export const TICKET_CREDENTIAL_PREFIX = 'PT1:'
export const TICKET_CREDENTIAL_VERSION = 1
export const CREDENTIAL_TYPE_TICKET = 1
export const TICKET_CREDENTIAL_ALG = 'Ed25519'

/** Contexto firmado delante del cuerpo: una firma de otro uso no sirve acá. */
export const TICKET_SIGNING_CONTEXT = 'PLU/ticket-credential/v1\u0000'

/** Tope del texto escaneado antes de hacer cualquier trabajo. */
export const MAX_SIGNED_CREDENTIAL_LENGTH = 256

export const TICKET_KID_PATTERN = /^[a-z0-9-]{1,8}$/
const SIGNATURE_BYTES = 64
const FIXED_BODY_BYTES = 3 + 16 + 16 + 1 + 4 + 4
const MAX_U32 = 0xffffffff

/** "PT" + dígito + ":" en cualquier caja: es una credencial firmada (o un intento). */
const SIGNED_PREFIX = /^PT\d+:/i
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const BASE32_INDEX = new Map([...BASE32_ALPHABET].map((char, index) => [char, index]))
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const INVISIBLES = /[\u180E\u200B-\u200F\u2060\uFEFF\u00A0]/g

const encoder = new TextEncoder()
export const TICKET_SIGNING_CONTEXT_BYTES = encoder.encode(TICKET_SIGNING_CONTEXT)

// ---------------------------------------------------------------------------
// base32 (RFC 4648 §6, sin relleno)
// ---------------------------------------------------------------------------

export function encodeBase32(bytes) {
  let output = ''
  let buffer = 0
  let bits = 0
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte
    bits += 8
    while (bits >= 5) {
      output += BASE32_ALPHABET[(buffer >>> (bits - 5)) & 31]
      bits -= 5
    }
    buffer &= (1 << bits) - 1
  }
  if (bits > 0) output += BASE32_ALPHABET[(buffer << (5 - bits)) & 31]
  return output
}

/**
 * Decodifica estricto: rechaza caracteres fuera del alfabeto, largos que no
 * corresponden a bytes enteros y bits de relleno distintos de cero. Así cada
 * credencial tiene una sola escritura válida (no hay dos textos que
 * verifiquen como la misma firma).
 * @returns {Uint8Array | null}
 */
export function decodeBase32(text) {
  if (typeof text !== 'string') return null
  const remainder = text.length % 8
  if (remainder === 1 || remainder === 3 || remainder === 6) return null
  const output = new Uint8Array(Math.floor((text.length * 5) / 8))
  let buffer = 0
  let bits = 0
  let index = 0
  for (const char of text) {
    const value = BASE32_INDEX.get(char)
    if (value === undefined) return null
    buffer = (buffer << 5) | value
    bits += 5
    if (bits >= 8) {
      output[index] = (buffer >>> (bits - 8)) & 0xff
      index += 1
      bits -= 8
    }
    buffer &= (1 << bits) - 1
  }
  if (buffer !== 0) return null
  return output
}

// ---------------------------------------------------------------------------
// UUID <-> bytes
// ---------------------------------------------------------------------------

export function uuidToBytes(uuid) {
  if (typeof uuid !== 'string' || !UUID_PATTERN.test(uuid)) {
    throw new TypeError('Se esperaba un UUID.')
  }
  const hex = uuid.replace(/-/g, '')
  const bytes = new Uint8Array(16)
  for (let index = 0; index < 16; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

export function bytesToUuid(bytes) {
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// ---------------------------------------------------------------------------
// Serializador
// ---------------------------------------------------------------------------

function assertU32(name, value) {
  if (!Number.isInteger(value) || value < 0 || value > MAX_U32) {
    throw new RangeError(`${name} tiene que ser un entero de 32 bits sin signo.`)
  }
}

/**
 * Bytes del cuerpo (lo que se firma, sin el contexto). Mismos datos, mismos
 * bytes: la emisión es determinista y reemitir para mostrar el mismo QR otra
 * vez no cambia la imagen.
 *
 * @param {{ kid: string, ticketId: string, eventId: string, generation: number,
 *   notBefore: number, expiresAt: number }} claims  tiempos en segundos Unix
 * @returns {Uint8Array}
 */
export function serializeTicketClaims(claims) {
  const { kid, ticketId, eventId, generation, notBefore, expiresAt } = claims ?? {}
  if (typeof kid !== 'string' || !TICKET_KID_PATTERN.test(kid)) {
    throw new TypeError('kid inválido para una credencial de entrada.')
  }
  if (!Number.isInteger(generation) || generation < 0 || generation > 255) {
    throw new RangeError('La generación tiene que estar entre 0 y 255.')
  }
  assertU32('notBefore', notBefore)
  assertU32('expiresAt', expiresAt)
  if (expiresAt <= notBefore) throw new RangeError('expiresAt tiene que ser posterior a notBefore.')

  const kidBytes = encoder.encode(kid)
  const body = new Uint8Array(FIXED_BODY_BYTES + kidBytes.length)
  const view = new DataView(body.buffer)
  let offset = 0
  body[offset++] = TICKET_CREDENTIAL_VERSION
  body[offset++] = CREDENTIAL_TYPE_TICKET
  body[offset++] = kidBytes.length
  body.set(kidBytes, offset)
  offset += kidBytes.length
  body.set(uuidToBytes(ticketId), offset)
  offset += 16
  body.set(uuidToBytes(eventId), offset)
  offset += 16
  body[offset++] = generation
  view.setUint32(offset, notBefore)
  offset += 4
  view.setUint32(offset, expiresAt)
  return body
}

/** Lo que firma Ed25519: contexto de dominio + cuerpo. */
export function ticketSigningInput(body) {
  const input = new Uint8Array(TICKET_SIGNING_CONTEXT_BYTES.length + body.length)
  input.set(TICKET_SIGNING_CONTEXT_BYTES, 0)
  input.set(body, TICKET_SIGNING_CONTEXT_BYTES.length)
  return input
}

/** Texto final del QR a partir del cuerpo y la firma (64 bytes). */
export function encodeTicketCredential(body, signature) {
  if (!(signature instanceof Uint8Array) || signature.length !== SIGNATURE_BYTES) {
    throw new TypeError('La firma Ed25519 tiene que tener 64 bytes.')
  }
  const all = new Uint8Array(body.length + SIGNATURE_BYTES)
  all.set(body, 0)
  all.set(signature, body.length)
  return `${TICKET_CREDENTIAL_PREFIX}${encodeBase32(all)}`
}

// ---------------------------------------------------------------------------
// Parser (sin criptografía)
// ---------------------------------------------------------------------------

/**
 * ¿El texto se presenta como credencial firmada? Lo usan los lectores de
 * escaneo para decidir el camino ANTES de mirar si parece un QR viejo: un
 * "PT1:..." con la firma rota nunca termina buscándose como token.
 */
export function looksLikeSignedTicketCredential(raw) {
  if (typeof raw !== 'string') return false
  return SIGNED_PREFIX.test(raw.replace(INVISIBLES, '').trim())
}

/** Mayúsculas, sin invisibles ni espacios de los bordes. */
export function normalizeSignedCredentialText(raw) {
  return String(raw ?? '')
    .replace(INVISIBLES, '')
    .trim()
    .toUpperCase()
}

function fail(stage, reason) {
  return { ok: false, stage, reason }
}

/**
 * Pasos 1 a 4 del pipeline: tamaño, forma, versión y tipo. Devuelve los
 * claims SIN VERIFICAR: nada de lo que sale de acá es confiable hasta que
 * `verifyTicketCredential` confirme la firma.
 *
 * @returns {{ ok: true, claims: object, body: Uint8Array, signature: Uint8Array }
 *   | { ok: false, stage: string, reason: string }}
 */
export function parseTicketCredential(raw) {
  if (typeof raw !== 'string') return fail('format', 'malformed')
  if (raw.length > MAX_SIGNED_CREDENTIAL_LENGTH) return fail('size', 'too_long')
  const text = normalizeSignedCredentialText(raw)
  if (!SIGNED_PREFIX.test(text)) return fail('format', 'not_signed_credential')
  if (!text.startsWith(TICKET_CREDENTIAL_PREFIX)) return fail('version', 'unsupported_version')

  const bytes = decodeBase32(text.slice(TICKET_CREDENTIAL_PREFIX.length))
  if (!bytes || bytes.length < FIXED_BODY_BYTES + 1 + SIGNATURE_BYTES) {
    return fail('format', 'malformed')
  }
  if (bytes[0] !== TICKET_CREDENTIAL_VERSION) return fail('version', 'unsupported_version')
  if (bytes[1] !== CREDENTIAL_TYPE_TICKET) return fail('type', 'unsupported_type')

  const kidLength = bytes[2]
  if (kidLength < 1 || kidLength > 8) return fail('format', 'malformed')
  const bodyLength = FIXED_BODY_BYTES + kidLength
  // Largo exacto: ni bytes de más ni de menos. Un sufijo extra sería una
  // segunda lectura posible del mismo QR.
  if (bytes.length !== bodyLength + SIGNATURE_BYTES) return fail('format', 'malformed')

  let kid = ''
  for (let index = 3; index < 3 + kidLength; index += 1) kid += String.fromCharCode(bytes[index])
  if (!TICKET_KID_PATTERN.test(kid)) return fail('format', 'malformed')

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 3 + kidLength
  const ticketId = bytesToUuid(bytes.subarray(offset, offset + 16))
  offset += 16
  const eventId = bytesToUuid(bytes.subarray(offset, offset + 16))
  offset += 16
  const generation = bytes[offset]
  offset += 1
  const notBefore = view.getUint32(offset)
  offset += 4
  const expiresAt = view.getUint32(offset)
  if (expiresAt <= notBefore) return fail('format', 'malformed')

  return {
    ok: true,
    claims: {
      version: TICKET_CREDENTIAL_VERSION,
      type: 'ticket',
      kid,
      ticketId,
      eventId,
      generation,
      notBefore,
      expiresAt,
    },
    body: bytes.subarray(0, bodyLength),
    signature: bytes.subarray(bodyLength),
  }
}
