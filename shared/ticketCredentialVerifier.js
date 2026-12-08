import {
  TICKET_CREDENTIAL_ALG,
  TICKET_KID_PATTERN,
  parseTicketCredential,
  ticketSigningInput,
} from './ticketCredential.js'

/**
 * ticketCredentialVerifier.js — PLU ARG
 *
 * Verificación de credenciales firmadas de entradas y de manifiestos offline.
 * Es la misma implementación en el servidor (Node) y en el puesto (navegador):
 * usa sólo WebCrypto (`crypto.subtle`, Ed25519). No hay criptografía propia
 * ni dependencias, y no hay dos verificadores que puedan divergir.
 *
 * Este módulo sólo trabaja con claves PÚBLICAS. El registro rechaza una JWK
 * que traiga la parte privada (`d`): un teléfono de puerta nunca puede firmar
 * una entrada que el sistema acepte.
 *
 * Qué responde y qué no:
 *   - `verifyTicketCredential`: ¿lo emitió PLU con una clave autorizada, para
 *     este evento, dentro de su ventana, y nadie lo alteró? NO responde si la
 *     entrada está pagada, si es de esta zona, si ya entró ni quién la trae.
 *   - `verifyCheckinManifest`: ¿esta lista la firmó PLU para este evento, no
 *     se tocó y no es más vieja que la última que ya acepté?
 */

export const CLOCK_SKEW_SECONDS = 300
export const MANIFEST_SIGNING_CONTEXT = 'PLU/checkin-manifest/v1\u0000'
export const MANIFEST_TYPE = 'plu-checkin-manifest'
export const MANIFEST_VERSION = 1

const KEY_STATUSES = new Set(['active', 'retired', 'revoked'])
const B64URL = /^[A-Za-z0-9_-]+$/
const encoder = new TextEncoder()

function subtle() {
  const api = globalThis.crypto?.subtle
  if (!api) throw new Error('crypto_unavailable')
  return api
}

/** JSON con claves ordenadas: mismos datos, mismos bytes en Node y en el navegador. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new TypeError('canonicalJson: número no finito.')
    }
    return JSON.stringify(value ?? null)
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const keys = Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
}

function base64UrlToBytes(value) {
  if (typeof value !== 'string' || !B64URL.test(value)) return null
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
  try {
    const binary = atob(padded)
    return Uint8Array.from(binary, (char) => char.charCodeAt(0))
  } catch {
    return null
  }
}

export function bytesToBase64Url(bytes) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function sha256Base64Url(text) {
  const digest = await subtle().digest('SHA-256', encoder.encode(text))
  return bytesToBase64Url(new Uint8Array(digest))
}

// ---------------------------------------------------------------------------
// VerificationKeyRegistry
// ---------------------------------------------------------------------------

/**
 * Registro de claves públicas autorizadas.
 *
 * Cada entrada: { kid, alg: 'Ed25519', status: 'active'|'retired'|'revoked',
 *   issuer, environment, jwk: { kty: 'OKP', crv: 'Ed25519', x }, verifyUntil? }
 *
 *   active   firma hoy; verifica.
 *   retired  ya no firma; verifica lo que emitió (rotación sin reemitir).
 *   revoked  comprometida: todo lo firmado con ella se rechaza, con motivo
 *            propio (no "clave desconocida"), para que la puerta lo diga.
 *
 * `issuer` y `environment` del registro son los únicos aceptados: una clave
 * de desarrollo o de un preview no verifica en producción aunque alguien la
 * agregue a mano a la lista.
 *
 * Las CryptoKey importadas se cachean: miles de escaneos no reimportan nada.
 */
/**
 * Puntos de orden chico de Ed25519 (con el bit de signo en cero), la misma
 * lista que usa libsodium en `ge25519_has_small_order`. Con una de estas
 * "claves públicas" una firma trivial verifica para cualquier mensaje: no
 * pueden entrar al registro aunque alguien las configure por error.
 */
