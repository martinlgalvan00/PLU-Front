import { createHash, createHmac, randomBytes } from 'node:crypto'
import { getDefaultPermissionsForRole, isEventScopedRole } from '../../src/lib/permissions.js'
import { ACCESS_ROLE_INCLUDE, permissionKeysFromAccessRole } from './accessControlService.js'
import { isStoredAccessCurrent } from './securityAccessCredential.js'

export const SESSION_COOKIE_NAME = 'plu_session'

export const SESSION_DURATION_MS = 1000 * 60 * 60 * 8
/**
 * Tope absoluto de una sesión staff desde su creación. La duración de 8 h es
 * un timeout de inactividad que se renueva con el uso (ver
 * `extendSessionIfActive`); sin un tope absoluto, una sesión que nunca duerme
 * sería infinita, y la contraseña cambiada o el rol recortado deben poder
 * vencer solos aunque la persona siga activa.
 *
 * También es la vigencia de “Recordarme en este dispositivo”: cookie y fila
 * nacen con este techo. Sin el flag, la cookie es de sesión y la fila vence
 * a las 8 h (renovables por actividad hasta este mismo tope).
 */
export const SESSION_ABSOLUTE_MS = 1000 * 60 * 60 * 24 * 7

export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex')
}

function hashOptionalValue(value) {
  if (!value) return null
  // Una IP se adivina (2^32): con clave, como la auditoría (auditoría 10/12).
  const key = String(process.env.AUTH_SECRET ?? '').trim()
  if (key) return createHmac('sha256', key).update(`session-ip:${value}`).digest('hex')
  return createHash('sha256').update(String(value)).digest('hex')
}

function secureCookieEnabled(env = process.env) {
  if (env.SESSION_COOKIE_SECURE === 'true') return true
  if (env.SESSION_COOKIE_SECURE === 'false') return false

  return env.NODE_ENV === 'production'
}

export function getSessionCookieOptions(env = process.env, { remember = false, maxAgeMs = null } = {}) {
  const options = {
    httpOnly: true,
    // 'strict' y no 'lax': esta cookie abre el panel operativo, y con 'lax'
    // viaja en cualquier navegación top-level entrante (un link en un mail, un
    // posteo), que es la ventana que aprovecha un CSRF por navegación.
    //
    // No rompe el acceso por link porque el frontend es una SPA: la navegación
    // inicial solo trae index.html -- no necesita la cookie -- y el `fetch` de
    // /api/auth/me que corre después ya es same-site y sí la manda.
    sameSite: 'strict',
    secure: secureCookieEnabled(env),
    path: '/',
  }
  // Sin remember la cookie es de sesión: al cerrar el browser se pierde,
  // aunque la fila en DB siga viva unas horas. Con remember, Max-Age iguala
  // el tope absoluto de 7 días.
  if (maxAgeMs > 0) options.maxAge = Math.min(maxAgeMs, SESSION_ABSOLUTE_MS)
  else if (remember) options.maxAge = SESSION_ABSOLUTE_MS
  return options
}

export function getClearSessionCookieOptions(env = process.env) {
  const options = getSessionCookieOptions(env)
  delete options.maxAge
  return options
}

/**
 * Renovación deslizante de la sesión staff: mientras haya actividad, la
 * ventana de 8 h se corre hacia adelante. Sin esto, el panel cerraba la
 * sesión a mitad de una acreditación sólo porque pasaron 8 h desde el login,
 * aunque la persona no hubiera dejado de usarlo ni un minuto.
 *
 * Reglas que la mantienen siendo una decisión de seguridad y no una sesión
 * eterna:
 *
 * - Sólo escribe pasada la mitad de la ventana: a lo sumo un UPDATE cada 4 h
 *   por sesión activa, no uno por request.
 * - El tope absoluto (`SESSION_ABSOLUTE_MS`, 7 días desde la creación) manda
 *   sobre la renovación: pasado ese límite hay que volver a hacer login, y el
 *   cambio de contraseña o el recorte de permisos siguen cortando por
 *   revocación como siempre.
 * - Es best-effort: si el UPDATE falla, la sesión simplemente sigue con el
 *   vencimiento que ya tenía.
 */
