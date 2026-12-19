import { Router } from 'express'
import {
  acceptStaffInvitationSchema,
  changeOwnPasswordSchema,
  confirmEmailChangeSchema,
  createSecurityAccessLinkSchema,
  createSecurityUserSchema,
  createSecurityUsersBulkSchema,
  deactivateAllSecurityUsersSchema,
  loginSchema,
  requestEmailChangeSchema,
  securityGateSchema,
  updateSecurityUserProfileSchema,
  updateSecurityUserStatusSchema,
} from '../../src/lib/schemas/auth.js'
import { isPendingInviteEmail, PENDING_INVITE_NAME } from '../../src/lib/staffInvitationRoute.js'
import { buildSecurityGatePath } from '../../src/lib/securityGateRoute.js'
import { HttpError } from '../lib/errors.js'
import {
  doorLoginAllowedHere,
  OFFICIAL_APP_URL,
  resolveDoorAccessAppUrl,
} from '../lib/deploymentEnvironment.js'
import { createBrevoAdapter } from '../modules/notifications/brevoAdapter.js'
import { createSecurityAccessNotificationService } from '../modules/notifications/securityAccessNotificationService.js'
import { createStaffAccountNotificationService } from '../modules/notifications/staffAccountNotificationService.js'
import { createSupabaseNotificationRepository } from '../modules/notifications/supabaseNotificationRepository.js'
import {
  anonymousIdentityId,
  recordOperationalAuditEvent,
  requestAuditMetadata,
} from '../modules/audit/operationalAuditWriter.js'
import {
  ensureSecurityAccess,
  findSecurityUserByDoorCode,
  isStoredAccessCurrent,
  readStoredSecurityAccess,
} from '../services/securityAccessCredential.js'
import { accessTokenMatchesVersion, verifyAccessToken } from '../services/securityAccessToken.js'
import {
  ACCESS_ACTIVITY_SESSION_SCAN_LIMIT,
  ACCESS_INVITE_TEMPLATE,
  classifyAppLink,
  readLastLoginMethods,
  summarizeAccessActivity,
  summarizeAccessInvites,
} from '../services/securityAccessActivity.js'
import {
  createStaffEmailChangeToken,
  verifyStaffEmailChangeToken,
} from '../services/staffEmailChangeToken.js'
import {
  readStaffInvitationSubject,
  verifyStaffInvitationToken,
} from '../services/staffInvitationToken.js'
import {
  assertSecurityEventOpen,
  requireOpenSecurityEvent,
  requireSupabaseEvent,
} from '../services/securityEventService.js'
import { validateBody } from '../lib/validate.js'
import { requireAuth, requirePermission } from '../middleware/auth.js'
import {
  authLimiter,
  securityGateLimiter,
  staffLimiter,
  staffLoginAccountLimiter,
  staffLoginIpLimiter,
} from '../middleware/rateLimit.js'
import { passwordHashShedder } from '../middleware/loadShedder.js'
import {
  assertIdentityNotLocked,
  clearIdentityFailures,
  IDENTITY_SCOPES,
  registerIdentityFailure,
} from '../lib/defense/identityGuard.js'
import { resolveOAuthUser, serializeOAuthUser } from '../services/oauthUserService.js'
import {
  generateTempPassword,
  hashPassword,
  isTempPasswordExpired,
  verifyPassword,
} from '../services/passwordService.js'
import { ensureSupabaseSessionToken } from '../services/supabaseAuthBridge.js'
import { verifyAthletePasswordForDoor } from '../services/securityAthletePassword.js'
import { ACCESS_ROLE_INCLUDE, permissionKeysFromAccessRole } from '../services/accessControlService.js'
import { assertEventAccess, isEventScoped } from '../lib/eventScope.js'
import {
  createSession,
  getClearSessionCookieOptions,
  getSessionCookieOptions,
  readSessionFromRequest,
  revokeSession,
  revokeSessionsForUser,
  serializeUser,
  SESSION_COOKIE_NAME,
} from '../services/sessionService.js'
import { athleteEmailExists, ensureAthleteForStaff } from '../services/staffAthleteBridge.js'
import {
  ATHLETE_SESSION_COOKIE_NAME,
  createAthleteSession,
  getAthleteSessionCookieOptions,
} from '../services/athleteSessionService.js'
import { logger } from '../lib/logger.js'
import { mapWithConcurrency } from '../lib/concurrency.js'

const invalidCredentials = () => new HttpError(401, 'Credenciales invalidas.')
// Altas simultáneas del equipo de Seguridad en un lote (ver /security-users/bulk).
const SECURITY_PROVISION_CONCURRENCY = 4

function splitName(name) {
  const [firstName, ...rest] = name.trim().split(/\s+/)
  return { firstName, lastName: rest.join(' ') || firstName }
}

