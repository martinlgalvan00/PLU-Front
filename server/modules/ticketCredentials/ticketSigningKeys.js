import { createPrivateKey, createPublicKey, generateKeyPairSync, sign as signBytes } from 'node:crypto'
import { logger } from '../../lib/logger.js'
import { TICKET_CREDENTIAL_ALG, TICKET_KID_PATTERN } from '../../../shared/ticketCredential.js'
import { createVerificationKeyRegistry } from '../../../shared/ticketCredentialVerifier.js'

/**
 * ticketSigningKeys.js — PLU ARG
 *
 * Claves de las credenciales de entrada (TicketSignatureProvider +
 * KeyRotation por configuración). Separadas a propósito de:
 *   - PLU_SIGNING_KEYS (certificados y documentos, server/lib/documentSigning.js)
 *   - AUTH_SECRET (sesiones, HMAC)
 * Una filtración de cualquiera de esas no permite emitir entradas, y al revés.
 *
 * `PLU_TICKET_SIGNING_KEYS` es un JSON:
 *
 *   { "issuer": "plu-arg",
 *     "environment": "production",          // tiene que coincidir con el runtime
 *     "activeKid": "t2612",
 *     "issue": true,                        // false = sólo verificar
 *     "keys": {
 *       "t2612": { "privatePem": "-----BEGIN PRIVATE KEY-----..." },
 *       "t2606": { "publicPem": "-----BEGIN PUBLIC KEY-----...", "status": "retired" },
 *       "t2512": { "publicPem": "...", "status": "revoked" } } }
 *
 * Reglas (todas fallan cerrado: config inválida = no se firma ni se verifica):
 *   - Sólo la clave activa puede traer `privatePem`. Una retirada que conserva
 *     la privada sigue siendo superficie de ataque.
 *   - `environment` tiene que ser el del proceso. Las claves de producción
 *     cargadas por error en un preview no firman: un preview nunca puede
 *     emitir entradas que la puerta de producción acepte.
 *   - Fuera de desarrollo local, sin la variable no hay clave efímera: se
 *     emite el QR viejo y un "PT1:" se rechaza como "verificación no disponible".
 *
 * La clave privada vive sólo en la variable de entorno del servidor (Vercel,
 * cifrada en reposo, visible sólo para administradores del proyecto). No va
 * al frontend, al repo, a la base, a los logs ni a los dispositivos.
 */

export const DEFAULT_TICKET_ISSUER = 'plu-arg'
const EPHEMERAL_KID = 'dev'
const ENVIRONMENTS = new Set(['production', 'preview', 'development', 'test'])

/** Entorno del proceso: decide qué claves valen. */
export function runtimeCredentialEnvironment(env = process.env) {
  const vercel = String(env.VERCEL_ENV ?? '').trim()
  if (ENVIRONMENTS.has(vercel)) return vercel
  if (env.NODE_ENV === 'production') return 'production'
  if (env.NODE_ENV === 'test' || env.VITEST) return 'test'
  return 'development'
}

function parseKeyring(raw, environment) {
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('PLU_TICKET_SIGNING_KEYS no es un JSON válido.')
  }
  const issuer = String(parsed?.issuer ?? DEFAULT_TICKET_ISSUER)
  const declaredEnv = String(parsed?.environment ?? '')
  if (declaredEnv !== environment) {
    throw new Error(
      `PLU_TICKET_SIGNING_KEYS es de "${declaredEnv || 'sin entorno'}" y este proceso es "${environment}".`,
    )
  }
  const activeKid = String(parsed?.activeKid ?? '')
  if (!TICKET_KID_PATTERN.test(activeKid)) throw new Error('PLU_TICKET_SIGNING_KEYS: activeKid inválido.')

  const keys = new Map()
  for (const [kid, entry] of Object.entries(parsed?.keys ?? {})) {
    if (!TICKET_KID_PATTERN.test(kid)) throw new Error(`PLU_TICKET_SIGNING_KEYS: kid inválido (${kid}).`)
    const status = String(entry?.status ?? (kid === activeKid ? 'active' : 'retired'))
    if (kid === activeKid && status !== 'active') {
      throw new Error('PLU_TICKET_SIGNING_KEYS: la clave activa no puede estar retirada ni revocada.')
    }
    if (kid !== activeKid && status === 'active') {
      throw new Error(`PLU_TICKET_SIGNING_KEYS: ${kid} figura activa pero no es activeKid.`)
    }
    if (entry?.privatePem && kid !== activeKid) {
      throw new Error(`PLU_TICKET_SIGNING_KEYS: ${kid} no es la activa y no debe traer privatePem.`)
    }
    const privateKey = entry?.privatePem ? createPrivateKey(entry.privatePem) : null
    const publicKey = privateKey
      ? createPublicKey(privateKey)
      : entry?.publicPem
        ? createPublicKey(entry.publicPem)
        : null
    if (!publicKey) throw new Error(`PLU_TICKET_SIGNING_KEYS: la clave ${kid} no trae PEM.`)
    if (publicKey.asymmetricKeyType !== 'ed25519') {
      throw new Error(`PLU_TICKET_SIGNING_KEYS: la clave ${kid} no es Ed25519.`)
    }
    keys.set(kid, { kid, status, privateKey, publicKey, verifyUntil: entry?.verifyUntil ?? null })
  }
  if (!keys.get(activeKid)?.privateKey) {
    throw new Error('PLU_TICKET_SIGNING_KEYS: la clave activa no tiene privatePem.')
  }
  return { issuer, activeKid, keys, issue: parsed?.issue === true }
}

