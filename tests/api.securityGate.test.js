import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { hashPassword } from '../server/services/passwordService.js'
import { createAccessToken } from '../server/services/securityAccessToken.js'

const SECRET = 'test-secret-credenciales-de-acceso-plu'
const ENV = { AUTH_SECRET: SECRET, APP_URL: 'http://localhost:5173' }
const ADMIN_PASSWORD = 'clave-admin-123'

function listen(app) {
  const server = app.listen(0)
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function authHeaders(cookie) {
  return {
    Origin: 'http://localhost:5173',
    'Content-Type': 'application/json',
    'X-PLU-Request': 'browser',
    ...(cookie ? { Cookie: cookie } : {}),
  }
}

function createPrismaDouble(users) {
  const sessions = []
  let userSequence = users.length
  return {
    accessRole: {
      findUnique: async ({ where }) =>
        where.key === 'seguridad_plu_arg' ? { key: 'seguridad_plu_arg', active: true } : null,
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
        if (where?.email?.in) return users.filter((user) => where.email.in.includes(user.email))
        return users
      },
      create: async ({ data }) => {
        userSequence += 1
        const user = {
          id: `usr-created-${userSequence}`,
          email: data.email,
          passwordHash: data.passwordHash,
          role: data.role,
          status: data.status,
          eventId: data.eventId,
          eventSlug: data.eventSlug,
          profile: data.profile?.create ?? null,
        }
        users.push(user)
        return user
      },
      update: async ({ where, data }) => {
        const user = users.find((item) => item.id === where.id)
        const { accessRole: _accessRole, profile, securityAccessVersion, ...plainData } = data
        Object.assign(user, plainData)
        if (securityAccessVersion !== undefined) {
          user.securityAccessVersion = typeof securityAccessVersion === 'number'
            ? securityAccessVersion
            : (user.securityAccessVersion ?? 0) + securityAccessVersion.increment
        }
        if (profile?.upsert) {
          user.profile = user.profile
            ? { ...user.profile, ...profile.upsert.update }
            : { ...profile.upsert.create }
        }
        return user
      },
    },
    session: {
      create: async ({ data }) => {
        const session = { id: `ses-${sessions.length + 1}`, ...data }
        sessions.push(session)
        return session
      },
      findUnique: async ({ where }) => {
        const session = sessions.find((item) => item.tokenHash === where.tokenHash)
        if (!session) return null
        return { ...session, user: users.find((user) => user.id === session.userId) }
      },
      updateMany: async ({ where, data }) => {
        const matching = sessions.filter((session) =>
          (!where.userId || where.userId === session.userId) &&
          (!where.tokenHash || where.tokenHash === session.tokenHash) &&
          !session.revokedAt,
        )
        matching.forEach((session) => Object.assign(session, data))
        return { count: matching.length }
      },
    },
  }
}

async function buildGuard(overrides = {}) {
  return {
    id: 'usr-guard',
    email: 'guard@pluarg.test',
    passwordHash: await hashPassword('irrelevante'),
    role: 'seguridad_plu_arg',
    status: 'active',
    profile: { firstName: 'Guardia', lastName: 'Uno' },
    eventId: 'evt-1',
    eventSlug: 'pitbull-classic-2026',
    event: { id: 'evt-1', slug: 'pitbull-classic-2026', title: 'Pitbull Classic' },
    securityZoneId: 'zone-door',
    securityZone: { id: 'zone-door', name: 'Puerta principal', scope: 'door' },
    ...overrides,
  }
}

async function buildAdmin() {
  return {
    id: 'usr-admin',
    email: 'admin@pluarg.test',
    passwordHash: await hashPassword(ADMIN_PASSWORD),
    role: 'admin_maximal',
    status: 'active',
    profile: { firstName: 'Admin', lastName: 'Max' },
    eventId: null,
    event: null,
  }
}

async function loginAdmin(url, admin) {
  const response = await fetch(`${url}/api/auth/login`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ email: admin.email, password: ADMIN_PASSWORD }),
  })
  return response.headers.get('set-cookie')?.split(';')[0]
}

const gateToken = (guard, ttlMs = 60_000) =>
  createAccessToken({
    userId: guard.id,
    eventId: guard.eventId,
    expiresAt: new Date(Date.now() + ttlMs),
    secret: SECRET,
  })