export async function extendSessionIfActive({ prisma, result, req, res, now = new Date() }) {
  const session = result?.session
  if (!session || !req || !res || typeof prisma?.session?.update !== 'function') return null

  const nowMs = now.getTime()
  const expiresAtMs = session.expiresAt?.getTime?.() ?? 0
  // El puesto de Seguridad no desliza: su sesión vive hasta el cierre del
  // evento (o del acceso) y la cookie es persistente. Lo único que hace falta
  // es que la cookie acompañe a la fila cuando el cierre se movió
  // (`syncSecurityAccessToEventClose`). Antes caía en la ventana de 8 h y, en
  // las últimas 4 h, la cookie pasaba a ser de sesión del navegador.
  if (result?.user?.role === 'seguridad_plu_arg') {
    const token = req.cookies?.[SESSION_COOKIE_NAME]
    const remaining = expiresAtMs - nowMs
    if (token && remaining > 0) {
      res.cookie(SESSION_COOKIE_NAME, token, getSessionCookieOptions(process.env, { maxAgeMs: remaining }))
    }
    return null
  }
  if (expiresAtMs - nowMs > SESSION_DURATION_MS / 2) return null

  const createdAtMs = session.createdAt?.getTime?.() ?? expiresAtMs - SESSION_DURATION_MS
  const nextExpiresMs = Math.min(nowMs + SESSION_DURATION_MS, createdAtMs + SESSION_ABSOLUTE_MS)
  if (nextExpiresMs <= expiresAtMs) return null

  const nextExpiresAt = new Date(nextExpiresMs)
  await prisma.session.update({
    where: { id: session.id },
    data: { expiresAt: nextExpiresAt },
  })

  // La cookie del browser también vencía a las 8 h del login aunque la base
  // ya hubiera extendido la sesión: sin este refresh el navegador la tira y
  // el siguiente request llega anónimo.
  const token = req.cookies?.[SESSION_COOKIE_NAME]
  if (token) {
    // Remaining > 8 h sólo ocurre en sesiones “recordarme” (nacen a 7 días).
    // Las demás nunca tienen más de 8 h por delante porque la renovación
    // deslizante recorta a `now + SESSION_DURATION_MS`.
    const remaining = nextExpiresMs - nowMs
    res.cookie(
      SESSION_COOKIE_NAME,
      token,
      getSessionCookieOptions(process.env, { remember: remaining > SESSION_DURATION_MS }),
    )
  }

  return nextExpiresAt
}

export async function createSession({
  prisma,
  userId,
  req,
  now = new Date(),
  remember = false,
  durationMs: requestedDurationMs = null,
}) {
  const token = randomBytes(32).toString('base64url')
  // `durationMs` es para sesiones atadas a otra vigencia (el puesto de
  // Seguridad vive lo que su acceso de puerta). Nunca pasa el tope absoluto.
  const durationMs =
    requestedDurationMs > 0
      ? Math.min(requestedDurationMs, SESSION_ABSOLUTE_MS)
      : remember
        ? SESSION_ABSOLUTE_MS
        : SESSION_DURATION_MS
  const expiresAt = new Date(now.getTime() + durationMs)

  await prisma.session.create({
    data: {
      tokenHash: hashToken(token),
      userId,
      userAgent: req.get('user-agent') ?? null,
      ipHash: hashOptionalValue(req.ip),
      expiresAt,
      revokedAt: null,
    },
  })

  return { token, expiresAt }
}

function securityTitlesOf(user) {
  const titles = Object.fromEntries(
    (Array.isArray(user?.eventAccess) ? user.eventAccess : [])
      .filter((grant) => grant?.eventSlug && grant?.securityTitle)
      .map((grant) => [grant.eventSlug, grant.securityTitle]),
  )
  return Object.keys(titles).length > 0 ? { securityTitles: titles } : {}
}

