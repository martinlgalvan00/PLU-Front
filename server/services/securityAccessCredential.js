import { randomInt } from 'node:crypto'
import { buildSecurityGatePath } from '../../src/lib/securityGateRoute.js'
import { generateGateCode, normalizeGateCode } from '../../src/lib/ticketGateCode.js'
import { HttpError } from '../lib/errors.js'
import { createAccessToken } from './securityAccessToken.js'
import { assertSecurityEventOpen, securityEventClosesAt } from './securityEventService.js'

const ACCESS_LINK_DEFAULT_TTL_MS = 1000 * 60 * 60 * 24 * 30
const CODE_ATTEMPTS = 8
const secureRandom = () => randomInt(2 ** 32) / 2 ** 32

export function resolveAccessLinkExpiry(event, requestedExpiresAt = null, now = new Date()) {
  const latestAllowed = assertSecurityEventOpen(event, now) ??
    new Date(now.getTime() + ACCESS_LINK_DEFAULT_TTL_MS)

  if (!requestedExpiresAt) return latestAllowed

  const requested = new Date(requestedExpiresAt)
  if (Number.isNaN(requested.getTime()) || requested <= now) {
    throw new HttpError(400, 'El vencimiento de la credencial debe ser futuro.')
  }
  if (requested > latestAllowed) {
    throw new HttpError(400, 'El vencimiento supera la ventana segura del evento.')
  }
  return requested
}

/**
 * Cuando cambian las jornadas (o el fin) de un evento, las credenciales de
 * Seguridad que vencían con el cierre anterior pasan al cierre nuevo. Sin
 * esto, una credencial emitida con un solo día cargado vencía a la medianoche
 * del primero aunque después se sumara el segundo: el puesto caía en "sesión
 * vencida" a la mañana siguiente y había que regenerar persona por persona.
 * Un vencimiento elegido a mano (distinto del cierre) no se toca. Las
 * credenciales ya vencidas tampoco: no se reabre un acceso que se cortó.
 * @returns {Promise<number>} cuentas actualizadas
 */
export async function syncSecurityAccessToEventClose(prisma, { eventId, previousEvent, event, now = new Date() }) {
  if (!eventId || typeof prisma?.user?.updateMany !== 'function') return 0
  const previousClosesAt = securityEventClosesAt(previousEvent)
  const closesAt = securityEventClosesAt(event)
  if (!previousClosesAt || !closesAt) return 0
  if (previousClosesAt.getTime() === closesAt.getTime()) return 0
  if (previousClosesAt.getTime() <= now.getTime()) return 0
  const result = await prisma.user.updateMany({
    where: {
      role: 'seguridad_plu_arg',
      eventId,
      status: 'active',
      securityAccessExpiresAt: previousClosesAt,
    },
    data: { securityAccessExpiresAt: closesAt },
  })
  // La sesión del puesto nace con el vencimiento del acceso (= el cierre), y
  // la cookie con ese mismo Max-Age. Si sólo se corre el acceso, el puesto que
  // pasó la noche apagado amanece deslogueado a la medianoche del cierre
  // viejo. La cookie se vuelve a emitir con el vencimiento nuevo en el próximo
  // pedido del puesto (`extendSessionIfActive`).
  if (typeof prisma?.session?.updateMany === 'function') {
    await prisma.session.updateMany({
      where: {
        revokedAt: null,
        expiresAt: previousClosesAt,
        user: { role: 'seguridad_plu_arg', eventId, status: 'active' },
      },
      data: { expiresAt: closesAt },
    })
  }
  return result?.count ?? 0
}

/**
 * El código va en el fragmento (`#c=`): el navegador no lo manda al servidor,
 * así que no queda en los logs del hosting ni en el Referer. La puerta sigue
 * aceptando `?c=` para los mails ya enviados.
 */
export function buildSecurityAccessUrl(appUrl, eventSlug, code) {
  const base = String(appUrl || '').replace(/\/$/, '')
  return `${base}${buildSecurityGatePath(eventSlug)}#c=${encodeURIComponent(code)}`
}