function createSupabaseEventDouble(eventDays = []) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: {
              id: 'evt-1',
              slug: 'pitbull-classic-2026',
              title: 'Pitbull Classic',
              ends_at: '2099-12-16T22:00:00.000Z',
              event_days: eventDays,
            },
            error: null,
          }),
        }),
      }),
      insert: async () => ({ error: null }),
    }),
  }
}

describe('security-gate (login por credencial de acceso)', () => {
  it('deja entrar con un token válido y setea la cookie de sesión', async () => {
    const guard = await buildGuard()
    const target = listen(createApp({
      prisma: createPrismaDouble([guard]), supabaseAdmin: createSupabaseEventDouble(), env: ENV,
    }))

    try {
      const response = await fetch(`${target.url}/api/auth/security-gate`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ token: gateToken(guard) }),
      })
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(response.headers.get('set-cookie')).toContain('HttpOnly')
      expect(body.user).toMatchObject({
        id: 'usr-guard',
        role: 'seguridad_plu_arg',
        eventSlug: 'pitbull-classic-2026',
        permissions: ['admin.checkin.execute'],
        securityZone: {
          id: 'zone-door',
          name: 'Puerta principal',
          scope: 'door',
        },
      })
    } finally {
      await target.close()
    }
  })

  it('cierra el acceso por contraseña, código y link firmado aunque la cuenta siga activa', async () => {
    const guard = await buildGuard({
      passwordHash: await hashPassword(ADMIN_PASSWORD),
      securityAccessCode: 'AB2-K4M',
      securityAccessExpiresAt: new Date(Date.now() + 60_000),
    })
    const target = listen(createApp({
      prisma: createPrismaDouble([guard]),
      supabaseAdmin: createSupabaseEventDouble([{ date: '2020-01-01' }]),
      env: ENV,
    }))
    try {
      const eventSlug = guard.eventSlug
      for (const [path, body] of [
        ['login', { eventSlug, email: guard.email, password: ADMIN_PASSWORD }],
        ['security-gate', { eventSlug, code: guard.securityAccessCode }],
        ['security-gate', { token: gateToken(guard) }],
      ]) {
        const response = await fetch(`${target.url}/api/auth/${path}`, {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify(body),
        })
        expect(response.status, path).toBe(410)
        expect(response.headers.get('set-cookie')).toBeNull()
        expect(await response.json()).toMatchObject({ code: 'security_event_closed' })
      }
    } finally {
      await target.close()
    }
  })

  it('rechaza (401) un token alterado', async () => {
    const guard = await buildGuard()
    const target = listen(createApp({ prisma: createPrismaDouble([guard]), env: ENV }))

    try {
      const [payload] = gateToken(guard).split('.')
      const response = await fetch(`${target.url}/api/auth/security-gate`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ token: `${payload}.firmafalsa` }),
      })

      expect(response.status).toBe(401)
    } finally {
      await target.close()
    }
  })

  it('rechaza (401) el token de una cuenta dada de baja', async () => {
    const guard = await buildGuard({ status: 'disabled' })
    const target = listen(createApp({ prisma: createPrismaDouble([guard]), env: ENV }))

    try {
      const response = await fetch(`${target.url}/api/auth/security-gate`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ token: gateToken({ id: 'usr-guard', eventId: 'evt-1' }) }),
      })

      expect(response.status).toBe(401)
    } finally {
      await target.close()
    }
  })
})