const SMALL_ORDER_POINTS = [
  '0000000000000000000000000000000000000000000000000000000000000000',
  '0100000000000000000000000000000000000000000000000000000000000000',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
  'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  'eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
]

export function isSmallOrderEd25519Key(bytes) {
  if (!bytes || bytes.length !== 32) return false
  const masked = Uint8Array.from(bytes)
  masked[31] &= 0x7f
  const hex = Array.from(masked, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return SMALL_ORDER_POINTS.includes(hex)
}

export function createVerificationKeyRegistry(entries, { issuer, environment } = {}) {
  if (typeof issuer !== 'string' || !issuer) throw new TypeError('Falta el emisor esperado.')
  if (typeof environment !== 'string' || !environment) {
    throw new TypeError('Falta el entorno esperado.')
  }
  const keys = new Map()
  for (const entry of entries ?? []) {
    const kid = String(entry?.kid ?? '')
    if (!TICKET_KID_PATTERN.test(kid)) throw new Error(`Registro de claves: kid inválido (${kid}).`)
    if (keys.has(kid)) throw new Error(`Registro de claves: kid repetido (${kid}).`)
    if (entry.alg !== TICKET_CREDENTIAL_ALG) {
      throw new Error(`Registro de claves: ${kid} no es Ed25519.`)
    }
    const status = String(entry.status ?? '')
    if (!KEY_STATUSES.has(status)) throw new Error(`Registro de claves: estado inválido en ${kid}.`)
    const jwk = entry.jwk ?? {}
    if (jwk.d !== undefined) {
      throw new Error(`Registro de claves: ${kid} trae la clave privada; sólo se aceptan públicas.`)
    }
    if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || base64UrlToBytes(jwk.x)?.length !== 32) {
      throw new Error(`Registro de claves: ${kid} no es una JWK pública Ed25519.`)
    }
    if (isSmallOrderEd25519Key(base64UrlToBytes(jwk.x))) {
      throw new Error(`Registro de claves: ${kid} es una clave de orden chico (inválida).`)
    }
    const verifyUntil = entry.verifyUntil ? Date.parse(entry.verifyUntil) : null
    if (entry.verifyUntil && !Number.isFinite(verifyUntil)) {
      throw new Error(`Registro de claves: verifyUntil inválido en ${kid}.`)
    }
    keys.set(kid, {
      kid,
      status,
      issuer: String(entry.issuer ?? ''),
      environment: String(entry.environment ?? ''),
      jwk: { kty: 'OKP', crv: 'Ed25519', x: jwk.x },
      verifyUntil,
      imported: null,
    })
  }

  return {
    issuer,
    environment,
    get size() {
      return keys.size
    },
    has(kid) {
      return keys.has(kid)
    },
    /** Pasos 5 y 8 del pipeline: una clave autorizada, de este emisor y entorno. */
    select(kid, nowMs = Date.now()) {
      const key = keys.get(kid)
      if (!key) return { ok: false, reason: 'unknown_key' }
      if (key.status === 'revoked') return { ok: false, reason: 'key_revoked' }
      if (key.issuer !== issuer) return { ok: false, reason: 'wrong_issuer' }
      if (key.environment !== environment) return { ok: false, reason: 'wrong_environment' }
      if (key.verifyUntil !== null && nowMs > key.verifyUntil) {
        return { ok: false, reason: 'key_expired' }
      }
      return { ok: true, key }
    },
    async importKey(key) {
      key.imported ??= subtle()
        .importKey('jwk', { ...key.jwk, ext: true }, { name: 'Ed25519' }, false, ['verify'])
        .catch((error) => {
          key.imported = null
          throw error
        })
      return key.imported
    },
    /** Para guardar o mostrar: nunca incluye nada privado. */
    toJSON() {
      return [...keys.values()].map(({ kid, status, issuer: iss, environment: env, jwk, verifyUntil }) => ({
        kid,
        alg: TICKET_CREDENTIAL_ALG,
        status,
        issuer: iss,
        environment: env,
        jwk,
        verifyUntil: verifyUntil === null ? null : new Date(verifyUntil).toISOString(),
      }))
    },
  }
}