/**
 * La credencial guardada, o null si esta cuenta nunca tuvo una.
 * `expired` no la esconde: el panel tiene que poder mostrar el vencimiento.
 */
export function readStoredSecurityAccess(user, { appUrl, now = new Date() } = {}) {
  const code = normalizeGateCode(user?.securityAccessCode)
  const expiresAt = user?.securityAccessExpiresAt ? new Date(user.securityAccessExpiresAt) : null
  if (!code || !expiresAt || Number.isNaN(expiresAt.getTime()) || !user?.eventSlug) return null
  const version = Number(user.securityAccessVersion) || 0
  return {
    code,
    expiresAt,
    version,
    expired: expiresAt.getTime() <= now.getTime(),
    url: buildSecurityAccessUrl(appUrl, user.eventSlug, code),
  }
}

export function isStoredAccessCurrent(user, now = new Date()) {
  const stored = readStoredSecurityAccess(user, { now })
  return Boolean(stored && !stored.expired)
}

export async function findSecurityUserByDoorCode(prisma, { code, eventSlug, include }) {
  const normalized = normalizeGateCode(code)
  if (!normalized || !eventSlug) return null
  return prisma.user.findFirst({
    where: {
      role: 'seguridad_plu_arg',
      eventSlug,
      securityAccessCode: normalized,
    },
    include,
  })
}

/**
 * Devuelve la credencial vigente. Solo rota (código nuevo + versión) cuando
 * `rotate` es true, o cuando no hay una vigente: la primera emisión no es
 * una rotación de un link que ya estaba guardado.
 */
export async function ensureSecurityAccess({
  prisma,
  user,
  event,
  appUrl,
  requestedExpiresAt = null,
  rotate = false,
  passwordHash = null,
  now = new Date(),
  random = secureRandom,
  secret,
}) {
  const closesAt = assertSecurityEventOpen(event, now)
  const current = readStoredSecurityAccess(user, { appUrl, now })
  // Aunque esté vencida, sin `rotate` se devuelve la misma: el mail y el modal
  // no pueden mostrar un código distinto del que acaba de salir.
  if (current && !rotate && !passwordHash) {
    const expiresAt = closesAt && closesAt < current.expiresAt ? closesAt : current.expiresAt
    return {
      ...current,
      expiresAt,
      token: createAccessToken({
        userId: user.id,
        eventId: user.eventId,
        expiresAt,
        version: current.version,
        secret,
      }),
    }
  }

  const expiresAt = resolveAccessLinkExpiry(event, requestedExpiresAt, now)
  const version = Number(user.securityAccessVersion) || 0
  for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt += 1) {
    const code = generateGateCode(random)
    if (code === current?.code) continue
    try {
      await prisma.user.update({
        where: {
          id: user.id,
          eventId: user.eventId,
          status: 'active',
          securityAccessVersion: version,
        },
        data: {
          securityAccessCode: code,
          securityAccessExpiresAt: expiresAt,
          securityAccessVersion: version + 1,
          ...(passwordHash ? { passwordHash, mustChangePassword: false, passwordExpiresAt: null } : {}),
        },
      })
      return {
        code,
        expiresAt,
        version: version + 1,
        expired: false,
        url: buildSecurityAccessUrl(appUrl, user.eventSlug, code),
        token: createAccessToken({
          userId: user.id,
          eventId: user.eventId,
          expiresAt,
          version: version + 1,
          secret,
        }),
      }
    } catch (error) {
      // La restricción única por evento también cubre emisiones simultáneas
      // desde otras instancias, sin una consulta previa por código.
      if (error.code === 'P2002') continue
      if (error.code === 'P2025') {
        throw new HttpError(
          409,
          'El acceso cambió mientras se emitía. Volvé a abrir la credencial.',
          { code: 'security_access_changed' },
        )
      }
      throw error
    }
  }
  throw new HttpError(503, 'No se pudo emitir un código de puerta único.')
}
