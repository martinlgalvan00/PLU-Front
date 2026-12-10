import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as signBytes,
  verify as verifyBytes,
} from 'node:crypto'
import { HttpError } from './errors.js'
import { logger } from './logger.js'

/**
 * documentSigning.js — PLU ARG
 *
 * Firma Ed25519 de documentos oficiales (certificados, listados de
 * contingencia y lo que haga falta después). Usa solo `node:crypto`: no hay
 * criptografía propia ni dependencias nuevas.
 *
 *   token = "v1.<kid>.<base64url(payload canónico)>.<base64url(firma)>"
 *
 * La firma cubre "v1.<kid>.<payload>", así que no se puede cambiar de clave
 * ni de versión sin invalidarla. El payload se serializa con las claves
 * ordenadas para que la misma información dé siempre los mismos bytes.
 *
 * Claves: `PLU_SIGNING_KEYS` es un JSON
 *
 *   { "activeKid": "2026-12",
 *     "keys": { "2026-12": { "privatePem": "-----BEGIN PRIVATE KEY-----..." },
 *               "2026-06": { "publicPem":  "-----BEGIN PUBLIC KEY-----..." } } }
 *
 * Rotar = generar una clave nueva, ponerla como `activeKid` y dejar la vieja
 * solo con `publicPem`: lo ya emitido sigue verificando y nada nuevo se firma
 * con ella. Una clave comprometida se saca del JSON: todo lo firmado con ella
 * deja de verificar (y la verificación pública lo muestra así).
 *
 * Qué garantiza y qué no: una firma válida prueba que el documento lo emitió
 * quien tiene la clave privada y que no se alteró. No prueba que quien lo
 * presenta sea su titular ni que siga vigente: eso lo responde la
 * verificación en línea contra la base (revocación y estado actual).
 *
 * Sin `PLU_SIGNING_KEYS` en producción, la clave se deriva de `AUTH_SECRET`
 * (separada por dominio, como `ticketOrderSecret.js`): siempre la misma
 * mientras AUTH_SECRET no cambie, así que lo firmado sigue verificando entre
 * deploys sin cargar otra variable. Su `kid` es `auth-<huella>` de la clave
 * pública: si AUTH_SECRET rota, lo firmado antes deja de verificar
 * ("unknown_key"). Para firmas que sobrevivan a esa rotación, `PLU_SIGNING_KEYS`.
 *
 * Sin `PLU_SIGNING_KEYS` y fuera de producción se usa una clave efímera del
 * proceso (avisa en el log): sirve para desarrollo y tests, y lo firmado con
 * ella deja de verificar al reiniciar. En producción sin ninguna de las dos
 * claves no se firma.
 */

export const SIGNATURE_VERSION = 'v1'
export const MAX_TOKEN_LENGTH = 4096
const KID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/
const B64URL_PATTERN = /^[A-Za-z0-9_-]+$/
const EPHEMERAL_KID = 'dev-ephemeral'
const DERIVATION_LABEL = 'plu:document-signing:ed25519:v1'
// Cabecera DER de una clave privada Ed25519 PKCS#8 (RFC 8410) seguida de la semilla de 32 bytes.
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')

/** JSON con claves ordenadas: mismos datos, mismos bytes. */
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

function parseKeyring(raw) {
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('PLU_SIGNING_KEYS no es un JSON válido.')
  }
  const activeKid = String(parsed?.activeKid ?? '')
  const entries = Object.entries(parsed?.keys ?? {})
  if (!KID_PATTERN.test(activeKid)) throw new Error('PLU_SIGNING_KEYS: activeKid inválido.')
  const keys = new Map()
  for (const [kid, entry] of entries) {
    if (!KID_PATTERN.test(kid)) throw new Error(`PLU_SIGNING_KEYS: kid inválido (${kid}).`)
    const privateKey = entry?.privatePem ? createPrivateKey(entry.privatePem) : null
    const publicKey = privateKey
      ? createPublicKey(privateKey)
      : entry?.publicPem
        ? createPublicKey(entry.publicPem)
        : null
    if (!publicKey) throw new Error(`PLU_SIGNING_KEYS: la clave ${kid} no trae PEM.`)
    if (publicKey.asymmetricKeyType !== 'ed25519') {
      throw new Error(`PLU_SIGNING_KEYS: la clave ${kid} no es Ed25519.`)
    }
    keys.set(kid, { kid, privateKey, publicKey })
  }
  if (!keys.get(activeKid)?.privateKey) {
    throw new Error('PLU_SIGNING_KEYS: la clave activa no tiene privatePem.')
  }
  return { activeKid, keys }
}