describe('cuenta de puerta en el login general', () => {
  it('con la clave correcta desde /acceder no suma un fallo al bloqueo de la cuenta', async () => {
    // Contarlo bloqueaba la clave de la puerta a quien entraba seguido por
    // /acceder (auditoría 10/12): cinco "fallos" con la clave correcta.
    const guard = await buildGuard({ passwordHash: await hashPassword(ADMIN_PASSWORD) })
    const rpc = vi.fn(async () => ({ data: { locked: false }, error: null }))
    const target = listen(createApp({
      prisma: createPrismaDouble([guard]),
      supabaseAdmin: { ...createSupabaseEventDouble(), rpc },
      env: ENV,
    }))

    try {
      const response = await fetch(`${target.url}/api/auth/login`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ email: guard.email, password: ADMIN_PASSWORD }),
      })
      expect(response.status).toBe(401)
      expect((await response.json()).code).toBe('event_scope_mismatch')
      expect(rpc.mock.calls.map(([name]) => name)).not.toContain('register_identity_failure')
    } finally {
      await target.close()
    }
  })

  it('con una clave equivocada sí suma el fallo', async () => {
    const guard = await buildGuard({ passwordHash: await hashPassword(ADMIN_PASSWORD) })
    const rpc = vi.fn(async () => ({ data: { locked: false }, error: null }))
    const target = listen(createApp({
      prisma: createPrismaDouble([guard]),
      supabaseAdmin: { ...createSupabaseEventDouble(), rpc },
      env: ENV,
    }))

    try {
      const response = await fetch(`${target.url}/api/auth/login`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ email: guard.email, password: 'otra-clave-cualquiera' }),
      })
      expect(response.status).toBe(401)
      expect(rpc.mock.calls.map(([name]) => name)).toContain('register_identity_failure')
    } finally {
      await target.close()
    }
  })

  it('con la clave correcta dice que es de puerta y a qué evento ir', async () => {
    const guard = await buildGuard({ passwordHash: await hashPassword(ADMIN_PASSWORD) })
    const target = listen(createApp({ prisma: createPrismaDouble([guard]), env: ENV }))

    try {
      const response = await fetch(`${target.url}/api/auth/login`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ email: guard.email, password: ADMIN_PASSWORD }),
      })
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body).toMatchObject({ code: 'event_scope_mismatch', eventSlug: 'pitbull-classic-2026' })
      expect(response.headers.get('set-cookie')).toBeNull()
    } finally {
      await target.close()
    }
  })

  it.each([
    ['vencido, la contraseña tampoco entra', -60_000, 401],
    ['vigente, la contraseña entra', 60 * 60_000, 200],
  ])('con el acceso personal %s', async (_label, offsetMs, status) => {
    const guard = await buildGuard({
      passwordHash: await hashPassword(ADMIN_PASSWORD),
      securityAccessCode: 'AB2-K4M',
      securityAccessExpiresAt: new Date(Date.now() + offsetMs),
      securityAccessVersion: 1,
    })
    const target = listen(createApp({
      prisma: createPrismaDouble([guard]), supabaseAdmin: createSupabaseEventDouble(), env: ENV,
    }))

    try {
      const response = await fetch(`${target.url}/api/auth/login`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          email: guard.email,
          password: ADMIN_PASSWORD,
          eventSlug: 'pitbull-classic-2026',
        }),
      })
      const body = await response.json()

      expect(response.status).toBe(status)
      if (status === 401) {
        expect(body.code).toBe('security_access_expired')
        expect(response.headers.get('set-cookie')).toBeNull()
      } else {
        expect(body.user.eventSlug).toBe('pitbull-classic-2026')
      }
    } finally {
      await target.close()
    }
  })

  describe('con la contraseña de su cuenta de atleta', () => {
    const ATHLETE_PASSWORD = 'clave-de-atleta-123'

    // Evento + atleta con el mismo mail que la cuenta de puerta.
    async function supabaseWithAthlete({ verified = true, usedReset = false } = {}) {
      const tables = {
        events: {
          id: 'evt-1',
          slug: 'pitbull-classic-2026',
          title: 'Pitbull Classic',
          ends_at: '2099-12-16T22:00:00.000Z',
          event_days: [],
        },
        athletes: {
          id: 'ath-1',
          status: 'registrado',
          email_verified_at: verified ? '2026-09-01T00:00:00.000Z' : null,
        },
        athlete_credentials: { password_hash: await hashPassword(ATHLETE_PASSWORD) },
        athlete_password_reset_tokens: usedReset ? [{ id: 'tok-1' }] : [],
      }
      return {
        from: (table) => {
          const result = { data: tables[table] ?? null, error: null }
          const chain = {
            select: () => chain,
            eq: () => chain,
            not: () => chain,
            limit: async () => result,
            maybeSingle: async () => result,
            insert: async () => ({ error: null }),
          }
          return chain
        },
      }
    }

    async function login(supabaseAdmin, { eventSlug } = {}) {
      const guard = await buildGuard()
      const target = listen(createApp({ prisma: createPrismaDouble([guard]), supabaseAdmin, env: ENV }))
      try {
        const response = await fetch(`${target.url}/api/auth/login`, {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ email: guard.email, password: ATHLETE_PASSWORD, eventSlug }),
        })
        return { status: response.status, body: await response.json() }
      } finally {
        await target.close()
      }
    }

    it('entra al puesto desde el link de su evento', async () => {
      const { status, body } = await login(await supabaseWithAthlete(), {
        eventSlug: 'pitbull-classic-2026',
      })
      expect(status).toBe(200)
      expect(body.user.eventSlug).toBe('pitbull-classic-2026')
    })

    it('entra si no verificó el mail pero usó un link de recuperación', async () => {
      const { status } = await login(await supabaseWithAthlete({ verified: false, usedReset: true }), {
        eventSlug: 'pitbull-classic-2026',
      })
      expect(status).toBe(200)
    })

    it('no entra si la casilla nunca se probó', async () => {
      const { status } = await login(await supabaseWithAthlete({ verified: false }), {
        eventSlug: 'pitbull-classic-2026',
      })
      expect(status).toBe(401)
    })

    it('con clave equivocada verifica igual para un mail que no es del equipo', async () => {
      // Si la verificación de atleta corriera solo para las cuentas de puerta
      // del evento, su tiempo extra delataría quién está en el equipo.
      const supabaseAdmin = await supabaseWithAthlete()
      const tables = []
      const from = supabaseAdmin.from
      supabaseAdmin.from = (table) => {
        tables.push(table)
        return from(table)
      }
      const guard = await buildGuard()
      const target = listen(createApp({ prisma: createPrismaDouble([guard]), supabaseAdmin, env: ENV }))
      try {
        for (const email of [guard.email, 'nadie-del-equipo@example.com']) {
          tables.length = 0
          const response = await fetch(`${target.url}/api/auth/login`, {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify({ email, password: 'no-es-ninguna-clave-1', eventSlug: 'pitbull-classic-2026' }),
          })
          expect(response.status).toBe(401)
          expect(tables).toContain('athletes')
        }
      } finally {
        await target.close()
      }
    })

    it('la clave de atleta de un mail sin cuenta de puerta no abre nada', async () => {
      const target = listen(
        createApp({ prisma: createPrismaDouble([]), supabaseAdmin: await supabaseWithAthlete(), env: ENV }),
      )
      try {
        const response = await fetch(`${target.url}/api/auth/login`, {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            email: 'atleta@example.com',
            password: ATHLETE_PASSWORD,
            eventSlug: 'pitbull-classic-2026',
          }),
        })
        expect(response.status).toBe(401)
      } finally {
        await target.close()
      }
    })

    describe('Administrador de Seguridad (coordinador_seguridad)', () => {
      async function loginCoordinator({
        eventSlug,
        access = ['pitbull-classic-2026'],
        key = 'coordinador_seguridad',
        panelPassword = 'clave-del-panel-que-no-usa',
      } = {}) {
        const globalRole = ['admin_plu_arg', 'admin_maximal'].includes(key)
        const coordinator = {
          id: 'usr-coord',
          email: 'coord@pluarg.test',
          passwordHash: panelPassword ? await hashPassword(panelPassword) : null,
          role: globalRole ? key : 'operador_plu_arg',
          status: 'active',
          profile: { firstName: 'Fran', lastName: 'Coord' },
          accessRole: { key, active: true, scope: globalRole ? 'global' : 'event', permissions: [] },
          eventId: null,
          eventSlug: null,
        }
        const prisma = createPrismaDouble([coordinator])
        const lookups = []
        prisma.userEventAccess = {
          findFirst: async ({ where }) => {
            lookups.push(where)
            return where.userId === coordinator.id && access.includes(where.eventSlug) ? { id: 'uea-1' } : null
          },
        }
        const target = listen(createApp({ prisma, supabaseAdmin: await supabaseWithAthlete(), env: ENV }))
        try {
          const response = await fetch(`${target.url}/api/auth/login`, {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify({ email: coordinator.email, password: ATHLETE_PASSWORD, eventSlug }),
          })
          return { status: response.status, lookups }
        } finally {
          await target.close()
        }
      }

      it('entra desde el link del evento que tiene asignado', async () => {
        const { status } = await loginCoordinator({ eventSlug: 'pitbull-classic-2026' })
        expect(status).toBe(200)
      })

      // Alta del 11/12 (atletas que pasan a Administrador de Seguridad): la
      // cuenta del panel no tiene clave propia, solo abre con la de atleta.
      it('sin clave de panel, entra con la de atleta desde el link de su evento', async () => {
        const { status } = await loginCoordinator({ eventSlug: 'pitbull-classic-2026', panelPassword: null })
        expect(status).toBe(200)
      })

      it('sin clave de panel, tampoco entra desde /acceder', async () => {
        const { status } = await loginCoordinator({ panelPassword: null })
        expect(status).toBe(401)
      })

      it('no entra desde /acceder (sin evento)', async () => {
        const { status, lookups } = await loginCoordinator()
        expect(status).toBe(401)
        expect(lookups).toHaveLength(0)
      })

      it('no entra desde el link de otro evento', async () => {
        const { status } = await loginCoordinator({ eventSlug: 'otro-evento-2026' })
        expect(status).toBe(401)
      })

      it('no entra sin el evento asignado', async () => {
        const { status } = await loginCoordinator({ eventSlug: 'pitbull-classic-2026', access: [] })
        expect(status).toBe(401)
      })

      it('otro rol del panel con el evento asignado no entra', async () => {
        const { status } = await loginCoordinator({ eventSlug: 'pitbull-classic-2026', key: 'organizador_evento' })
        expect(status).toBe(401)
      })

      it('el Administrador general que figura en el equipo de Seguridad del evento entra', async () => {
        const { status } = await loginCoordinator({ eventSlug: 'pitbull-classic-2026', key: 'admin_plu_arg' })
        expect(status).toBe(200)
      })

      it('el Administrador general sin el evento asignado, o desde /acceder, no entra con la clave de atleta', async () => {
        expect((await loginCoordinator({ eventSlug: 'pitbull-classic-2026', key: 'admin_plu_arg', access: [] })).status).toBe(401)
        expect((await loginCoordinator({ key: 'admin_plu_arg' })).status).toBe(401)
        expect((await loginCoordinator({ eventSlug: 'otro-evento-2026', key: 'admin_plu_arg' })).status).toBe(401)
      })

      it('el Super Admin no entra con la clave de atleta aunque tenga el evento', async () => {
        const { status } = await loginCoordinator({ eventSlug: 'pitbull-classic-2026', key: 'admin_maximal' })
        expect(status).toBe(401)
      })
    })

    it('desde el login general no abre la cuenta de puerta', async () => {
      const { status, body } = await login(await supabaseWithAthlete())
      expect(status).toBe(401)
      expect(body.code).toBeUndefined()
    })
  })

  it('con la clave incorrecta no revela que la cuenta es de puerta', async () => {
    const guard = await buildGuard()
    const target = listen(createApp({ prisma: createPrismaDouble([guard]), env: ENV }))

    try {
      const response = await fetch(`${target.url}/api/auth/login`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ email: guard.email, password: 'no-es-la-clave-123' }),
      })
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.code).toBeUndefined()
      expect(body.eventSlug).toBeUndefined()
    } finally {
      await target.close()
    }
  })
})