function deriveSecurityNameFromEmail(email) {
  const localPart = String(email ?? '').split('@')[0] ?? ''
  const words = localPart
    .replace(/[._-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .trim()
  if (words.length >= 3) return words
  return words ? `Personal ${words}` : 'Personal Seguridad'
}

export function createAuthRoutes({
  getPrisma,
  getSupabaseAdmin,
  auth0JwtCheck,
  brevo,
  notificationRepository,
  env,
} = {}) {
  const router = Router()
  // Equipo de puerta (cuentas seguridad_plu_arg de un evento). `admin.users.write` está
  // reservado a Super Admin y Administrador; un organizador gestiona SOLO el equipo de
  // sus eventos con `admin.event_team.write`, y cada handler verifica el evento.
  const manageUsersGuard = requirePermission('admin.users.write', { prisma: getPrisma() }, {
    eventScoped: true,
    scopedPermissions: ['admin.event_team.write'],
  })

  function auditClient() {
    try {
      return getSupabaseAdmin?.() ?? null
    } catch {
      return null
    }
  }

  function recordIdentity(event, req) {
    return recordOperationalAuditEvent(auditClient(), {
      source: 'identity',
      ...event,
      metadata: requestAuditMetadata(req, event.metadata),
    })
  }

  function recordFailedLogin(req, email, reason, method = 'password') {
    return recordIdentity(
      {
        action: 'auth.login_failed',
        entityType: 'staff_user',
        entityId: anonymousIdentityId('email', email),
        actorType: 'anonymous',
        status: 'failed',
        severity: 'warning',
        metadata: { method, reason },
      },
      req,
    )
  }

  // Los eventos viven en Supabase (public.events, id uuid). El panel entrega
  // ese uuid como eventId al dar de alta seguridad, asi que la validacion y
  // los datos del evento (slug/title/endsAt para credenciales y scoping)
  // salen de Supabase, no de la tabla Prisma Event (legacy, sin poblar). La
  // resolucion vive en securityEventService (compartida con el job de ciclo
  // de vida); aca solo inyectamos el cliente admin.
  const resolveEvent = (eventId) => requireSupabaseEvent(getSupabaseAdmin?.(), eventId)

  // `brevo` y `notificationRepository` solo se inyectan desde los tests. En
  // producción llegaban undefined, con lo cual el aviso de acceso caía al
  // camino en memoria: no se enviaba ni quedaba registrado, y el alta se
  // apoyaba silenciosamente en mostrar las credenciales en pantalla. Se
  // construyen acá cuando no vienen dados. Sin Supabase se sigue sin
  // repositorio (modo degradado) en vez de romper el armado de la app.
  function resolveNotificationRepository() {
    if (notificationRepository) return notificationRepository
    try {
      const client = getSupabaseAdmin?.()
      return client ? createSupabaseNotificationRepository(client) : null
    } catch {
      return null
    }
  }

  const notifySecurityAccess = createSecurityAccessNotificationService({
    repository: resolveNotificationRepository(),
    brevo: brevo ?? createBrevoAdapter({ env: env ?? process.env }),
    env: env ?? process.env,
  })
  const staffNotifications = createStaffAccountNotificationService({
    repository: resolveNotificationRepository(),
    brevo: brevo ?? createBrevoAdapter({ env: env ?? process.env }),
    env: env ?? process.env,
  })
  // Links y códigos de puerta: siempre al sitio oficial, aunque el panel se
  // use desde una preview (ver resolveDoorAccessAppUrl).
  const configuredAppUrl = (
    resolveDoorAccessAppUrl(env ?? process.env) ||
    env?.VITE_APP_URL ||
    process.env.VITE_APP_URL ||
    ''
  ).replace(/\/$/, '')
  const accessLinkSecret = env?.AUTH_SECRET ?? process.env.AUTH_SECRET

  // Administrador de Seguridad (coordinador_seguridad, activo) con el evento
  // asignado. Lo usa el login del link de la puerta para aceptar su clave de atleta.
  // También el Administrador general (admin_plu_arg) que figura en el equipo de
  // Seguridad de ESE evento (UserEventAccess): si recupera su clave de atleta,
  // el link del evento le sigue abriendo aunque su clave de panel sea otra.
  async function coordinatesSecurityOfEvent(prisma, user, eventSlug) {
    const key = user?.accessRole?.key
    if (!['coordinador_seguridad', 'admin_plu_arg'].includes(key) || user.accessRole.active === false) {
      return false
    }
    const access = await prisma.userEventAccess.findFirst({
      where: { userId: user.id, eventSlug },
      select: { id: true },
    })
    return Boolean(access)
  }

  // Ventana de protección contra el doble clic en "Reenviar por email". Sin
  // rotar, el link es el mismo y la clave de idempotencia (derivada del token)
  // también: el despachador devolvía el estado del envío anterior (`sent`) y la
  // ruta lo contaba como enviado sin mandar nada. Cada ventana es un envío
  // nuevo; dentro de la misma, un segundo clic no repite el mail.
  const SECURITY_RESEND_WINDOW_MS = 2 * 60 * 1000
  const resendWindow = () => Math.floor(Date.now() / SECURITY_RESEND_WINDOW_MS)

  function resolveAppUrl(req) {
    if (configuredAppUrl) return configuredAppUrl
    const origin = req?.get?.('origin') ?? ''
    return /^https?:\/\//i.test(origin) ? origin.replace(/\/$/, '') : ''
  }

  function createPersonalAccess(user, event, req, requestedExpiresAt = null, options = {}) {
    return ensureSecurityAccess({
      prisma: getPrisma(),
      user,
      event,
      appUrl: resolveAppUrl(req),
      requestedExpiresAt,
      ...options,
      secret: accessLinkSecret,
    })
  }

  async function prepareNewAccess(record, event, req) {
    try {
      const rotate = Boolean(readStoredSecurityAccess(record)?.expired)
      const access = await createPersonalAccess(record, event, req, null, {
        rotate,
      }).catch(async (error) => {
        if (error?.details?.code !== 'security_access_changed') throw error
        const current = await getPrisma().user.findUnique({ where: { id: record.id } })
        if (current?.status === 'active' && current.eventId === event.id && isStoredAccessCurrent(current)) {
          return createPersonalAccess(current, event, req)
        }
        throw error
      })
      if (rotate) await revokeSessionsForUser({ prisma: getPrisma(), userId: record.id })
      return {
        accessUrl: access.url,
        accessCode: access.code,
        expiresAt: access.expiresAt.toISOString(),
        accessVersion: access.version,
      }
    } catch (error) {
      logger.warn('security.access_issue_failed', { userId: record.id, eventId: event.id, code: error.code })
      return { accessError: true }
    }
  }

  const revokedSecurityCredential = {
    securityAccessCode: null,
    securityAccessExpiresAt: null,
    securityAccessVersion: { increment: 1 },
  }

  const gateUserInclude = {
    profile: true,
    accessRole: { include: ACCESS_ROLE_INCLUDE },
    securityZone: {
      select: { id: true, name: true, scope: true, shiftStart: true, shiftEnd: true },
    },
  }

  // La puerta cerrada en las previews (ver doorLoginAllowedHere). Se corta
  // antes de mirar credenciales: es una regla del deployment, no de la cuenta,
  // así que no revela nada y no gasta un bcrypt.
  function assertDoorLoginDeployment() {
    if (doorLoginAllowedHere(env ?? process.env)) return
    const host = new URL(OFFICIAL_APP_URL).host
    throw new HttpError(403, `Este acceso funciona solo en ${host}`, {
      code: 'door_login_production_only',
      appUrl: OFFICIAL_APP_URL,
    })
  }

  async function denyGate(req, entityId, reason) {
    await recordIdentity(
      {
        action: 'auth.login_failed',
        entityType: 'staff_user',
        entityId,
        actorType: 'anonymous',
        status: 'failed',
        severity: 'warning',
        metadata: { method: 'security_gate', reason },
      },
      req,
    )
    return new HttpError(401, 'Credencial inválida o vencida.')
  }

  // Crea una cuenta seguridad_plu_arg con password temporal. Compartido por
  // el alta individual y la masiva -- el caller ya validó que el evento
  // existe y (para el alta individual) que el email no está tomado.
  async function requireSecurityAccessRole(prisma) {
    const role = await prisma.accessRole.findUnique({
      where: { key: 'seguridad_plu_arg' },
      include: ACCESS_ROLE_INCLUDE,
    })
    if (!role?.active || permissionKeysFromAccessRole(role)?.includes('admin.checkin.execute') === false) {
      throw new HttpError(
        409,
        'El rol de Seguridad necesita el permiso de registrar ingresos para habilitar cuentas.',
        { code: 'security_role_unavailable' },
      )
    }
  }

  function assertStationLoginAllowed(user) {
    if (user.accessRole?.active === false || !serializeUser(user).permissions.includes('admin.checkin.execute')) {
      throw new HttpError(403, 'Esta cuenta no tiene habilitado el ingreso al puesto.', {
        code: 'security_role_unavailable',
      })
    }
  }

  /**
   * Vigencia de la sesión de un puesto: hasta que venza su acceso de puerta o
   * cierre el evento, lo que llegue antes. Sin acceso guardado (login por un
   * link viejo) queda null y la sesión cae a las 8 h renovables de siempre.
   */
  function securityStationLifetimeMs(user, closesAt, now = Date.now()) {
    const limits = [readStoredSecurityAccess(user)?.expiresAt, closesAt]
      .map((value) => (value ? new Date(value).getTime() : Number.NaN))
      .filter((value) => Number.isFinite(value))
    if (!limits.length) return null
    const remaining = Math.min(...limits) - now
    return remaining > 0 ? remaining : null
  }

  function canReuseSecurityUser(req, user, eventId) {
    return user?.role === 'seguridad_plu_arg' &&
      (user.eventId === eventId || (!user.eventId && !isEventScoped(req)))
  }

  const securityUserInclude = {
    profile: true,
    securityZone: {
      select: { id: true, name: true, scope: true, shiftStart: true, shiftEnd: true },
    },
  }

  async function resolveSecurityZoneForEvent(prisma, eventId, zoneId) {
    if (!zoneId) return null
    const zone = await prisma.eventSecurityZone?.findUnique({ where: { id: zoneId } })
    if (!zone || zone.eventId !== eventId) {
      throw new HttpError(400, 'La zona seleccionada no pertenece a este evento.')
    }
    return zone
  }

  async function provisionSecurityUser(
    prisma,
    { name, email, event, existing = null, zoneId = null },
  ) {
    const explicitName = typeof name === 'string' ? name.trim() : ''
    const resolvedName = explicitName || deriveSecurityNameFromEmail(email)
    const { firstName, lastName } = splitName(resolvedName)

    if (existing) {
      // Reactivarla o traerla de otro evento es darle un acceso nuevo: sale
      // con contraseña temporal propia, igual que un alta, y la vieja deja de
      // servir. Volver a cargar una cuenta activa del mismo evento (el lote que
      // "no cargó") no la toca: el mail que ya salió sigue siendo válido.
      const reactivated = existing.status !== 'active' || existing.eventId !== event.id
      const reissuedPassword = reactivated ? generateTempPassword() : null
      if (reactivated) {
        await revokeSessionsForUser({ prisma, userId: existing.id })
      }
      const shouldUpdateProfile = explicitName.length > 0 || !existing.profile
      const updated = await prisma.user.update({
        where: { id: existing.id, role: 'seguridad_plu_arg', eventId: existing.eventId, status: existing.status },
        data: {
          status: 'active',
          eventId: event.id,
          eventSlug: event.slug,
          ...(zoneId ? { securityZone: { connect: { id: zoneId } } } : {}),
          ...(reissuedPassword
            ? {
                ...revokedSecurityCredential,
                passwordHash: await hashPassword(reissuedPassword),
                mustChangePassword: false,
                passwordExpiresAt: null,
              }
            : {}),
          accessRole: { connect: { key: 'seguridad_plu_arg' } },
          ...(shouldUpdateProfile
            ? {
                profile: {
                  upsert: {
                    create: { firstName, lastName },
                    update: { firstName, lastName },
                  },
                },
              }
            : {}),
        },
        include: securityUserInclude,
      })
      // `record` es la fila tal cual: trae el código de acceso que la cuenta ya
      // tenía. `serializeUser` lo descarta, y sin verlo `ensureSecurityAccess`
      // emite uno nuevo y el link que ya se había mandado deja de servir.
      return {
        user: serializeUser(updated),
        record: updated,
        tempPassword: reissuedPassword,
        reused: true,
      }
    }

    const tempPassword = generateTempPassword()
    const passwordHash = await hashPassword(tempPassword)

    try {
      const created = await prisma.user.create({
        data: {
          email,
          passwordHash,
          role: 'seguridad_plu_arg',
          accessRole: { connect: { key: 'seguridad_plu_arg' } },
          status: 'active',
          eventId: event.id,
          eventSlug: event.slug,
          ...(zoneId ? { securityZone: { connect: { id: zoneId } } } : {}),
          profile: { create: { firstName, lastName } },
        },
        include: securityUserInclude,
      })
      return { user: serializeUser(created), record: created, tempPassword, reused: false }
    } catch (error) {
      if (error.code !== 'P2002') throw error
      const current = await prisma.user.findUnique({ where: { email }, include: securityUserInclude })
      if (current?.role === 'seguridad_plu_arg' && current.eventId === event.id && current.status === 'active') {
        return { user: serializeUser(current), record: current, tempPassword: null, reused: true }
      }
      throw new HttpError(409, 'La cuenta cambió durante el alta. Volvé a revisar el equipo.', {
        code: current?.role === 'seguridad_plu_arg' && current.eventId !== event.id ? 'other_event' : 'exists',
      })
    }
  }

  // El alta y la credencial se guardan antes de intentar el envío.
  async function dispatchAccessEmail(sendEmail, payload) {
    if (!sendEmail) return { emailed: false, emailStatus: 'not_requested' }
    if (!payload.accessUrl) return { emailed: false, emailStatus: 'missing_access' }
    if (!/^https?:\/\//i.test(payload.accessUrl)) return { emailed: false, emailStatus: 'unavailable' }
    try {
      const result = await notifySecurityAccess(payload)
      const status = result?.status ?? result?.emailLog?.status
      if (status === 'sent' || status === 'delivered') {
        const emailStatus = status === 'delivered' ? 'delivered' : result.created === false ? 'recent' : 'accepted'
        return { emailed: true, emailStatus }
      }
      const emailStatus = {
        bounced: 'blocked',
        suppressed: 'blocked',
        skipped: 'unavailable',
        processing: 'processing',
        retrying: 'processing',
        duplicate: 'processing',
      }[status] ?? 'failed'
      return { emailed: false, emailStatus }
    } catch {
      return { emailed: false, emailStatus: 'failed' }
    }
  }

  const emailConcurrency = Math.max(1, Number(process.env.EMAIL_BROADCAST_CONCURRENCY) || 8)

  function welcomeEmailKey(userId, version) {
    const first = `email:security-access:${userId}`
    return version > 1 ? `${first}:${version}` : first
  }

  // Vista previa de la invitación: le dice a quien abre el enlace para quién es
  // y con qué rol queda, antes de elegir la clave. Exige el mismo token firmado
  // que el alta, así que sólo lo ve quien ya tiene el enlace.
  router.get('/staff-invitation', authLimiter, async (req, res, next) => {
    try {
      const token = typeof req.query.token === 'string' ? req.query.token.trim() : ''
      const userId =
        token.length >= 40 && token.length <= 2000 ? readStaffInvitationSubject(token) : null
      const user = userId
        ? await getPrisma().user.findUnique({
            where: { id: userId },
            include: { profile: true, accessRole: { include: ACCESS_ROLE_INCLUDE } },
          })
        : null
      const payload = user
        ? verifyStaffInvitationToken(token, {
            credentialHash: user.passwordHash,
            secret: accessLinkSecret,
          })
        : null

      if (
        payload?.uid !== user?.id ||
        user?.mustChangePassword !== true ||
        !['active', 'invited'].includes(user.status) ||
        isTempPasswordExpired(user)
      ) {
        throw new HttpError(400, 'La invitación es inválida, ya fue utilizada o venció.', {
          code: 'staff_invitation_invalid',
        })
      }

      const serialized = serializeUser(user)
      // Invitación abierta: la cuenta todavía no tiene email propio, así que no
      // se devuelve el reservado y la página pide nombre y email.
      const needsProfile = isPendingInviteEmail(user.email)
      res.json({
        invitation: {
          needsProfile,
          name: serialized.name === PENDING_INVITE_NAME ? '' : serialized.name,
          email: needsProfile ? '' : serialized.email,
          roleName: user.accessRole?.name ?? serialized.roleKey ?? null,
          expiresAt: payload ? new Date(payload.exp * 1000).toISOString() : null,
        },
      })
    } catch (error) {
      next(error)
    }
  })

  router.post(
    '/accept-staff-invitation',
    authLimiter,
    validateBody(acceptStaffInvitationSchema),
    async (req, res, next) => {
      try {
        const prisma = getPrisma()
        const { token, password } = req.validatedBody
        const userId = readStaffInvitationSubject(token)
        const user = userId
          ? await prisma.user.findUnique({
              where: { id: userId },
              include: {
                profile: true,
                accessRole: { include: ACCESS_ROLE_INCLUDE },
                // El puesto de seguridad viaja con la sesión: sin esto, quien
                // escanea no sabe a qué sector está habilitado hasta el
                // siguiente request.
                securityZone: {
                  select: { id: true, name: true, scope: true, shiftStart: true, shiftEnd: true },
                },
              },
            })
          : null
        const payload = user
          ? verifyStaffInvitationToken(token, {
              credentialHash: user.passwordHash,
              secret: accessLinkSecret,
            })
          : null
        const canAccept =
          payload?.uid === user?.id &&
          user?.role !== 'seguridad_plu_arg' &&
          user.mustChangePassword === true &&
          ['active', 'invited'].includes(user.status) &&
          !isTempPasswordExpired(user)

        if (!canAccept) {
          await recordIdentity(
            {
              action: 'auth.invitation_failed',
              entityType: 'staff_user',
              entityId: anonymousIdentityId('invitation', token),
              actorType: 'anonymous',
              status: 'failed',
              severity: 'warning',
              metadata: { reason: 'invalid_expired_or_used' },
            },
            req,
          )
          throw new HttpError(400, 'La invitación es inválida, ya fue utilizada o venció.', {
            code: 'staff_invitation_invalid',
          })
        }

        // Invitación abierta: el email y el nombre los elige quien abre el
        // enlace. En una nominal se ignoran (la identidad ya la fijó el admin).
        let identity = {}
        if (isPendingInviteEmail(user.email)) {
          const { name, email } = req.validatedBody
          if (!name || !email || isPendingInviteEmail(email)) {
            throw new HttpError(400, 'Completá tu nombre y tu email para activar la cuenta.', {
              code: 'staff_invitation_profile_required',
            })
          }
          // Mensaje genérico a propósito: no confirma qué emails ya tienen cuenta.
          // Tampoco el de un atleta: el email de una invitación abierta lo tipea
          // quien abre el enlace, sin confirmarlo, y el puente staff → atleta
          // (/athlete-session) une por email. Quien ya es atleta entra al staff
          // con una invitación nominal, que llega a su casilla.
          const emailTaken =
            (await prisma.user.findUnique({ where: { email } })) ||
            // Sin Supabase el puente tampoco abre (503): no hay nada que cruzar.
            (Boolean(auditClient()) && (await athleteEmailExists(auditClient(), email)))
          if (emailTaken) {
            throw new HttpError(409, 'No pudimos usar ese email. Probá con otro.', {
              code: 'staff_invitation_email_unavailable',
            })
          }
          const [firstName, ...rest] = name.split(/\s+/)
          const lastName = rest.join(' ') || firstName
          identity = {
            email,
            profile: {
              update: { firstName, lastName, displayName: `${firstName} ${lastName}`.trim() },
            },
          }
        }

        const now = new Date()
        await revokeSessionsForUser({ prisma, userId: user.id, now })
        let updated
        try {
          updated = await prisma.user.update({
            where: { id: user.id },
            data: {
              ...identity,
              passwordHash: await hashPassword(password),
              mustChangePassword: false,
              passwordExpiresAt: null,
              status: 'active',
              lastLoginAt: now,
            },
            include: {
              profile: true,
              accessRole: { include: ACCESS_ROLE_INCLUDE },
              // El puesto de seguridad viaja con la sesión: sin esto, quien
              // escanea no sabe a qué sector está habilitado hasta el
              // siguiente request.
              securityZone: {
                select: { id: true, name: true, scope: true, shiftStart: true, shiftEnd: true },
              },
            },
          })
        } catch (error) {
          // Dos personas completando el mismo email a la vez: gana la primera.
          if (error?.code === 'P2002') {
            throw new HttpError(409, 'No pudimos usar ese email. Probá con otro.', {
              code: 'staff_invitation_email_unavailable',
            })
          }
          throw error
        }
        const session = await createSession({ prisma, userId: user.id, req, now })
        const serialized = serializeUser(updated)
        const supabaseAuth = await ensureSupabaseSessionToken({
          admin: auditClient(),
          email: serialized.email,
          permissions: serialized.permissions,
          role: serialized.roleKey,
        })

        await recordIdentity(
          {
            action: 'auth.invitation_accepted',
            entityType: 'staff_user',
            entityId: user.id,
            actorType: 'staff',
            actorId: user.id,
            status: 'succeeded',
            severity: 'success',
            metadata: { roleKey: serialized.roleKey },
          },
          req,
        )

        res
          .cookie(SESSION_COOKIE_NAME, session.token, getSessionCookieOptions())
          .json({ user: serialized, supabaseAuth })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Tres capas antes de llegar al bcrypt, y el orden importa:
   *
   *   `staffLoginIpLimiter` / `staffLoginAccountLimiter` — cuota por IP (amplia)
   *                            y por IP + email, con estado compartido entre
   *                            instancias (ver `middleware/rateLimit.js`).
   *   `passwordHashShedder` — techo de hasheos simultáneos por instancia. Frena
   *                            el ataque distribuido que respeta la cuota de
   *                            cada IP pero satura el CPU con todas juntas.
   *   `assertIdentityNotLocked` — bloqueo por cuenta, adentro del handler porque
   *                            necesita el email ya validado por el schema.
   *
   * El bloqueo por cuenta se consulta **antes** de `verifyPassword`: bcryptjs
   * con coste 12 son ~250 ms de un solo hilo, así que dejarlo correr en un
   * intento que ya sabemos que vamos a rechazar convierte el login en el
   * amplificador de DoS más barato del sistema.
   */
  router.post(
    '/login',
    staffLoginIpLimiter,
    staffLoginAccountLimiter,
    passwordHashShedder,
    validateBody(loginSchema),
    async (req, res, next) => {
      try {
        const prisma = getPrisma()
        const { email, password, eventSlug, remember = false } = req.validatedBody
        if (eventSlug) assertDoorLoginDeployment()
        const identity = {
          scope: IDENTITY_SCOPES.staffLogin,
          identity: email,
          deps: { getSupabaseAdmin },
          env,
        }

        await assertIdentityNotLocked(identity)

        const user = await prisma.user.findUnique({
          where: { email },
          include: {
            profile: true,
            accessRole: { include: ACCESS_ROLE_INCLUDE },
            securityZone: {
              select: { id: true, name: true, scope: true, shiftStart: true, shiftEnd: true },
            },
          },
        })

        // La comparación se hace SIEMPRE, incluso sin usuario: si cortáramos por
        // short-circuit, un email inexistente respondería sin pagar el bcrypt y
        // el tiempo de respuesta revelaría qué cuentas existen.
        let passwordMatches = await verifyPassword(password, user?.passwordHash)

        // Puerta: quien ya es atleta entra al puesto con su contraseña de atleta
        // (mismo mail, casilla probada). Solo en el link de su evento, para que
        // esa clave no abra la cuenta de puerta desde /acceder.
        // Se prueba en TODO login fallido desde el link de un evento, sea quien
        // sea el mail, y el resultado solo cuenta para su cuenta de puerta: si
        // se probara solo para las cuentas de seguridad del evento, el tiempo
        // extra de esa verificación delataría quién está en el equipo.
        let athletePassword = false
        if (!passwordMatches && eventSlug) {
          const athleteMatches = await verifyAthletePasswordForDoor(getSupabaseAdmin?.(), {
            email,
            password,
          })
          // El Administrador de Seguridad de ESE evento también: la consulta a
          // UserEventAccess corre solo si la clave de atleta ya coincidió, para
          // no sumar tiempo a los rechazos.
          athletePassword =
            athleteMatches &&
            user?.status === 'active' &&
            ((user.role === 'seguridad_plu_arg' &&
              Boolean(user.eventSlug) &&
              user.eventSlug === eventSlug) ||
              (await coordinatesSecurityOfEvent(prisma, user, eventSlug)))
          passwordMatches = athletePassword
        }

        if (!user || user.status !== 'active' || !passwordMatches) {
          // Se cuenta el fallo incluso cuando la cuenta no existe: si sólo
          // contáramos los emails reales, la presencia o ausencia del bloqueo
          // después de cinco intentos delataría qué casillas están dadas de alta.
          await registerIdentityFailure(identity)
          await recordFailedLogin(req, email, 'invalid_credentials')
          next(invalidCredentials())
          return
        }

        // El aviso de vencimiento se da recién acá, con la contraseña ya
        // validada: quien lo ve es porque tenía la credencial correcta, así que
        // no revela la existencia de ninguna cuenta. Decirlo importa -- con el
        // 401 genérico la persona reintenta creyendo que se equivocó al copiar.
        if (isTempPasswordExpired(user)) {
          await recordFailedLogin(req, email, 'temporary_credential_expired')
          next(
            new HttpError(401, 'Tu invitación venció. Pedile al administrador que te la reenvíe.', {
              code: 'temp_password_expired',
            }),
          )
          return
        }

        // El alcance por evento pertenece a la cuenta, no al nombre del rol.
        // Esto también cubre futuros roles personalizados de operación.
        if (user.eventId && user.eventSlug !== eventSlug) {
          // La contraseña es correcta: no es un fallo para el bloqueo de la
          // cuenta. Contarlo bloqueaba la clave de la puerta a quien entraba
          // por /acceder (auditoría 10/12).
          await recordFailedLogin(req, email, 'event_scope_mismatch')
          // La contraseña ya se validó (igual que el aviso de invitación
          // vencida de arriba): decir que es una cuenta de puerta no revela
          // nada a quien no la tenga. Con el 401 genérico la persona de
          // seguridad que entraba por /acceder creía que la clave estaba mal.
          next(
            new HttpError(
              401,
              'Esta cuenta es de la puerta de un evento: entrá desde su link de seguridad.',
              { code: 'event_scope_mismatch', eventSlug: user.eventSlug },
            ),
          )
          return
        }

        let securityClosesAt = null
        if (user.role === 'seguridad_plu_arg') {
          res.set('Cache-Control', 'no-store')
          assertStationLoginAllowed(user)
          ;({ closesAt: securityClosesAt } = await requireOpenSecurityEvent(getSupabaseAdmin?.(), user, eventSlug))
        }

        // La contraseña de puerta comparte el vencimiento del acceso personal.
        if (
          user.role === 'seguridad_plu_arg' &&
          user.securityAccessExpiresAt &&
          !isStoredAccessCurrent(user)
        ) {
          await recordFailedLogin(req, email, 'security_access_expired')
          next(
            new HttpError(401, 'Tu acceso de puerta venció. Pedile al administrador uno nuevo.', {
              code: 'security_access_expired',
            }),
          )
          return
        }

        // Credencial correcta: se limpia el contador de fallos. El nivel de la
        // escalera no se resetea (ver `clear_identity_failures` en la migración):
        // acertar una vez después de un bloqueo largo es justo lo que consigue
        // quien dio con la contraseña, no motivo para perdonarle el historial.
        await clearIdentityFailures(identity)

        // El puesto que entra con contraseña dura lo mismo que el que entra
        // por link o código (ver /security-gate): hasta que venza su acceso o
        // cierre el evento, con cookie persistente. Con 8 h renovables y
        // cookie de sesión, una noche con la pantalla apagada lo deslogueaba.
        const loginNow = new Date()
        const stationLifetimeMs =
          user.role === 'seguridad_plu_arg'
            ? securityStationLifetimeMs(user, securityClosesAt, loginNow.getTime())
            : null
        const session = await createSession({
          prisma,
          userId: user.id,
          req,
          remember,
          ...(stationLifetimeMs ? { now: loginNow, durationMs: stationLifetimeMs } : {}),
        })

        await prisma.user.update({
          where: { id: user.id },
          data: { lastLoginAt: new Date() },
        })

        const serialized = serializeUser(user)
        const supabaseAuth = serialized.eventId || serialized.eventSlug ? null : await ensureSupabaseSessionToken({
          admin: auditClient(),
          email: serialized.email,
          permissions: serialized.permissions,
          role: serialized.roleKey,
        })

        await recordIdentity(
          {
            action: 'auth.login_succeeded',
            entityType: 'staff_user',
            entityId: user.id,
            actorType: 'staff',
            actorId: user.id,
            status: 'succeeded',
            severity: 'success',
            metadata: {
              method: athletePassword ? 'athlete_password' : 'password',
              roleKey: serialized.roleKey,
              remember,
            },
          },
          req,
        )

        res
          .cookie(
            SESSION_COOKIE_NAME,
            session.token,
            getSessionCookieOptions(env, { remember, maxAgeMs: stationLifetimeMs }),
          )
          .json({ user: serialized, supabaseAuth })
      } catch (error) {
        next(error)
      }
    },
  )

  // Probe de bootstrap: sin sesión responde 200 + user null (no 401) para
  // no ensuciar la consola del navegador en cada visita anónima al login.
  router.get('/me', async (req, res, next) => {
    try {
      const prisma = getPrisma()
      const result = await readSessionFromRequest({ prisma, req })
      res.set('Cache-Control', 'no-store')
      if (result?.user.role === 'seguridad_plu_arg') {
        try {
          await requireOpenSecurityEvent(getSupabaseAdmin?.(), result.user)
        } catch (error) {
          // Una caída de Supabase no es "evento cerrado": el puesto tiene que
          // poder restaurar la sesión (y seguir offline). El cierre lo vuelve
          // a exigir /checkin/station, la única ruta que opera esta cuenta.
          if (error.status >= 500 || !error.status) {
            logger.warn('auth.me_security_event_unverified', { err: error })
            res.json({ user: result.user })
            return
          }
          res.json({ user: null })
          return
        }
      }
      res.json({ user: result?.user ?? null })
    } catch (error) {
      next(error)
    }
  })

  // Puente staff → atleta: emite cookie de atleta sin revocar plu_session.
  // Cualquier rol de staff activo puede afiliarse / inscribirse con el mismo email.
  router.post(
    '/athlete-session',
    // Cuenta propia, no datos de eventos: el organizador también puede.
    requireAuth({ prisma: getPrisma(), allowEventScoped: true }),
    authLimiter,
    async (req, res, next) => {
      try {
        const client = auditClient()
        if (!client) {
          throw new HttpError(503, 'No se pudo abrir el perfil de atleta en este momento.')
        }

        const staffUser = req.auth.user
        const prisma = getPrisma()
        const profile = await prisma.user.findUnique({
          where: { id: staffUser.id },
          include: { profile: true },
        })

        const { athlete, created } = await ensureAthleteForStaff({
          client,
          staffUser: {
            id: staffUser.id,
            email: staffUser.email,
            name: staffUser.name,
            phone: profile?.profile?.phone ?? null,
          },
        })

        const session = await createAthleteSession({
          client,
          athleteId: athlete.id,
          req,
          remember: true,
        })
        res.cookie(
          ATHLETE_SESSION_COOKIE_NAME,
          session.token,
          getAthleteSessionCookieOptions(env, { remember: true }),
        )

        await recordIdentity(
          {
            action: created ? 'auth.staff_athlete_created' : 'auth.staff_athlete_session',
            entityType: 'athlete',
            entityId: athlete.id,
            actorType: 'staff',
            actorId: staffUser.id,
            status: 'succeeded',
            severity: 'success',
            metadata: { created, email: athlete.email },
          },
          req,
        )

        res.json({
          user: {
            role: 'athlete_plu',
            athleteId: athlete.id,
            name: athlete.full_name,
            email: athlete.email,
            staffAvailable: true,
          },
          created,
        })
      } catch (error) {
        next(error)
      }
    },
  )

  router.post('/oauth/session', authLimiter, auth0JwtCheck, async (req, res, next) => {
    try {
      const prisma = getPrisma()
      const user = await resolveOAuthUser({ prisma, payload: req.auth?.payload })
      const session = await createSession({ prisma, userId: user.id, req })

      await prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      })

      const serialized = serializeOAuthUser(user)
      const supabaseAuth = await ensureSupabaseSessionToken({
        admin: auditClient(),
        email: serialized.email,
        permissions: serialized.permissions,
        role: serialized.roleKey,
      })

      await recordIdentity(
        {
          action: 'auth.login_succeeded',
          entityType: 'staff_user',
          entityId: user.id,
          actorType: 'staff',
          actorId: user.id,
          status: 'succeeded',
          severity: 'success',
          metadata: { method: 'oauth', roleKey: serialized.roleKey },
        },
        req,
      )

      res
        .cookie(SESSION_COOKIE_NAME, session.token, getSessionCookieOptions())
        .json({ user: serialized, supabaseAuth })
    } catch (error) {
      next(error)
    }
  })

  router.post('/logout', async (req, res, next) => {
    try {
      const prisma = getPrisma()
      const token = req.cookies?.[SESSION_COOKIE_NAME]
      const current = await readSessionFromRequest({ prisma, req })
      await revokeSession({ prisma, token })
      if (current?.user?.id) {
        await recordIdentity(
          {
            action: 'auth.session_ended',
            entityType: 'staff_user',
            entityId: current.user.id,
            actorType: 'staff',
            actorId: current.user.id,
            status: 'succeeded',
            severity: 'success',
            metadata: { reason: 'logout' },
          },
          req,
        )
      }
      res.clearCookie(SESSION_COOKIE_NAME, getClearSessionCookieOptions()).status(204).end()
    } catch (error) {
      next(error)
    }
  })

  // --------------------------------------------------------------- mi cuenta

  // Único endpoint alcanzable con una contraseña temporal: es la salida del
  // estado `mustChangePassword`, así que no puede quedar detrás del corte.
  router.post(
    '/me/password',
    requireAuth({ prisma: getPrisma(), allowPasswordChangePending: true, allowEventScoped: true }),
    authLimiter,
    validateBody(changeOwnPasswordSchema),
    async (req, res, next) => {
      try {
        const prisma = getPrisma()
        const { currentPassword, password } = req.validatedBody
        const current = await prisma.user.findUnique({ where: { id: req.auth.user.id } })

        if (!(await verifyPassword(currentPassword, current?.passwordHash))) {
          next(new HttpError(400, 'La contraseña actual no coincide.'))
          return
        }

        await prisma.user.update({
          where: { id: current.id },
          data: {
            passwordHash: await hashPassword(password),
            mustChangePassword: false,
            // La contraseña elegida por el usuario no caduca.
            passwordExpiresAt: null,
          },
        })

        // Se cortan las demás sesiones (no la propia): si la temporal circuló
        // por mail, cambiarla tiene que expulsar a quien la haya usado.
        await revokeSessionsForUser({ prisma, userId: current.id })
        const session = await createSession({ prisma, userId: current.id, req })
        const refreshed = await prisma.user.findUnique({
          where: { id: current.id },
          include: {
            profile: true,
            accessRole: { include: ACCESS_ROLE_INCLUDE },
            // El puesto de seguridad viaja con la sesión: sin esto, quien
            // escanea no sabe a qué sector está habilitado hasta el
            // siguiente request.
            securityZone: {
              select: { id: true, name: true, scope: true, shiftStart: true, shiftEnd: true },
            },
          },
        })

        res
          .cookie(SESSION_COOKIE_NAME, session.token, getSessionCookieOptions())
          .json({ user: serializeUser(refreshed) })
      } catch (error) {
        next(error)
      }
    },
  )

  // Cambio de email en dos pasos. No se toca la cuenta acá: sólo se emite un
  // token firmado y se manda a la casilla nueva. Hasta que se confirme, el
  // usuario sigue entrando con la dirección vieja.
  router.post(
    '/me/email',
    requireAuth({ prisma: getPrisma(), allowEventScoped: true }),
    authLimiter,
    validateBody(requestEmailChangeSchema),
    async (req, res, next) => {
      try {
        const prisma = getPrisma()
        const { email, currentPassword } = req.validatedBody
        const current = await prisma.user.findUnique({
          where: { id: req.auth.user.id },
          include: { profile: true },
        })

        // La sesión sola no alcanza para mover la identidad de login de una
        // cuenta con permisos de panel.
        if (!(await verifyPassword(currentPassword, current?.passwordHash))) {
          next(new HttpError(400, 'La contraseña actual no coincide.'))
          return
        }
        if (email === current.email) {
          next(new HttpError(400, 'Ese ya es el email de tu cuenta.'))
          return
        }

        const taken = await prisma.user.findUnique({ where: { email } })
        if (taken) {
          next(new HttpError(409, 'Ese email ya está en uso.'))
          return
        }

        const token = createStaffEmailChangeToken({
          userId: current.id,
          previousEmail: current.email,
          email,
          secret: accessLinkSecret,
        })

        let emailed = false
        try {
          const result = await staffNotifications.notifyStaffEmailChange({
            user: serializeUser(current),
            newEmail: email,
            token,
          })
          emailed = result?.status === 'sent' || result?.emailLog?.status === 'sent'
        } catch {
          emailed = false
        }

        res.json({ pendingEmail: email, emailed })
      } catch (error) {
        next(error)
      }
    },
  )

  // Confirmación del cambio. Es pública a propósito: el link se abre desde la
  // casilla nueva, que puede no ser el navegador donde está la sesión.
  router.post(
    '/verify-email-change',
    authLimiter,
    validateBody(confirmEmailChangeSchema),
    async (req, res, next) => {
      try {
        const prisma = getPrisma()
        const payload = verifyStaffEmailChangeToken(req.validatedBody.token, {
          secret: accessLinkSecret,
        })
        if (!payload) {
          next(new HttpError(400, 'El enlace es inválido o venció.'))
          return
        }

        const user = await prisma.user.findUnique({
          where: { id: payload.uid },
          include: { profile: true },
        })
        if (!user || user.status !== 'active') {
          next(new HttpError(400, 'El enlace es inválido o venció.'))
          return
        }
        // Idempotente: reabrir el link ya usado no es un error.
        if (user.email === payload.eml) {
          res.json({ email: user.email, alreadyApplied: true })
          return
        }
        // La cuenta cambió de email después de este pedido: el link quedó viejo.
        if (user.email.toLowerCase() !== payload.frm) {
          next(new HttpError(400, 'El enlace es inválido o venció.'))
          return
        }

        // Se revalida acá y no sólo al pedirlo: entre el pedido y la
        // confirmación pueden haber pasado 24 h y otra alta pudo tomar la
        // dirección.
        const taken = await prisma.user.findUnique({ where: { email: payload.eml } })
        if (taken) {
          next(new HttpError(409, 'Ese email ya está en uso.'))
          return
        }

        const previousEmail = user.email
        await prisma.user.update({
          where: { id: user.id },
          data: { email: payload.eml },
        })

        if (prisma.auditLog?.create) {
          await prisma.auditLog.create({
            data: {
              action: 'user.email_changed',
              entityType: 'user',
              entityId: user.id,
              actorId: user.id,
              before: { email: previousEmail },
              after: { email: payload.eml },
            },
          })
        }

        // El email es la identidad de login: las sesiones abiertas se cortan
        // para que el próximo ingreso se haga con la dirección nueva.
        await revokeSessionsForUser({ prisma, userId: user.id })

        // Aviso a la casilla que se deja de usar: es el único canal que le
        // queda a alguien cuya sesión fue secuestrada para enterarse.
        try {
          await staffNotifications.notifyStaffEmailChanged({
            user: serializeUser(user),
            previousEmail,
            newEmail: payload.eml,
          })
        } catch {
          // Best-effort: el cambio ya se aplicó.
        }

        res.json({ email: payload.eml, alreadyApplied: false })
      } catch (error) {
        next(error)
      }
    },
  )

  // ------------------------------------------------------------- seguridad

  router.post(
    '/security-users',
    ...manageUsersGuard,
    staffLimiter,
    validateBody(createSecurityUserSchema),
    async (req, res, next) => {
      res.set('Cache-Control', 'no-store')
      try {
        const prisma = getPrisma()
        const { name, email, eventId, zoneId = null, sendEmail } = req.validatedBody

        // Primero el alcance y después la consulta: así un id ajeno no se distingue de
        // uno inexistente (403 igual en los dos casos).
        assertEventAccess(req, { eventId })
        const event = await resolveEvent(eventId)
        assertSecurityEventOpen(event)
        await requireSecurityAccessRole(prisma)
        const zone = await resolveSecurityZoneForEvent(prisma, event.id, zoneId)

        const existing = await prisma.user.findUnique({
          where: { email },
          include: securityUserInclude,
        })
        if (existing && !canReuseSecurityUser(req, existing, event.id)) {
          throw new HttpError(
            409,
            existing.role === 'seguridad_plu_arg'
              ? 'La cuenta de seguridad ya está asignada a otro evento.'
              : 'Ya existe un usuario con ese email.',
          )
        }

        const { user, record, tempPassword, reused } = await provisionSecurityUser(prisma, {
          name,
          email,
          event,
          existing,
          zoneId: zone?.id ?? null,
        })
        if (tempPassword) await recordIdentity(
          {
            action: reused ? 'account.reactivated' : 'account.created',
            entityType: 'staff_user',
            entityId: user.id,
            actorType: 'staff',
            actorId: req.auth.user.id,
            status: 'succeeded',
            severity: 'success',
            metadata: {
              accountKind: 'security',
              eventId: event.id,
              roleKey: 'seguridad_plu_arg',
              ...(zone?.id ? { zoneId: zone.id } : {}),
            },
          },
          req,
        )
        const { accessVersion, ...access } = await prepareNewAccess(record, event, req)
        const zoneName = zone?.name ?? record.securityZone?.name ?? null
        const delivery = await dispatchAccessEmail(sendEmail, {
          user, tempPassword, zoneName, event, ...access,
          idempotencyKey: welcomeEmailKey(user.id, accessVersion),
        })

        res.status(201).json({
          user,
          tempPassword,
          ...delivery,
          ...access,
          reused,
        })
      } catch (error) {
        next(error)
      }
    },
  )

  // Alta masiva -- pensada para cargar de una la lista de personal de puerta.
  // Partial success: los emails ya existentes (o los que choquen en una
  // carrera) se reportan en `skipped` sin frenar el resto del lote.
  router.post(
    '/security-users/bulk',
    ...manageUsersGuard,
    staffLimiter,
    validateBody(createSecurityUsersBulkSchema),
    async (req, res, next) => {
      res.set('Cache-Control', 'no-store')
      try {
        const prisma = getPrisma()
        const { eventId, users, zoneId = null, sendEmail } = req.validatedBody

        // Primero el alcance y después la consulta: así un id ajeno no se distingue de
        // uno inexistente (403 igual en los dos casos).
        assertEventAccess(req, { eventId })
        const event = await resolveEvent(eventId)
        assertSecurityEventOpen(event)
        await requireSecurityAccessRole(prisma)

        const requestedZoneIds = [
          ...new Set([zoneId, ...users.map((entry) => entry.zoneId)].filter(Boolean)),
        ]
        const zoneById = new Map()
        for (const requestedZoneId of requestedZoneIds) {
          const resolvedZone = await resolveSecurityZoneForEvent(prisma, event.id, requestedZoneId)
          if (resolvedZone) zoneById.set(resolvedZone.id, resolvedZone)
        }

        // Una sola consulta para detectar emails ya tomados, en vez de un
        // findUnique por cada entrada del lote.
        const existingRows = await prisma.user.findMany({
          where: { email: { in: users.map((entry) => entry.email) } },
          include: securityUserInclude,
        })
        const existingByEmail = new Map(existingRows.map((row) => [row.email, row]))

        const toCreate = users
          .filter((entry) => {
            const existing = existingByEmail.get(entry.email)
            return !existing || canReuseSecurityUser(req, existing, event.id)
          })
          .map((entry) => ({
            ...entry,
            zoneId: entry.zoneId ?? zoneId ?? null,
            existing: existingByEmail.get(entry.email) ?? null,
          }))
        const skipped = users
          .filter((entry) => {
            const existing = existingByEmail.get(entry.email)
            return existing && !canReuseSecurityUser(req, existing, event.id)
          })
          .map((entry) => ({
            email: entry.email,
            reason:
              existingByEmail.get(entry.email)?.role === 'seguridad_plu_arg'
                ? 'other_event'
                : 'exists',
          }))

        // Altas en paralelo pero acotadas, cada una independiente (partial
        // success). En Vercel Prisma tiene UNA conexión (connection_limit=1,
        // pool_timeout=15): 50 altas a la vez hacían fila en esa conexión y las
        // últimas podían vencer por pool_timeout y quedar como "error" con el
        // mail sin salir. De a SECURITY_PROVISION_CONCURRENCY, el hash de la
        // contraseña de una se superpone con la escritura de otra.
        const settled = await mapWithConcurrency(
          toCreate,
          SECURITY_PROVISION_CONCURRENCY,
          async (entry) => {
            const member = await provisionSecurityUser(prisma, { ...entry, event })
            return { ...member, ...await prepareNewAccess(member.record, event, req) }
          },
        )

        const created = []
        for (let index = 0; index < settled.length; index += 1) {
          const result = settled[index]
          if (result.status === 'fulfilled') {
            const { record, ...member } = result.value
            const entryZone = toCreate[index].zoneId ? zoneById.get(toCreate[index].zoneId) : null
            created.push({
              ...member,
              zoneName: entryZone?.name ?? record.securityZone?.name ?? null,
            })
            continue
          }
          const code = result.reason?.details?.code
          const reason = code === 'exists' || code === 'other_event' ? code : 'error'
          skipped.push({ email: toCreate[index].email, reason })
        }

        // Auditoría de las altas, acotada por la misma conexión única.
        await mapWithConcurrency(
          created.filter((item) => item.tempPassword),
          SECURITY_PROVISION_CONCURRENCY,
          (item) =>
            recordIdentity(
              {
                action: item.reused ? 'account.reactivated' : 'account.created',
                entityType: 'staff_user',
                entityId: item.user.id,
                actorType: 'staff',
                actorId: req.auth.user.id,
                status: 'succeeded',
                severity: 'success',
                metadata: {
                  accountKind: 'security',
                  eventId: event.id,
                  roleKey: 'seguridad_plu_arg',
                  bulk: true,
                },
              },
              req,
            ),
        )

        // Envío de credenciales best-effort, recién después de crear todas las
        // cuentas. Mails de a EMAIL_BROADCAST_CONCURRENCY, como los avisos masivos: sin
        // tope, 50 envíos juntos se acercan al 429 de Brevo y cada reintento
        // alarga el request. dispatchAccessEmail nunca rechaza.
        const deliveries = await mapWithConcurrency(
          created,
          emailConcurrency,
          ({ zoneName, accessVersion, ...item }) =>
            dispatchAccessEmail(sendEmail, {
              ...item, zoneName, event,
              idempotencyKey: welcomeEmailKey(item.user.id, accessVersion),
            }),
        )
        const createdWithDelivery = created.map(({ zoneName: _zoneName, accessVersion: _version, ...item }, index) => ({
          ...item,
          ...(deliveries[index].status === 'fulfilled'
            ? deliveries[index].value
            : { emailed: false, emailStatus: 'failed' }),
        }))
        res.status(201).json({ created: createdWithDelivery, skipped })
      } catch (error) {
        next(error)
      }
    },
  )

  // Baja masiva -- al terminar el evento, corta el acceso de todas las
  // cuentas de seguridad de ese evento en una sola query. Al pasar a
  // 'disabled', readSession corta la sesión activa en el próximo request.
  router.post(
    '/security-users/deactivate-all',
    ...manageUsersGuard,
    staffLimiter,
    validateBody(deactivateAllSecurityUsersSchema),
    async (req, res, next) => {
      try {
        const prisma = getPrisma()
        assertEventAccess(req, { eventId: req.validatedBody.eventId })
        const result = await prisma.user.updateMany({
          where: {
            role: 'seguridad_plu_arg',
            eventId: req.validatedBody.eventId,
            status: 'active',
          },
          data: { status: 'disabled', ...revokedSecurityCredential },
        })

        // Revocar también las sesiones persistidas impide que reaparezcan
        // cuando el equipo se vuelve a activar.
        if (result.count > 0) {
          await prisma.session.updateMany({
            where: {
              user: { role: 'seguridad_plu_arg', eventId: req.validatedBody.eventId, status: 'disabled' },
              revokedAt: null,
            },
            data: { revokedAt: new Date() },
          })
          await recordIdentity({
            action: 'security.team_disabled',
            entityType: 'event',
            entityId: req.validatedBody.eventId,
            actorType: 'staff',
            actorId: req.auth.user.id,
            status: 'succeeded',
            metadata: { deactivated: result.count },
          }, req)
        }

        res.json({ deactivated: result.count })
      } catch (error) {
        next(error)
      }
    },
  )

  // Cuentas seguridad_plu_arg de un evento puntual -- se listan por evento
  // (no hay una vista "todos los usuarios de seguridad de todos los
  // eventos" todavia) para que el admin vea, dentro del editor de ese
  // evento, a quien le dio acceso.
  router.get('/security-users', ...manageUsersGuard, staffLimiter, async (req, res, next) => {
    try {
      const prisma = getPrisma()
      const eventId = String(req.query.eventId ?? '')
      if (!eventId) throw new HttpError(400, 'Falta eventId.')
      assertEventAccess(req, { eventId })

      const users = await prisma.user.findMany({
        where: { role: 'seguridad_plu_arg', eventId },
        include: {
          profile: true,
          securityZone: {
            select: { id: true, name: true, scope: true, shiftStart: true, shiftEnd: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      })

      res.json({ users: users.map(serializeUser) })
    } catch (error) {
      next(error)
    }
  })

  // Responsables de Seguridad con el evento asignado (los mismos que acepta
  // coordinatesSecurityOfEvent): entran a la puerta con su clave, sin link.
  async function listEventCoordinators(prisma, eventId) {
    if (typeof prisma.userEventAccess?.findMany !== 'function') return []
    const grants = await prisma.userEventAccess.findMany({
      where: { eventId },
      select: {
        eventSlug: true,
        securityTitle: true,
        user: {
          select: {
            id: true,
            email: true,
            status: true,
            lastLoginAt: true,
            profile: true,
            accessRole: { select: { key: true, active: true } },
          },
        },
      },
    })
    return grants.filter(({ user }) =>
      ['coordinador_seguridad', 'admin_plu_arg'].includes(user?.accessRole?.key),
    )
  }

  // Cómo entró cada cuenta de puerta del evento (primer/último ingreso, sesiones
  // abiertas, dispositivos, método del último ingreso, vigencia del acceso) y,
  // para quien administra toda la organización, los responsables de Seguridad
  // del evento. Solo lectura; mismos permisos que la lista de cuentas.
  router.get(
    '/security-users/access-activity',
    ...manageUsersGuard,
    staffLimiter,
    async (req, res, next) => {
      res.set('Cache-Control', 'no-store')
      try {
        const prisma = getPrisma()
        const eventId = String(req.query.eventId ?? '')
        if (!eventId) throw new HttpError(400, 'Falta eventId.')
        assertEventAccess(req, { eventId })

        const where = { role: 'seguridad_plu_arg', eventId }
        // Un organizador ve su equipo de puerta como hoy; los responsables de
        // Seguridad (cuentas del panel de la organización) quedan para quien
        // administra usuarios de toda la organización.
        const [users, sessions, coordinatorGrants] = await Promise.all([
          prisma.user.findMany({
            where,
            select: {
              id: true,
              lastLoginAt: true,
              status: true,
              eventSlug: true,
              securityAccessCode: true,
              securityAccessExpiresAt: true,
            },
          }),
          prisma.session.findMany({
            where: { user: where },
            select: { userId: true, userAgent: true, createdAt: true, expiresAt: true, revokedAt: true },
            orderBy: { createdAt: 'desc' },
            take: ACCESS_ACTIVITY_SESSION_SCAN_LIMIT,
          }),
          isEventScoped(req) ? [] : listEventCoordinators(prisma, eventId),
        ])
        const logins = await readLastLoginMethods(auditClient(), [
          ...users.map((user) => user.id),
          ...coordinatorGrants.map(({ user }) => user.id),
        ])
        const loginOf = (userId) =>
          logins ? (logins.get(userId) ?? { method: null, deployment: null, at: null }) : undefined
        // El mail de acceso de cada cuenta: si llegó y a qué despliegue lleva su
        // enlace. Si el registro de mails no responde, el ingreso se informa
        // igual y la pantalla muestra el mail como "sin dato", no como fallido.
        let invites = null
        const repository = resolveNotificationRepository()
        if (repository?.listEntityEmails && users.length) {
          try {
            invites = summarizeAccessInvites(
              await repository.listEntityEmails({
                type: ACCESS_INVITE_TEMPLATE,
                entityType: 'security_user',
                entityIds: users.map((user) => user.id),
              }),
            )
          } catch {
            invites = null
          }
        }
        const userById = new Map(users.map((user) => [user.id, user]))
        const activity = summarizeAccessActivity({ users, sessions }).map((row) => {
          const user = userById.get(row.userId)
          // Solo si tiene un código emitido y hasta cuándo vale: el código nunca sale.
          const stored = readStoredSecurityAccess(user)
          return {
            ...row,
            status: user?.status ?? null,
            accessIssued: Boolean(stored),
            accessExpiresAt: stored ? stored.expiresAt.toISOString() : null,
            lastLogin: loginOf(row.userId),
            invite: invites ? (invites.get(row.userId) ?? null) : undefined,
          }
        })
        const appUrl = resolveAppUrl(req)
        const coordinators = coordinatorGrants.map(({ eventSlug, securityTitle, user }) => ({
          userId: user.id,
          name:
            user.profile?.displayName ||
            [user.profile?.firstName, user.profile?.lastName].filter(Boolean).join(' ').trim() ||
            user.email,
          email: user.email,
          roleKey: user.accessRole.key,
          status: user.accessRole.active === false ? 'disabled' : user.status,
          securityTitle: securityTitle ?? null,
          lastLoginAt: user.lastLoginAt ? new Date(user.lastLoginAt).toISOString() : null,
          lastLogin: loginOf(user.id),
          gateUrl: appUrl && eventSlug ? `${appUrl}${buildSecurityGatePath(eventSlug)}` : null,
        }))
        res.json({
          activity,
          coordinators,
          invitesAvailable: invites != null,
          loginsAvailable: logins != null,
          deployment: classifyAppLink(appUrl),
        })
      } catch (error) {
        next(error)
      }
    },
  )

  router.patch(
    '/security-users/:userId/status',
    ...manageUsersGuard,
    staffLimiter,
    validateBody(updateSecurityUserStatusSchema),
    async (req, res, next) => {
      try {
        const prisma = getPrisma()
        const target = await prisma.user.findUnique({ where: { id: req.params.userId } })
        if (!target || target.role !== 'seguridad_plu_arg') {
          throw new HttpError(404, 'Usuario de seguridad no encontrado.')
        }
        // Una cuenta por evento solo toca el equipo de SUS eventos.
        assertEventAccess(req, { eventId: target.eventId })

        const { status } = req.validatedBody
        if (status === 'active') {
          assertSecurityEventOpen(await resolveEvent(target.eventId))
          if (target.status !== status) await revokeSessionsForUser({ prisma, userId: target.id })
        }
        const updated = await prisma.user.update({
          where: { id: target.id },
          data: { status, ...(status === 'disabled' ? revokedSecurityCredential : {}) },
          include: {
            profile: true,
            securityZone: {
              select: { id: true, name: true, scope: true, shiftStart: true, shiftEnd: true },
            },
          },
        })

        if (status === 'disabled') await revokeSessionsForUser({ prisma, userId: target.id })
        if (target.status !== status) {
          await recordIdentity({
            action: status === 'active' ? 'account.reactivated' : 'account.disabled',
            entityType: 'staff_user',
            entityId: target.id,
            actorType: 'staff',
            actorId: req.auth.user.id,
            status: 'succeeded',
            metadata: { accountKind: 'security', eventId: target.eventId },
          }, req)
        }

        res.json({ user: serializeUser(updated) })
      } catch (error) {
        next(error)
      }
    },
  )

  // Corregir nombre o mail de una cuenta de Seguridad. Entra con su enlace
  // personal (no con el mail), así que esto no corta el acceso: el panel le
  // reenvía el enlace al mail corregido con `access-link`.
  router.patch(
    '/security-users/:userId/profile',
    ...manageUsersGuard,
    staffLimiter,
    validateBody(updateSecurityUserProfileSchema),
    async (req, res, next) => {
      try {
        const prisma = getPrisma()
        const target = await prisma.user.findUnique({
          where: { id: req.params.userId },
          include: securityUserInclude,
        })
        if (!target || target.role !== 'seguridad_plu_arg') {
          throw new HttpError(404, 'Usuario de seguridad no encontrado.')
        }
        assertEventAccess(req, { eventId: target.eventId })

        const { name, email } = req.validatedBody
        const emailChanged = email !== undefined && email !== target.email
        if (emailChanged) {
          const taken = await prisma.user.findUnique({ where: { email } })
          if (taken) throw new HttpError(409, 'Ya existe un usuario con ese email.')
        }
        const profile = name !== undefined ? splitName(name) : null
        const updated = await prisma.user.update({
          where: { id: target.id },
          data: {
            ...(emailChanged ? { email } : {}),
            ...(profile
              ? {
                  profile: {
                    upsert: {
                      create: { ...profile, displayName: name },
                      update: { ...profile, displayName: name },
                    },
                  },
                }
              : {}),
          },
          include: securityUserInclude,
        })

        await recordIdentity({
          action: 'account.profile_updated',
          entityType: 'staff_user',
          entityId: target.id,
          actorType: 'staff',
          actorId: req.auth.user.id,
          status: 'succeeded',
          metadata: {
            accountKind: 'security',
            eventId: target.eventId,
            nameChanged: Boolean(profile),
            emailChanged,
          },
        }, req)

        res.json({ user: serializeUser(updated), emailChanged })
      } catch (error) {
        next(error)
      }
    },
  )

  // La credencial vigente, sin emitir otra. 404 si esta cuenta nunca tuvo una.
  router.get(
    '/security-users/:userId/access-link',
    ...manageUsersGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const user = await getPrisma().user.findUnique({ where: { id: req.params.userId } })
        if (!user || user.role !== 'seguridad_plu_arg') {
          throw new HttpError(404, 'Usuario de seguridad no encontrado.')
        }
        assertEventAccess(req, { eventId: user.eventId })
        if (user.status !== 'active') throw new HttpError(409, 'La cuenta de seguridad está desactivada.')
        const closesAt = assertSecurityEventOpen(await resolveEvent(user.eventId))
        const stored = readStoredSecurityAccess(user, { appUrl: resolveAppUrl(req) })
        if (!stored) throw new HttpError(404, 'No hay una credencial vigente.')
        const expiresAt = closesAt && closesAt < stored.expiresAt ? closesAt : stored.expiresAt
        res.set('Cache-Control', 'private, no-store')
        res.json({
          url: stored.url,
          code: stored.code,
          expiresAt: expiresAt.toISOString(),
          expired: stored.expired,
        })
      } catch (error) {
        next(error)
      }
    },
  )

  // Genera o reenvía la credencial de acceso. Sin `rotate` devuelve la vigente
  // (y la crea si no había). `rotate` cambia el código y deja inválido el link anterior.
  router.post(
    '/security-users/:userId/access-link',
    ...manageUsersGuard,
    staffLimiter,
    validateBody(createSecurityAccessLinkSchema),
    async (req, res, next) => {
      res.set('Cache-Control', 'no-store')
      try {
        const prisma = getPrisma()
        const user = await prisma.user.findUnique({
          where: { id: req.params.userId },
          include: securityUserInclude,
        })
        if (!user || user.role !== 'seguridad_plu_arg') {
          throw new HttpError(404, 'Usuario de seguridad no encontrado.')
        }
        assertEventAccess(req, { eventId: user.eventId })
        if (user.status !== 'active') throw new HttpError(409, 'La cuenta de seguridad está desactivada.')
        if (!user.eventId || !user.eventSlug) {
          throw new HttpError(400, 'La cuenta no tiene un evento asignado.')
        }

        const event = await resolveEvent(user.eventId)
        assertSecurityEventOpen(event)
        const { sendEmail, resetPassword, rotate, expiresAt } = req.validatedBody
        const replaceAccess = rotate || resetPassword
        const renewExpired = sendEmail && Boolean(readStoredSecurityAccess(user)?.expired)
        const tempPassword = resetPassword ? generateTempPassword() : null
        const access = await createPersonalAccess(user, event, req, expiresAt, {
          rotate: replaceAccess || renewExpired,
          passwordHash: tempPassword ? await hashPassword(tempPassword) : null,
        })

        if (replaceAccess) {
          await revokeSessionsForUser({ prisma, userId: user.id })
        }
        if (replaceAccess || renewExpired) {
          await recordIdentity({
            action: 'security.access_rotated',
            entityType: 'staff_user',
            entityId: user.id,
            actorType: 'staff',
            actorId: req.auth.user.id,
            status: 'succeeded',
            metadata: { eventId: user.eventId, passwordReset: resetPassword },
          }, req)
        }

        const delivery = await dispatchAccessEmail(sendEmail, {
          user: serializeUser(user),
          tempPassword,
          accessCode: access.code,
          expiresAt: access.expiresAt.toISOString(),
          zoneName: user.securityZone?.name ?? null,
          event,
          accessUrl: access.expired ? null : access.url,
          idempotencyKey: `email:security-access-link:${user.id}:v${access.version}:${resendWindow()}`,
        })

        res.json({
          url: access.url,
          code: access.code,
          token: access.token,
          expiresAt: access.expiresAt.toISOString(),
          ...delivery,
          ...(tempPassword ? { tempPassword } : {}),
        })
      } catch (error) {
        next(error)
      }
    },
  )

  // Login por credencial de acceso (passwordless). El token firmado prueba
  // la identidad; igual revalidamos contra la DB (status activo + evento
  // asignado) para que dar de baja la cuenta invalide la credencial al toque.
  router.post(
    '/security-gate',
    securityGateLimiter,
    validateBody(securityGateSchema),
    async (req, res, next) => {
      res.set('Cache-Control', 'no-store')
      try {
        assertDoorLoginDeployment()
        const prisma = getPrisma()
        const { token, code, eventSlug } = req.validatedBody
        let user = null

        if (token) {
          const payload = verifyAccessToken(token, { secret: accessLinkSecret })
          if (!payload) {
            next(await denyGate(req, anonymousIdentityId('access_token', token), 'invalid_or_expired_token'))
            return
          }

          user = await prisma.user.findUnique({
            where: { id: payload.uid },
            include: gateUserInclude,
          })
          if (
            !user ||
            user.role !== 'seguridad_plu_arg' ||
            user.status !== 'active' ||
            user.accessRole?.active === false ||
            user.eventId !== payload.eid ||
            (eventSlug && user.eventSlug !== eventSlug) ||
            !accessTokenMatchesVersion(payload, user.securityAccessVersion)
          ) {
            next(
              await denyGate(
                req,
                payload.uid,
                'account_or_scope_mismatch',
              ),
            )
            return
          }
        } else {
          user = await findSecurityUserByDoorCode(prisma, {
            code,
            eventSlug,
            include: gateUserInclude,
          })
          if (!user || user.status !== 'active' || user.accessRole?.active === false || !isStoredAccessCurrent(user)) {
            next(
              await denyGate(
                req,
                anonymousIdentityId('access_code', code),
                'invalid_or_expired_code',
              ),
            )
            return
          }
        }

        assertStationLoginAllowed(user)
        const { closesAt } = await requireOpenSecurityEvent(getSupabaseAdmin?.(), user)
        // El puesto opera 24/7 mientras dure el evento: la sesión vive lo que
        // su acceso de puerta (que vence con el evento), no 8 h, y la cookie
        // persiste. Antes, reiniciar el navegador o una noche con la pantalla
        // apagada dejaba la puerta deslogueada a la mañana. Cortar el acceso
        // (baja, reemisión, fin del evento) sigue revocando al instante.
        // Un solo reloj para la vigencia y la sesión: medido dos veces, la
        // sesión vencía un milisegundo después que el acceso que la sostiene.
        const stationNow = new Date()
        const stationLifetimeMs = securityStationLifetimeMs(user, closesAt, stationNow.getTime())
        const session = await createSession({
          prisma,
          userId: user.id,
          req,
          now: stationNow,
          durationMs: stationLifetimeMs,
        })
        const serialized = serializeUser(user)

        // Las dos escrituras no dependen entre sí: en paralelo, el guardia que
        // abrió el link entra una ida y vuelta antes.
        await Promise.all([
          prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }),
          recordIdentity(
            {
              action: 'auth.login_succeeded',
              entityType: 'staff_user',
              entityId: user.id,
              actorType: 'staff',
              actorId: user.id,
              status: 'succeeded',
              severity: 'success',
              metadata: {
                method: 'security_gate',
                roleKey: serialized.roleKey,
                eventId: user.eventId,
              },
            },
            req,
          ),
        ])

        res
          .cookie(
            SESSION_COOKIE_NAME,
            session.token,
            getSessionCookieOptions(process.env, { maxAgeMs: stationLifetimeMs }),
          )
          .json({ user: serialized, supabaseAuth: null })
      } catch (error) {
        next(error)
      }
    },
  )

  return router
}
