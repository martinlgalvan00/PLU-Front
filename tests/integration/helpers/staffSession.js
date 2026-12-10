import { hashPassword } from '../../../server/services/passwordService.js'

/**
 * staffSession.js — helpers de integración
 *
 * La sesión de staff (cookie plu_session) se valida contra Prisma, no
 * contra Supabase (ver server/services/sessionService.js) -- así que un
 * test de integración que solo necesita ejercitar endpoints staff-only
 * NO tiene por qué levantar el Postgres de docker-compose. Alcanza con
 * un doble en memoria de los modelos `user`/`session` de Prisma (mismo
 * patrón que ya usan tests/api.auth.test.js y tests/api.oauth.test.js),
 * pasado como `deps.prisma` a `createApp()` mientras `deps.supabaseAdmin`
 * es el cliente real de Supabase local.
 */
export function createPrismaDouble(users, { events = [], zones = [] } = {}) {
  const sessions = []
  let userSeq = users.length
  let zoneSeq = zones.length

  return {
    // Zonas de seguridad del evento (Prisma: EventSecurityZone). Se modelan acá
    // y no contra Postgres por el mismo motivo que `user`: la sesión de staff se
    // valida contra Prisma y estos tests no levantan la base.
    eventSecurityZone: {
      findMany: async ({ where, include } = {}) =>
        zones
          .filter((zone) => !where?.eventId || zone.eventId === where.eventId)
          .sort((left, right) => left.sortOrder - right.sortOrder)
          .map((zone) =>
            include?._count
              ? {
                  ...zone,
                  _count: {
                    members: users.filter((user) => user.securityZoneId === zone.id).length,
                  },
                }
              : zone,
          ),
      findUnique: async ({ where }) => zones.find((zone) => zone.id === where.id) ?? null,
      count: async ({ where } = {}) =>
        zones.filter((zone) => !where?.eventId || zone.eventId === where.eventId).length,
      create: async ({ data }) => {
        if (zones.some((zone) => zone.eventId === data.eventId && zone.name === data.name)) {
          const error = new Error('Unique constraint failed')
          error.code = 'P2002'
          throw error
        }
        zoneSeq += 1
        const created = {
          id: `zone-${zoneSeq}`,
          shiftStart: null,
          shiftEnd: null,
          sortOrder: 0,
          ...data,
        }
        zones.push(created)
        return { ...created, _count: { members: 0 } }
      },
      createMany: async ({ data }) => {
        for (const row of data) {
          zoneSeq += 1
          zones.push({ id: `zone-${zoneSeq}`, shiftStart: null, shiftEnd: null, ...row })
        }
        return { count: data.length }
      },
      update: async ({ where, data }) => {
        const zone = zones.find((item) => item.id === where.id)
        if (
          data.name &&
          zones.some(
            (item) =>
              item.id !== zone.id && item.eventId === zone.eventId && item.name === data.name,
          )
        ) {
          const error = new Error('Unique constraint failed')
          error.code = 'P2002'
          throw error
        }
        Object.assign(zone, data)
        return zone
      },
      delete: async ({ where }) => {
        const zone = zones.find((item) => item.id === where.id)
        zones.splice(zones.indexOf(zone), 1)
        // ON DELETE SET NULL: las cuentas quedan sin zona, no se borran.
        for (const user of users) {
          if (user.securityZoneId === zone.id) user.securityZoneId = null
        }
        return zone
      },
    },
    accessRole: {
      findUnique: async ({ where }) =>
        where.key === 'seguridad_plu_arg' ? { key: 'seguridad_plu_arg', active: true } : null,
    },
    event: {
      findUnique: async ({ where }) => events.find((event) => event.id === where.id) ?? null,
    },
    // Eventos asignados a cuentas de rol por evento (Prisma: UserEventAccess).
    userEventAccess: {
      findMany: async ({ where } = {}) => {
        const ids = where?.userId?.in ?? (where?.userId ? [where.userId] : null)
        return users
          .filter((user) => !ids || ids.includes(user.id))
          .flatMap((user) => (user.eventAccess ?? []).map((grant) => ({ userId: user.id, ...grant })))
      },
      deleteMany: async ({ where }) => {
        let count = 0
        for (const user of users.filter((item) => !where?.userId || item.id === where.userId)) {
          const grants = user.eventAccess ?? []
          const notIn = where?.eventId?.notIn
          const exact = typeof where?.eventId === 'string' ? where.eventId : null
          // `notIn`: se borra todo lo que NO está en la lista; un eventId exacto
          // borra solo ese evento (baja del evento); sin filtro, todo.
          const keep = notIn
            ? grants.filter((grant) => notIn.includes(grant.eventId))
            : exact
              ? grants.filter((grant) => grant.eventId !== exact)
              : []
          count += grants.length - keep.length
          user.eventAccess = keep
        }
        return { count }
      },
      createMany: async ({ data }) => {
        for (const row of data) {
          const user = users.find((item) => item.id === row.userId)
          user.eventAccess = [
            ...(user.eventAccess ?? []),
            { eventId: row.eventId, eventSlug: row.eventSlug },
          ]
        }
        return { count: data.length }
      },
      updateMany: async ({ where, data }) => {
        const user = users.find((item) => item.id === where.userId)
        for (const grant of user?.eventAccess ?? []) {
          if (grant.eventId === where.eventId) Object.assign(grant, data)
        }
        return { count: 1 }
      },
    },
    user: {
      findUnique: async ({ where }) => {
        if (where.email) return users.find((user) => user.email === where.email) ?? null
        return users.find((user) => user.id === where.id) ?? null
      },
      findFirst: async ({ where } = {}) =>
        users.find((user) => {
          if (where?.eventId && user.eventId !== where.eventId) return false
          if (where?.eventSlug && user.eventSlug !== where.eventSlug) return false
          if (where?.role && user.role !== where.role) return false
          if (where?.securityAccessCode && user.securityAccessCode !== where.securityAccessCode) {
            return false
          }
          return true
        }) ?? null,
      findMany: async ({ where }) => {
        const emailFilter = where?.email?.in
        return users.filter((user) => {
          if (where?.role) {
            const allowed = where.role.in ?? [where.role]
            if (!allowed.includes(user.role)) return false
          }
          if (where?.eventId && user.eventId !== where.eventId) return false
          if (where && 'securityZoneId' in where && (user.securityZoneId ?? null) !== where.securityZoneId) {
            return false
          }
          if (emailFilter && !emailFilter.includes(user.email)) return false
          return true
        })
      },
      create: async ({ data }) => {
        if (users.some((user) => user.email === data.email)) {
          // Emula la unique-violation de Prisma (P2002) para ejercitar el
          // camino de "skip por email tomado" en el alta masiva.
          const error = new Error('Unique constraint failed')
          error.code = 'P2002'
          throw error
        }
        userSeq += 1
        const event = events.find((item) => item.id === data.eventId) ?? null
        const created = {
          id: `usr-bulk-${userSeq}`,
          email: data.email,
          passwordHash: data.passwordHash,
          role: data.role,
          status: data.status,
          eventId: data.eventId ?? null,
          eventSlug: data.eventSlug ?? event?.slug ?? null,
          profile: data.profile?.create
            ? { firstName: data.profile.create.firstName, lastName: data.profile.create.lastName }
            : null,
          event,
        }
        users.push(created)
        return created
      },
      update: async ({ where, data }) => {
        const user = users.find((item) => item.id === where.id)
        const { accessRole: _accessRole, profile, ...plainData } = data
        Object.assign(user, plainData)
        if (profile?.upsert) {
          user.profile = user.profile
            ? { ...user.profile, ...profile.upsert.update }
            : { ...profile.upsert.create }
        }
        return user
      },
      updateMany: async ({ where, data }) => {
        const matches = users.filter((user) => {
          if (where.role && user.role !== where.role) return false
          if (where.eventId && user.eventId !== where.eventId) return false
          if (where.status && user.status !== where.status) return false
          return true
        })
        matches.forEach((user) => Object.assign(user, data))
        return { count: matches.length }
      },
      deleteMany: async ({ where }) => {
        const matches = users.filter((user) => {
          if (where?.role && user.role !== where.role) return false
          if (where?.eventId && user.eventId !== where.eventId) return false
          return true
        })
        for (const user of matches) users.splice(users.indexOf(user), 1)
        return { count: matches.length }
      },
    },
    session: {
      create: async ({ data }) => {
        const session = { id: `ses-${sessions.length + 1}`, createdAt: new Date(), ...data }
        sessions.push(session)
        return session
      },
      // Solo el filtro por dueño (evento y rol) que usa la actividad de acceso del equipo.
      findMany: async ({ where } = {}) =>
        sessions.filter((session) => {
          const owner = users.find((user) => user.id === session.userId)
          return (
            (!where?.user?.eventId || owner?.eventId === where.user.eventId) &&
            (!where?.user?.role || owner?.role === where.user.role)
          )
        }),
      findUnique: async ({ where }) => {
        const session = sessions.find((item) => item.tokenHash === where.tokenHash)
        if (!session) return null
        return { ...session, user: users.find((user) => user.id === session.userId) }
      },
      updateMany: async ({ where, data }) => {
        const matches = sessions.filter((session) => {
          return session.tokenHash === where.tokenHash && session.revokedAt === where.revokedAt
        })
        matches.forEach((session) => Object.assign(session, data))
        return { count: matches.length }
      },
    },
  }
}