export function serializeUser(user) {
  const profileName =
    user.profile?.displayName ??
    [user.profile?.firstName, user.profile?.lastName].filter(Boolean).join(' ').trim()

  const roleKey = user.accessRole?.key ?? user.role
  const rolePermissions =
    permissionKeysFromAccessRole(user.accessRole) ?? getDefaultPermissionsForRole(roleKey)
  const permissions = user.role === 'seguridad_plu_arg'
    ? rolePermissions.filter((key) => key === 'admin.checkin.execute')
    : rolePermissions
  // Preferir el AccessRole completo (con `scope`); si no hay, la clave legacy.
  const scopeSubject = user.accessRole ?? roleKey
  const eventScoped = isEventScopedRole(scopeSubject)

  return {
    id: user.id,
    email: user.email,
    name: profileName || user.email,
    role: user.role,
    roleKey,
    roleLabel: user.accessRole?.name ?? null,
    permissions,
    status: user.status,
    // Entró con una credencial temporal y todavía no eligió una propia. El
    // frontend la usa para forzar la pantalla de cambio; el corte real lo hace
    // `requireAuth` del lado del servidor.
    mustChangePassword: Boolean(user.mustChangePassword),
    eventId: user.eventId ?? null,
    eventSlug: user.eventSlug ?? null,
    // Rol "por evento": solo opera sobre `eventAccess`. Sale del scope del rol
    // (columna `AccessRole.scope`, con fallback a la clave). Sin eventos
    // asignados sigue siendo por evento y no ve nada.
    scope: eventScoped ? 'event' : 'global',
    eventScoped,
    ...(eventScoped
      ? {
          eventAccess: (user.eventAccess ?? []).map(({ eventId, eventSlug, securityTitle }) => ({
            eventId,
            eventSlug,
            ...(securityTitle ? { securityTitle } : {}),
          })),
        }
      : {}),
    // Función dentro de Seguridad por evento («Staff técnico»), para cualquier rol
    // con el evento asignado. No es alcance: solo cómo se muestra la persona.
    ...securityTitlesOf(user),
    // Zona del meet a la que está asignada la cuenta de seguridad. El panel la
    // usa para agrupar el equipo por zona; nulo mientras nadie la asignó.
    securityZoneId: user.securityZoneId ?? null,
    /**
     * El puesto al que está asignada la cuenta, con nombre y alcance.
     *
     * Con sólo el id, quien escanea en la puerta no tenía forma de saber a qué
     * sector está habilitado: leía un QR y o entraba o no, sin poder anticipar
     * cuál. El alcance es además lo que la RPC de canje usa para decidir qué
     * credencial abre ese puesto, así que mostrarlo es mostrar la regla real,
     * no una etiqueta decorativa.
     */
    securityZone: user.securityZone
      ? {
          id: user.securityZone.id,
          name: user.securityZone.name,
          scope: user.securityZone.scope,
          // Turno asignado al puesto: el operador lo ve en "Mi puesto". Nulo =
          // cubre todo el evento.
          shiftStart: user.securityZone.shiftStart ?? null,
          shiftEnd: user.securityZone.shiftEnd ?? null,
        }
      : null,
    lastLoginAt: user.lastLoginAt ?? null,
  }
}

export async function readSession({ prisma, token, now = new Date() }) {
  if (!token) return null

  const tokenHash = hashToken(token)

  // La base es compartida por todas las instancias de Express. Cada pedido
  // relee la sesión, el estado de la cuenta y sus permisos vigentes.
  const session = await prisma.session.findUnique({
    where: { tokenHash },
    include: {
      user: {
        include: {
          profile: true,
          accessRole: { include: ACCESS_ROLE_INCLUDE },
          // Va en la misma consulta que ya resuelve la sesión: es un join más,
          // no un request extra por cada escaneo.
          securityZone: { select: { id: true, name: true, scope: true, shiftStart: true, shiftEnd: true } },
        },
      },
    },
  })

  if (
    !session ||
    session.revokedAt ||
    session.expiresAt <= now ||
    session.user?.status !== 'active' ||
    session.user?.accessRole?.active === false
  ) {
    return null
  }

  // Mismo corte que el login: la puerta no sigue abierta porque la sesión se
  // haya abierto antes de que venciera el acceso.
  if (
    session.user.role === 'seguridad_plu_arg' &&
    session.user.securityAccessExpiresAt &&
    !isStoredAccessCurrent(session.user, now)
  ) {
    return null
  }

  // Los eventos asignados se leen SOLO para cuentas de rol por evento y para el
  // Administrador general (que puede figurar en el equipo de Seguridad de un
  // evento, con su función). El resto del staff -- la cuenta de puerta en cada
  // escaneo -- no toca la tabla. Sin relationJoins, un `include` sería otra
  // consulta igual, pero para TODAS las cuentas: por eso va acá y acotado.
  const staffUser = session.user
  const eventScoped = isEventScopedRole(staffUser.accessRole ?? staffUser.role)
  const generalAdmin = (staffUser.accessRole?.key ?? staffUser.role) === 'admin_plu_arg'
  if (eventScoped || generalAdmin) {
    staffUser.eventAccess =
      typeof prisma.userEventAccess?.findMany === 'function'
        ? await prisma.userEventAccess.findMany({
            where: { userId: staffUser.id },
            select: { eventId: true, eventSlug: true, securityTitle: true },
          })
        : (staffUser.eventAccess ?? [])
  }

  return {
    session,
    user: serializeUser(staffUser),
  }
}

export async function readSessionFromRequest({ prisma, req }) {
  return readSession({ prisma, token: req.cookies?.[SESSION_COOKIE_NAME] })
}

export async function revokeSession({ prisma, token, now = new Date() }) {
  if (!token) return

  const tokenHash = hashToken(token)

  await prisma.session.updateMany({
    where: { tokenHash, revokedAt: null },
    data: { revokedAt: now },
  })
}

/**
 * Corta todas las sesiones abiertas de un usuario y exige volver a autenticarse.
 */
export async function revokeSessionsForUser({ prisma, userId, now = new Date() }) {
  if (!userId) return 0
  if (typeof prisma.session?.updateMany !== 'function') return 0

  const result = await prisma.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: now },
  })

  return result?.count ?? 0
}
