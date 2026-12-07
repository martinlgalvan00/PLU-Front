import { createHmac, timingSafeEqual } from 'node:crypto'
import { HttpError } from '../lib/errors.js'

/**
 * Enlace firmado y corto a la foto del competidor que el puesto de Seguridad
 * acaba de escanear (stateless: sirve igual entre instancias serverless).
 * payload = { typ: 'station_portrait', uid, evt, rid, exp }
 *
 * Lo emite `POST /checkin/station` sólo cuando la inscripción es del evento
 * del puesto. Va atado a la cuenta (`uid`) y al evento (`evt`): copiado a otra
 * sesión o a otro evento no abre nada. No lleva el token del QR ni la ruta del
 * archivo: el servidor la vuelve a leer con la inscripción. Dos minutos
 * alcanzan para cotejar la cara; después hay que volver a escanear.
 */

const TOKEN_TYPE = 'station_portrait'
const DEFAULT_TTL_MS = 2 * 60 * 1000

function resolveSecret(secret = process.env.AUTH_SECRET) {
  const value = secret?.trim()
  if (!value) throw new HttpError(503, 'Falta AUTH_SECRET para firmar la foto del puesto.')
  return value
}

function sign(payloadB64, secret) {
  return createHmac('sha256', secret).update(payloadB64).digest('base64url')
}

export function createStationPortraitToken({ userId, eventSlug, registrationId, now = Date.now(), secret }) {
  const payload = {
    typ: TOKEN_TYPE,
    uid: String(userId),
    evt: String(eventSlug),
    rid: String(registrationId),
    exp: Math.floor((now + DEFAULT_TTL_MS) / 1000),
  }
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${payloadB64}.${sign(payloadB64, resolveSecret(secret))}`
}

/** @returns {{ uid: string, evt: string, rid: string } | null} */
export function verifyStationPortraitToken(token, { secret, now = Date.now() } = {}) {
  const key = resolveSecret(secret)
  if (typeof token !== 'string' || token.length > 1000) return null
  const [payloadB64, providedSig, extra] = token.split('.')
  if (!payloadB64 || !providedSig || extra !== undefined) return null
  const providedBuf = Buffer.from(providedSig)
  const expectedBuf = Buffer.from(sign(payloadB64, key))
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    return null
  }
  let payload
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (payload?.typ !== TOKEN_TYPE || !payload.uid || !payload.evt || !payload.rid) return null
  if (typeof payload.exp !== 'number' || payload.exp * 1000 <= now) return null
  return { uid: payload.uid, evt: payload.evt, rid: payload.rid }
}