export function authHeaders(cookie) {
  return {
    Origin: 'http://localhost:5173',
    'Content-Type': 'application/json',
    'X-PLU-Request': 'browser',
    ...(cookie ? { Cookie: cookie } : {}),
  }
}

function sessionCookie(response) {
  return response.headers.get('set-cookie')?.split(';')[0]
}

const STAFF_TEST_PASSWORD = 'integration-test-password'

/**
 * Arma un usuario de staff de prueba (rol configurable, default
 * 'admin_maximal' -- satisface todas las guardas de rol del sistema) listo
 * para pasar a `createPrismaDouble([...])`. El caller es responsable de
 * construir `createApp({ prisma: createPrismaDouble([staffUser]), ... })`
 * ANTES de loguear, para que `loginStaff` autentique contra esa misma
 * instancia en memoria.
 */
export async function buildStaffUser({
  role = 'admin_maximal',
  email = 'staff-integration@pluarg.test',
  eventId = null,
  eventSlug = null,
  // Rol "por evento" (organizador): lista de `{ eventId, eventSlug }` a los que
  // la cuenta tiene acceso. Con esta opción la cuenta nace con el rol de sistema
  // `organizador_evento`; sin ella, todo sigue como antes.
  eventAccess = null,
  // Rol por evento con el que nace la cuenta (`coordinador_seguridad` para el
  // Administrador de Seguridad). Solo cuenta con `eventAccess`.
  accessRoleKey = 'organizador_evento',
  accessRoleName = 'Organizador',
} = {}) {
  const userKey = email
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

  return {
    id: `usr-${role}-${userKey}`,
    email,
    passwordHash: await hashPassword(STAFF_TEST_PASSWORD),
    role,
    status: 'active',
    profile: null,
    eventId,
    eventSlug,
    event: eventId ? { id: eventId, slug: eventSlug } : null,
    ...(eventAccess
      ? {
          role: 'operador_plu_arg',
          accessRole: {
            key: accessRoleKey,
            name: accessRoleName,
            active: true,
          },
          eventAccess,
        }
      : {}),
  }
}

/** Loguea contra un server ya corriendo y devuelve la cookie de sesión. */
export async function loginStaff(baseUrl, { email, eventSlug } = {}) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ email, password: STAFF_TEST_PASSWORD, eventSlug }),
  })

  if (!response.ok) {
    throw new Error(
      `No se pudo loguear el staff de prueba: ${response.status} ${await response.text()}`,
    )
  }

  return { cookie: sessionCookie(response) }
}