describe('access-link (generación de credencial)', () => {
  it('un admin genera un link con token que después sirve para entrar', async () => {
    const admin = await buildAdmin()
    const guard = await buildGuard()
    const target = listen(createApp({
      prisma: createPrismaDouble([admin, guard]),
      supabaseAdmin: createSupabaseEventDouble(),
      env: ENV,
    }))

    try {
      const cookie = await loginAdmin(target.url, admin)

      const linkResponse = await fetch(
        `${target.url}/api/auth/security-users/${guard.id}/access-link`,
        {
          method: 'POST',
          headers: authHeaders(cookie),
          body: JSON.stringify({ sendEmail: false }),
        },
      )
      const link = await linkResponse.json()

      expect(linkResponse.status).toBe(200)
      expect(link.url).toContain('/evento/pitbull-classic-2026/seguridad#c=')
      expect(link.code).toMatch(/^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/)
      expect(link.emailed).toBe(false)
      expect(typeof link.token).toBe('string')

      // El token emitido sirve para entrar por la puerta.
      const gateResponse = await fetch(`${target.url}/api/auth/security-gate`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ token: link.token }),
      })
      expect(gateResponse.status).toBe(200)
      expect((await gateResponse.json()).supabaseAuth).toBeNull()

      const byCode = await fetch(`${target.url}/api/auth/security-gate`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ code: link.code, eventSlug: 'pitbull-classic-2026' }),
      })
      expect(byCode.status).toBe(200)
    } finally {
      await target.close()
    }
  })

  it('repite la misma credencial hasta que se regenera, y ahí invalida la anterior', async () => {
    const admin = await buildAdmin()
    const guard = await buildGuard()
    const target = listen(createApp({
      prisma: createPrismaDouble([admin, guard]),
      supabaseAdmin: createSupabaseEventDouble(),
      env: ENV,
    }))

    try {
      const cookie = await loginAdmin(target.url, admin)
      const issue = async (body) => {
        const response = await fetch(`${target.url}/api/auth/security-users/${guard.id}/access-link`, {
          method: 'POST',
          headers: authHeaders(cookie),
          body: JSON.stringify(body),
        })
        return { status: response.status, body: await response.json() }
      }

      const first = await issue({ sendEmail: false })
      const second = await issue({ sendEmail: false })
      expect(second.status).toBe(200)
      expect(second.body.code).toBe(first.body.code)
      expect(second.body.url).toBe(first.body.url)

      const rotated = await issue({ sendEmail: false, rotate: true })
      expect(rotated.body.code).not.toBe(first.body.code)

      const staleCode = await fetch(`${target.url}/api/auth/security-gate`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ code: first.body.code, eventSlug: 'pitbull-classic-2026' }),
      })
      const staleToken = await fetch(`${target.url}/api/auth/security-gate`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ token: first.body.token }),
      })
      const freshCode = await fetch(`${target.url}/api/auth/security-gate`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ code: rotated.body.code, eventSlug: 'pitbull-classic-2026' }),
      })

      expect(staleCode.status).toBe(401)
      expect(staleToken.status).toBe(401)
      expect(freshCode.status).toBe(200)
    } finally {
      await target.close()
    }
  })

  it('dar de baja revoca la sesión y el código aunque después se reactive la cuenta', async () => {
    const admin = await buildAdmin()
    const guard = await buildGuard()
    const target = listen(createApp({
      prisma: createPrismaDouble([admin, guard]),
      supabaseAdmin: createSupabaseEventDouble(),
      env: ENV,
    }))

    try {
      const adminCookie = await loginAdmin(target.url, admin)
      const manage = (suffix, method, body) =>
        fetch(`${target.url}/api/auth/security-users/${guard.id}/${suffix}`, {
          method,
          headers: authHeaders(adminCookie),
          body: JSON.stringify(body),
        })
      const enter = (code) => fetch(`${target.url}/api/auth/security-gate`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ code, eventSlug: guard.eventSlug }),
      })
      const original = await (await manage('access-link', 'POST', {})).json()
      const session = await enter(original.code)
      expect(session.status).toBe(200)
      const headers = authHeaders(session.headers.get('set-cookie').split(';')[0])
      const readSession = () => fetch(`${target.url}/api/auth/me`, { headers })
      expect((await (await readSession()).json()).user?.id).toBe(guard.id)

      expect((await manage('status', 'PATCH', { status: 'disabled' })).status).toBe(200)
      expect((await (await readSession()).json()).user).toBeNull()
      expect((await manage('access-link', 'POST', {})).status).toBe(409)
      expect((await manage('status', 'PATCH', { status: 'active' })).status).toBe(200)
      expect((await (await readSession()).json()).user).toBeNull()
      expect((await enter(original.code)).status).toBe(401)

      const reissued = await (await manage('access-link', 'POST', {})).json()
      expect((await enter(reissued.code)).status).toBe(200)
    } finally {
      await target.close()
    }
  })

  it('la sesión de puerta se corta cuando vence el acceso, aunque se haya abierto antes', async () => {
    const guard = await buildGuard({
      securityAccessCode: 'AB2-K4M',
      securityAccessExpiresAt: new Date(Date.now() + 60_000),
      securityAccessVersion: 1,
    })
    const prisma = createPrismaDouble([guard])
    const target = listen(createApp({ prisma, supabaseAdmin: createSupabaseEventDouble(), env: ENV }))

    try {
      const session = await fetch(`${target.url}/api/auth/security-gate`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ code: 'AB2-K4M', eventSlug: guard.eventSlug }),
      })
      expect(session.status).toBe(200)
      const headers = authHeaders(session.headers.get('set-cookie').split(';')[0])
      const me = async () => (await (await fetch(`${target.url}/api/auth/me`, { headers })).json()).user
      expect((await me())?.id).toBe(guard.id)

      const stored = prisma._state?.users?.find((user) => user.id === guard.id) ?? guard
      stored.securityAccessExpiresAt = new Date(Date.now() - 1_000)
      expect(await me()).toBeNull()
    } finally {
      await target.close()
    }
  })

  it('la sesión del puesto dura lo que su acceso y la cookie sobrevive a reiniciar el navegador', async () => {
    const accessMs = 30 * 60 * 60_000
    const guard = await buildGuard({
      securityAccessCode: 'AB2-K4M',
      securityAccessExpiresAt: new Date(Date.now() + accessMs),
      securityAccessVersion: 1,
    })
    const prisma = createPrismaDouble([guard])
    const created = []
    const createSession = prisma.session.create
    prisma.session.create = async (args) => {
      created.push(args.data)
      return createSession(args)
    }
    const target = listen(createApp({ prisma, supabaseAdmin: createSupabaseEventDouble(), env: ENV }))

    try {
      const response = await fetch(`${target.url}/api/auth/security-gate`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ code: 'AB2-K4M', eventSlug: guard.eventSlug }),
      })
      expect(response.status).toBe(200)

      const maxAge = Number(/Max-Age=(\d+)/i.exec(response.headers.get('set-cookie'))?.[1])
      expect(maxAge).toBeGreaterThan(accessMs / 1000 - 60)
      expect(maxAge).toBeLessThanOrEqual(accessMs / 1000)
      // La fila vence con el acceso, no a las 8 h del login.
      expect(created[0].expiresAt.getTime()).toBeLessThanOrEqual(guard.securityAccessExpiresAt.getTime())
      expect(created[0].expiresAt.getTime()).toBeGreaterThan(Date.now() + 8 * 60 * 60_000)
    } finally {
      await target.close()
    }
  })

  it('entrando con contraseña, el puesto también dura lo que su acceso (no 8 h)', async () => {
    const accessMs = 30 * 60 * 60_000
    const guard = await buildGuard({
      passwordHash: await hashPassword(ADMIN_PASSWORD),
      securityAccessCode: 'AB2-K4M',
      securityAccessExpiresAt: new Date(Date.now() + accessMs),
      securityAccessVersion: 1,
    })
    const prisma = createPrismaDouble([guard])
    const created = []
    const createSession = prisma.session.create
    prisma.session.create = async (args) => {
      created.push(args.data)
      return createSession(args)
    }
    const target = listen(createApp({ prisma, supabaseAdmin: createSupabaseEventDouble(), env: ENV }))

    try {
      const response = await fetch(`${target.url}/api/auth/login`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ email: guard.email, password: ADMIN_PASSWORD, eventSlug: guard.eventSlug }),
      })
      expect(response.status).toBe(200)

      const maxAge = Number(/Max-Age=(\d+)/i.exec(response.headers.get('set-cookie'))?.[1])
      expect(maxAge).toBeGreaterThan(accessMs / 1000 - 60)
      expect(maxAge).toBeLessThanOrEqual(accessMs / 1000)
      expect(created[0].expiresAt.getTime()).toBeLessThanOrEqual(guard.securityAccessExpiresAt.getTime())
      expect(created[0].expiresAt.getTime()).toBeGreaterThan(Date.now() + 8 * 60 * 60_000)
    } finally {
      await target.close()
    }
  })

  it('si Supabase falla, /me igual restaura la sesión del puesto', async () => {
    const guard = await buildGuard({
      securityAccessCode: 'AB2-K4M',
      securityAccessExpiresAt: new Date(Date.now() + 60 * 60_000),
      securityAccessVersion: 1,
    })
    const supabase = createSupabaseEventDouble()
    const target = listen(createApp({ prisma: createPrismaDouble([guard]), supabaseAdmin: supabase, env: ENV }))

    try {
      const session = await fetch(`${target.url}/api/auth/security-gate`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ code: 'AB2-K4M', eventSlug: guard.eventSlug }),
      })
      expect(session.status).toBe(200)
      const headers = authHeaders(session.headers.get('set-cookie').split(';')[0])

      supabase.from = () => ({
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: 'timeout' } }) }),
        }),
        insert: async () => ({ error: null }),
      })
      const me = await fetch(`${target.url}/api/auth/me`, { headers })
      expect(me.status).toBe(200)
      expect((await me.json()).user?.id).toBe(guard.id)
    } finally {
      await target.close()
    }
  })

  it('un código vencido no entra', async () => {
    const guard = await buildGuard({
      securityAccessCode: 'AB2-K4M',
      securityAccessExpiresAt: new Date(Date.now() - 60_000),
      securityAccessVersion: 1,
    })
    const target = listen(createApp({ prisma: createPrismaDouble([guard]), env: ENV }))

    try {
      const response = await fetch(`${target.url}/api/auth/security-gate`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ code: 'AB2-K4M', eventSlug: 'pitbull-classic-2026' }),
      })
      expect(response.status).toBe(401)
    } finally {
      await target.close()
    }
  })

  it('bloquea la generación de credenciales sin sesión (401)', async () => {
    const guard = await buildGuard()
    const target = listen(createApp({ prisma: createPrismaDouble([guard]), env: ENV }))

    try {
      const response = await fetch(
        `${target.url}/api/auth/security-users/${guard.id}/access-link`,
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ sendEmail: false }),
        },
      )

      expect(response.status).toBe(401)
    } finally {
      await target.close()
    }
  })
})