function ephemeralKeyring() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return {
    issuer: DEFAULT_TICKET_ISSUER,
    activeKid: EPHEMERAL_KID,
    keys: new Map([[EPHEMERAL_KID, { kid: EPHEMERAL_KID, status: 'active', privateKey, publicKey, verifyUntil: null }]]),
    issue: true,
    ephemeral: true,
  }
}

/**
 * Arma el proveedor de firma. Una vez por proceso (`getTicketSigningKeys`)
 * o explícito en los tests.
 */
export function createTicketSigningKeys(env = process.env) {
  const environment = runtimeCredentialEnvironment(env)
  const raw = String(env.PLU_TICKET_SIGNING_KEYS ?? '').trim()
  let keyring = null
  let configError = null
  if (raw) {
    try {
      keyring = parseKeyring(raw, environment)
    } catch (error) {
      configError = error
      // El mensaje no lleva material de clave: sólo kids y entornos.
      logger.error('ticket_signing.config_invalid', { message: error.message })
    }
  } else if (environment === 'development') {
    // Sólo desarrollo local: firma con una clave del proceso (se pierde al
    // reiniciar). En tests no hay efímera: cada caso inyecta sus claves y el
    // resto del código ve "sin firma", como un despliegue sin configurar.
    keyring = ephemeralKeyring()
  }

  let publicEntries = []
  let registry = null
  if (keyring) {
    // Mismo fail-closed que el parseo: un `status` o `verifyUntil` que el
    // registro rechaza deja la firma "no disponible" (cada entrada sigue con su
    // QR de siempre), en vez de tirar en cada pedido que toca el proveedor.
    try {
      publicEntries = [...keyring.keys.values()].map((key) => ({
        kid: key.kid,
        alg: TICKET_CREDENTIAL_ALG,
        status: key.status,
        issuer: keyring.issuer,
        environment,
        jwk: key.publicKey.export({ format: 'jwk' }),
        verifyUntil: key.verifyUntil,
      }))
      registry = createVerificationKeyRegistry(publicEntries, { issuer: keyring.issuer, environment })
    } catch (error) {
      configError = error
      keyring = null
      publicEntries = []
      registry = null
      logger.error('ticket_signing.config_invalid', { message: error.message })
    }
  }

  return {
    environment,
    configError: configError?.message ?? null,
    get available() {
      return Boolean(keyring)
    },
    get canIssue() {
      return Boolean(keyring?.issue)
    },
    get ephemeral() {
      return Boolean(keyring?.ephemeral)
    },
    get issuer() {
      return keyring?.issuer ?? DEFAULT_TICKET_ISSUER
    },
    get activeKid() {
      return keyring?.activeKid ?? null
    },
    /** Registro de verificación (sólo públicas), compartido con el puesto. */
    get registry() {
      return registry
    },
    /** Firma Ed25519 de bytes ya preparados (con su contexto). 64 bytes. */
    sign(bytes) {
      if (!keyring?.issue) throw new Error('ticket_signing_unavailable')
      const key = keyring.keys.get(keyring.activeKid)
      return new Uint8Array(signBytes(null, Buffer.from(bytes), key.privateKey))
    },
    /** Lo que se puede publicar a los dispositivos: nunca la parte privada. */
    publicEntries() {
      return publicEntries.map((entry) => ({ ...entry, jwk: { ...entry.jwk } }))
    },
  }
}

let processKeys = null

export function getTicketSigningKeys() {
  processKeys ??= createTicketSigningKeys()
  return processKeys
}

/** Sólo tests: olvidar el proveedor del proceso. */
export function resetTicketSigningKeysForTests() {
  processKeys = null
}
