import { createHash, createHmac } from 'node:crypto'
import { PRIMARY_ORGANIZATION_ID } from '../../lib/organizations.js'

const ALLOWED_SOURCES = new Set(['identity', 'payment'])
const ALLOWED_SEVERITIES = new Set(['info', 'success', 'warning', 'danger'])

export function auditFingerprint(value) {
  if (!value) return null
  return createHash('sha256').update(String(value).trim().toLowerCase()).digest('hex')
}

/**
 * Huella con clave para valores que se adivinan: una IPv4 (2^32), un código
 * de 6 signos (31^6), un mail o un documento. Un sha256 sin clave de eso se
 * invierte probando todos los valores (auditoría 10/12). Con AUTH_SECRET es un
 * HMAC, como `dniFingerprint`; sin secreto (pruebas locales) queda el sha256.
 * Los tokens de 122 bits siguen con `auditFingerprint`: ahí no hace falta
 * y el rastro de un QR se busca por esa huella.
 */
export function keyedAuditFingerprint(purpose, value, secret = process.env.AUTH_SECRET) {
  if (!value) return null
  const normalized = String(value).trim().toLowerCase()
  const key = String(secret ?? '').trim()
  if (!key) return auditFingerprint(normalized)
  return createHmac('sha256', key).update(`${purpose}:${normalized}`).digest('hex')
}

/**
 * Dominio por el que llegó el pedido (`x-forwarded-host` detrás de Vercel).
 * DEV y producción comparten la base: sin esto, un ingreso por la URL de DEV y
 * uno por el dominio oficial quedaban iguales en la auditoría. Solo el host, en
 * minúsculas y recortado: nunca la ruta ni la query (pueden llevar códigos).
 */
export function requestAppHost(req) {
  const raw = req?.get?.('x-forwarded-host') || req?.get?.('host') || ''
  const host = String(raw).split(',')[0].trim().toLowerCase()
  return /^[a-z0-9.-]+(?::\d+)?$/.test(host) ? host.slice(0, 120) : null
}

export function requestAuditMetadata(req, metadata = {}, env = process.env) {
  return {
    ...metadata,
    ipHash: keyedAuditFingerprint('ip', req?.ip, env?.AUTH_SECRET ?? process.env.AUTH_SECRET),
    userAgent: req?.get?.('user-agent')?.slice(0, 240) ?? null,
    appHost: requestAppHost(req),
    // `production` (dominio oficial), `preview` (DEV) o `development` (local).
    deployment: env?.VERCEL_ENV || (env?.VERCEL ? null : 'development'),
  }
}

/**
 * Registra telemetria append-only sin convertir una falla de observabilidad
 * en una falla de login/checkout. Nunca recibe passwords, tokens de tarjeta
 * ni cookies; los identificadores anonimos se guardan como fingerprint.
 */
export async function recordOperationalAuditEvent(
  client,
  {
    source,
    action,
    entityType,
    entityId,
    actorType,
    actorId = null,
    status = null,
    severity = 'info',
    metadata = {},
    organizationId = PRIMARY_ORGANIZATION_ID,
  },
) {
  if (!client || typeof client.from !== 'function') return false
  if (!ALLOWED_SOURCES.has(source) || !ALLOWED_SEVERITIES.has(severity)) return false

  try {
    const result = await client.from('operational_event_logs').insert({
      organization_id: organizationId,
      source,
      action: String(action).slice(0, 80),
      entity_type: String(entityType).slice(0, 60),
      entity_id: String(entityId).slice(0, 160),
      actor_type: String(actorType).slice(0, 40),
      actor_id: actorId ? String(actorId).slice(0, 160) : null,
      status: status ? String(status).slice(0, 40) : null,
      severity,
      metadata,
    })
    if (result?.error) throw result.error
    return true
  } catch (error) {
    // `error` y no `warn`: un asiento de auditoría perdido es un incidente
    // observable (alertas de Vercel lo capturan), aunque el flujo principal
    // (login/checkout) sigue su curso.
    console.error('[audit] no se pudo registrar el evento operativo', {
      source,
      action,
      entityType,
      entityId,
      actorType,
      message: error?.message ?? String(error),
    })
    return false
  }
}

export function anonymousIdentityId(kind, value) {
  return `${kind}:${keyedAuditFingerprint(kind, value) ?? 'unknown'}`
}