describe('alta de equipo con acceso personal', () => {
  it('crea varias cuentas y devuelve sus links firmados en una sola operación', async () => {
    const admin = await buildAdmin()
    const prisma = createPrismaDouble([admin])
    const target = listen(
      createApp({ prisma, supabaseAdmin: createSupabaseEventDouble(), env: ENV }),
    )

    try {
      const cookie = await loginAdmin(target.url, admin)
      const response = await fetch(`${target.url}/api/auth/security-users/bulk`, {
        method: 'POST',
        headers: authHeaders(cookie),
        body: JSON.stringify({
          eventId: 'evt-1',
          sendEmail: false,
          users: [
            { name: 'Puerta Uno', email: 'puerta1@pluarg.test' },
            { name: 'Puerta Dos', email: 'puerta2@pluarg.test' },
          ],
        }),
      })
      const body = await response.json()
      expect(response.status).toBe(201)
      expect(body.created).toHaveLength(2)
      expect(body.created.every((item) => item.accessUrl.includes('#c='))).toBe(true)
      expect(body.created.every((item) => item.expiresAt)).toBe(true)
      expect(body.skipped).toEqual([])
    } finally {
      await target.close()
    }
  })

  it('asigna y reactiva una cuenta de seguridad existente sin evento', async () => {
    const admin = await buildAdmin()
    const legacyGuard = await buildGuard({
      id: 'usr-legacy-guard',
      email: 'legacy@pluarg.test',
      status: 'disabled',
      eventId: null,
      eventSlug: null,
    })
    const prisma = createPrismaDouble([admin, legacyGuard])
    const target = listen(
      createApp({ prisma, supabaseAdmin: createSupabaseEventDouble(), env: ENV }),
    )

    try {
      const cookie = await loginAdmin(target.url, admin)
      const response = await fetch(`${target.url}/api/auth/security-users`, {
        method: 'POST',
        headers: authHeaders(cookie),
        body: JSON.stringify({
          eventId: 'evt-1',
          name: 'Puerta Legacy',
          email: legacyGuard.email,
          sendEmail: false,
        }),
      })
      const body = await response.json()

      expect(response.status).toBe(201)
      // Reactivada: sale con contraseña temporal nueva, como un alta.
      expect(body.reused).toBe(true)
      expect(body.tempPassword).toEqual(expect.any(String))
      const login = await fetch(`${target.url}/api/auth/login`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          email: legacyGuard.email,
          password: body.tempPassword,
          eventSlug: 'pitbull-classic-2026',
        }),
      })
      expect(login.status).toBe(200)
      expect(body.accessUrl).toMatch(
        /^http:\/\/localhost:5173\/evento\/pitbull-classic-2026\/seguridad#c=/,
      )
      expect(legacyGuard).toMatchObject({
        status: 'active',
        eventId: 'evt-1',
        eventSlug: 'pitbull-classic-2026',
      })
    } finally {
      await target.close()
    }
  })
})