/** Clave Ed25519 determinística a partir de AUTH_SECRET. */
export function deriveKeyringFromAuthSecret(authSecret) {
  const seed = createHmac('sha256', authSecret).update(DERIVATION_LABEL).digest()
  const privateKey = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8',
  })
  const publicKey = createPublicKey(privateKey)
  const fingerprint = createHash('sha256')
    .update(publicKey.export({ type: 'spki', format: 'der' }))
    .digest('hex')
    .slice(0, 12)
  const kid = `auth-${fingerprint}`
  return { activeKid: kid, keys: new Map([[kid, { kid, privateKey, publicKey }]]), derived: true }
}

function ephemeralKeyring() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return {
    activeKid: EPHEMERAL_KID,
    keys: new Map([[EPHEMERAL_KID, { kid: EPHEMERAL_KID, privateKey, publicKey }]]),
    ephemeral: true,
  }
}

/**
 * Arma el firmador a partir del entorno. Se crea una vez por proceso
 * (`getDocumentSigner`) o explícitamente en los tests.
 */
export function createDocumentSigner(env = process.env) {
  const raw = String(env.PLU_SIGNING_KEYS ?? '').trim()
  const production = env.NODE_ENV === 'production' || Boolean(env.VERCEL_ENV === 'production')
  let keyring = null
  let configError = null
  if (raw) {
    try {
      keyring = parseKeyring(raw)
    } catch (error) {
      configError = error
      logger.error('document_signing.config_invalid', { message: error.message })
    }
  } else if (production) {
    const authSecret = String(env.AUTH_SECRET ?? '').trim()
    if (authSecret) keyring = deriveKeyringFromAuthSecret(authSecret)
  } else {
    keyring = ephemeralKeyring()
    logger.warn('document_signing.ephemeral_key', {
      message: 'Sin PLU_SIGNING_KEYS: firmo con una clave efímera de desarrollo.',
    })
  }

  function requireKeyring() {
    if (keyring) return keyring
    throw new HttpError(
      503,
      configError
        ? 'La configuración de firma de documentos es inválida.'
        : 'Falta PLU_SIGNING_KEYS (o AUTH_SECRET) para firmar documentos.',
      { code: 'SIGNING_UNAVAILABLE' },
    )
  }

  return {
    get available() {
      return Boolean(keyring)
    },
    get ephemeral() {
      return Boolean(keyring?.ephemeral)
    },
    get activeKid() {
      return keyring?.activeKid ?? null
    },

    /** Firma un payload plano. Devuelve el token y sus partes. */
    sign(payload) {
      const ring = requireKeyring()
      const key = ring.keys.get(ring.activeKid)
      const body = Buffer.from(canonicalJson(payload), 'utf8').toString('base64url')
      const signingInput = `${SIGNATURE_VERSION}.${key.kid}.${body}`
      const signature = signBytes(null, Buffer.from(signingInput, 'utf8'), key.privateKey)
      const sig = signature.toString('base64url')
      return { token: `${signingInput}.${sig}`, kid: key.kid, signature: sig }
    },

    /**
     * Verifica un token. Nunca tira por un token malformado: devuelve
     * `{ ok: false, reason }` para que la ruta responda "inválido" sin 500.
     */
    verify(token) {
      const text = typeof token === 'string' ? token : ''
      if (!text || text.length > MAX_TOKEN_LENGTH) return { ok: false, reason: 'malformed' }
      const parts = text.split('.')
      if (parts.length !== 4) return { ok: false, reason: 'malformed' }
      const [version, kid, body, sig] = parts
      if (version !== SIGNATURE_VERSION) return { ok: false, reason: 'unsupported_version' }
      if (!KID_PATTERN.test(kid) || !B64URL_PATTERN.test(body) || !B64URL_PATTERN.test(sig)) {
        return { ok: false, reason: 'malformed' }
      }
      const key = keyring?.keys.get(kid)
      if (!key) return { ok: false, reason: 'unknown_key', kid }
      let valid = false
      try {
        valid = verifyBytes(
          null,
          Buffer.from(`${version}.${kid}.${body}`, 'utf8'),
          key.publicKey,
          Buffer.from(sig, 'base64url'),
        )
      } catch {
        valid = false
      }
      if (!valid) return { ok: false, reason: 'bad_signature', kid }
      try {
        const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          return { ok: false, reason: 'malformed' }
        }
        return { ok: true, kid, payload }
      } catch {
        return { ok: false, reason: 'malformed' }
      }
    },

    /** Claves públicas vigentes, para verificar por fuera del servidor. */
    publicKeys() {
      if (!keyring) return []
      return [...keyring.keys.values()].map((key) => ({
        kid: key.kid,
        alg: 'Ed25519',
        active: key.kid === keyring.activeKid,
        ephemeral: Boolean(keyring.ephemeral),
        jwk: key.publicKey.export({ format: 'jwk' }),
      }))
    },
  }
}

let processSigner = null

export function getDocumentSigner() {
  processSigner ??= createDocumentSigner()
  return processSigner
}