async function verifyEd25519(registry, key, signature, data) {
  let cryptoKey
  try {
    cryptoKey = await registry.importKey(key)
  } catch {
    return { ok: false, reason: 'crypto_unavailable' }
  }
  try {
    const valid = await subtle().verify({ name: 'Ed25519' }, cryptoKey, signature, data)
    return valid ? { ok: true } : { ok: false, reason: 'bad_signature' }
  } catch {
    return { ok: false, reason: 'bad_signature' }
  }
}

// ---------------------------------------------------------------------------
// TicketCredentialVerifier
// ---------------------------------------------------------------------------

function verdict(stage, reason, extra = {}) {
  return { ok: false, stage, reason, signatureValid: false, ...extra }
}

/**
 * Pipeline de validación (pasos 1-10 del diseño; 11-14 son del llamador):
 *
 *   1-4  tamaño, forma, versión, tipo           parseTicketCredential
 *   5    clave autorizada (kid en el registro, no revocada, vigente)
 *   6    algoritmo: SIEMPRE Ed25519. El QR no trae "alg": no hay forma de
 *        pedir otro algoritmo, ni "none", ni confundir uno con otro.
 *   7    firma criptográfica sobre CONTEXTO || cuerpo
 *   8    emisor y entorno (por la clave)
 *   9    evento: el del QR tiene que ser el del puesto
 *   10   vigencia notBefore/expiresAt con tolerancia de reloj
 *
 * Nunca tira. Devuelve `{ ok, stage, reason, signatureValid, claims? }`.
 * `claims` sólo viene cuando la firma verificó: un llamador no puede usar
 * datos no verificados por accidente.
 *
 * @param {string} raw texto escaneado
 * @param {{ registry: object, expectedEventId?: string|null, now?: Date,
 *   clockSkewSeconds?: number }} options
 */
export async function verifyTicketCredential(raw, options = {}) {
  const { registry, expectedEventId = null, now = new Date() } = options
  const skew = options.clockSkewSeconds ?? CLOCK_SKEW_SECONDS
  if (!registry) return verdict('key', 'no_registry')

  const parsed = parseTicketCredential(raw)
  if (!parsed.ok) return verdict(parsed.stage, parsed.reason)
  const { claims, body, signature } = parsed

  const nowMs = now.getTime()
  const selected = registry.select(claims.kid, nowMs)
  if (!selected.ok) {
    const stage = selected.reason === 'wrong_issuer' || selected.reason === 'wrong_environment'
      ? 'issuer'
      : 'key'
    return verdict(stage, selected.reason, { kid: claims.kid })
  }

  const signed = await verifyEd25519(registry, selected.key, signature, ticketSigningInput(body))
  if (!signed.ok) return verdict('signature', signed.reason, { kid: claims.kid })

  // Desde acá los claims son confiables.
  const base = { signatureValid: true, kid: claims.kid, keyStatus: selected.key.status, claims }
  if (expectedEventId && claims.eventId !== String(expectedEventId).toLowerCase()) {
    return { ok: false, stage: 'event', reason: 'wrong_event', ...base }
  }
  const nowSeconds = Math.floor(nowMs / 1000)
  if (nowSeconds + skew < claims.notBefore) {
    return { ok: false, stage: 'validity', reason: 'not_yet_valid', ...base }
  }
  if (nowSeconds - skew >= claims.expiresAt) {
    return { ok: false, stage: 'validity', reason: 'expired', ...base }
  }
  return { ok: true, stage: 'verified', reason: null, ...base }
}

// ---------------------------------------------------------------------------
// Manifiesto offline firmado
// ---------------------------------------------------------------------------

/**
 * Encabezado firmado del manifiesto. La firma cubre el encabezado; el
 * encabezado cubre el cuerpo por su SHA-256. Así el cuerpo (miles de filas)
 * no se re-serializa para firmar y el encabezado queda chico.
 */
export function manifestHeaderBytes(header) {
  return encoder.encode(`${MANIFEST_SIGNING_CONTEXT}${canonicalJson(header)}`)
}

/**
 * Huella del cuerpo tal como viaja: pasa por JSON antes de canonizar, así
 * una fecha (`Date`) o un `toJSON` dan lo mismo en quien firma y en el puesto
 * que lo recibió parseado.
 */
export function manifestBodyDigest(body) {
  return sha256Base64Url(canonicalJson(JSON.parse(JSON.stringify(body ?? null))))
}

/**
 * Verifica un manifiesto antes de usarlo.
 *
 * @param {object} body  la lista tal como llegó, sin `manifestSignature`
 * @param {object} envelope `{ header, kid, alg, signature }`
 * @param {{ registry, expectedEventSlug: string, now?: Date,
 *   lastAcceptedSequence?: number, lastAcceptedRevision?: string }} options
 *   `lastAcceptedSequence` es la secuencia del último manifiesto aceptado en
 *   este dispositivo para este evento: uno más viejo es un rollback, salvo
 *   que traiga la misma `revision` (mismo contenido servido por una instancia
 *   con el reloj apenas atrasado).
 * @returns {Promise<{ ok: boolean, reason: string|null, header?: object }>}
 */
export async function verifyCheckinManifest(body, envelope, options = {}) {
  const { registry, expectedEventSlug, now = new Date() } = options
  if (!registry) return { ok: false, reason: 'no_registry' }
  if (!envelope || typeof envelope !== 'object') return { ok: false, reason: 'unsigned' }
  const { header, kid, alg, signature } = envelope
  if (alg !== TICKET_CREDENTIAL_ALG) return { ok: false, reason: 'unsupported_alg' }
  if (!header || typeof header !== 'object' || Array.isArray(header)) {
    return { ok: false, reason: 'malformed' }
  }
  if (header.typ !== MANIFEST_TYPE || header.v !== MANIFEST_VERSION) {
    return { ok: false, reason: 'unsupported_version' }
  }
  if (header.kid !== kid) return { ok: false, reason: 'malformed' }

  const selected = registry.select(String(kid ?? ''), now.getTime())
  if (!selected.ok) return { ok: false, reason: selected.reason }
  const sigBytes = base64UrlToBytes(signature)
  if (!sigBytes || sigBytes.length !== 64) return { ok: false, reason: 'malformed' }

  const signed = await verifyEd25519(registry, selected.key, sigBytes, manifestHeaderBytes(header))
  if (!signed.ok) return { ok: false, reason: signed.reason }

  // Encabezado auténtico: ahora sí se puede confiar en lo que dice.
  if (header.iss !== registry.issuer || header.env !== registry.environment) {
    return { ok: false, reason: 'wrong_issuer' }
  }
  if (String(header.eventSlug ?? '').toLowerCase() !== String(expectedEventSlug ?? '').toLowerCase()) {
    return { ok: false, reason: 'wrong_event' }
  }
  if ((await manifestBodyDigest(body)) !== header.bodyDigest) {
    return { ok: false, reason: 'body_mismatch' }
  }
  const expiresAt = Date.parse(header.expiresAt)
  if (Number.isFinite(expiresAt) && now.getTime() > expiresAt) {
    return { ok: false, reason: 'expired', header }
  }
  const last = options.lastAcceptedSequence
  const sameContent =
    header.revision != null && header.revision === (options.lastAcceptedRevision ?? undefined)
  if (Number.isFinite(last) && Number(header.sequence) < last && !sameContent) {
    return { ok: false, reason: 'rollback', header }
  }
  return { ok: true, reason: null, header }
}
