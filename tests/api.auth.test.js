import { describe, expect, it } from 'vitest'
import { createApp } from '../server/app.js'
import { hashPassword } from '../server/services/passwordService.js'

function listen(app) {
  const server = app.listen(0)
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function sessionCookie(response) {
  return response.headers.get('set-cookie')?.split(';')[0]
}

function createPrismaDouble(users) {
  const sessions = []

  return {
    user: {
      findUnique: async ({ where, include }) => {
        const user =
          users.find((item) => item.email === where.email || item.id === where.id) ?? null
        if (!user) return null
        // El endpoint del puente pide include profile; devolvemos el user tal cual.
        if (include?.profile) return user
        return user
      },
      update: async ({ where, data }) => {
        const user = users.find((item) => item.id === where.id)
        Object.assign(user, data)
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
        return {
          ...session,
          user: users.find((user) => user.id === session.userId),
        }
      },
      // Se filtra por los campos que el `where` trae, no por `tokenHash` fijo:
      // `revokeSession` revoca por token y `revokeSessionsForUser` por usuario.
      // Con la versión anterior el segundo no encontraba nada (comparaba
      // `tokenHash === undefined`) y un test de revocación pasaba sin haber
      // revocado.
      updateMany: async ({ where, data }) => {
        const matches = sessions.filter((session) => {
          if ('tokenHash' in where && session.tokenHash !== where.tokenHash) return false
          if ('userId' in where && session.userId !== where.userId) return false
          if ('revokedAt' in where && session.revokedAt !== where.revokedAt) return false
          return true
        })
        matches.forEach((session) => Object.assign(session, data))
        return { count: matches.length }
      },
    },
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

describe('auth api', () => {
  it('inicia sesion con cookie httpOnly y permite consultar /me', async () => {
    const prisma = createPrismaDouble([
      {
        id: 'usr-1',
        email: 'admin@pluarg.com',
        passwordHash: await hashPassword('clave-segura-123'),
        role: 'admin_plu_arg',
        status: 'active',
        profile: { displayName: 'Admin PLU', firstName: 'Admin', lastName: 'PLU' },
      },
    ])
    const target = listen(createApp({ prisma }))

    const login = await fetch(`${target.url}/api/auth/login`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ email: ' ADMIN@PLUARG.COM ', password: 'clave-segura-123' }),
    })
    const body = await login.json()
    const cookie = sessionCookie(login)

    expect(login.status).toBe(200)
    expect(login.headers.get('set-cookie')).toContain('HttpOnly')
    expect(cookie).toMatch(/^plu_session=/)
    expect(body.user).toEqual({
      id: 'usr-1',
      email: 'admin@pluarg.com',
      name: 'Admin PLU',
      role: 'admin_plu_arg',
      roleKey: 'admin_plu_arg',
      roleLabel: null,
      permissions: expect.arrayContaining([
        'admin.dashboard.read',
        'admin.users.write',
        'admin.roles.read',
      ]),
      status: 'active',
      mustChangePassword: false,
      eventId: null,
      eventSlug: null,
      // La cuenta común no es de rol por evento: el candado no la toca.
      eventScoped: false,
      scope: 'global',
      // Zona de seguridad del evento: nula en cuentas de staff.
      securityZoneId: null,
      // El puesto de seguridad (nombre y alcance) viaja con la sesión: sin
      // él, quien escanea en la puerta no sabe a qué sector está habilitado.
      securityZone: null,
      lastLoginAt: expect.any(String),
    })

    const me = await fetch(`${target.url}/api/auth/me`, { headers: { Cookie: cookie } })

    expect(me.status).toBe(200)
    expect(await me.json()).toEqual({ user: body.user })

    await target.close()
  })

  it('Recordarme pone Max-Age de 7 días; sin el flag la cookie es de sesión', async () => {
    const prisma = createPrismaDouble([
      {
        id: 'usr-1',
        email: 'admin@pluarg.com',
        passwordHash: await hashPassword('clave-segura-123'),
        role: 'admin_plu_arg',
        status: 'active',
        profile: { displayName: 'Admin PLU', firstName: 'Admin', lastName: 'PLU' },
      },
    ])
    const target = listen(createApp({ prisma }))

    const ephemeral = await fetch(`${target.url}/api/auth/login`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ email: 'admin@pluarg.com', password: 'clave-segura-123' }),
    })
    const ephemeralCookie = ephemeral.headers.get('set-cookie') ?? ''
    expect(ephemeralCookie).toContain('HttpOnly')
    expect(ephemeralCookie.toLowerCase()).not.toContain('max-age')

    const remembered = await fetch(`${target.url}/api/auth/login`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        email: 'admin@pluarg.com',
        password: 'clave-segura-123',
        remember: true,
      }),
    })
    const rememberedCookie = remembered.headers.get('set-cookie') ?? ''
    expect(rememberedCookie.toLowerCase()).toContain('max-age=604800')

    await target.close()
  })

  it('rechaza credenciales invalidas y usuarios no activos con mensaje generico', async () => {
    const prisma = createPrismaDouble([
      {
        id: 'usr-1',
        email: 'admin@pluarg.com',
        passwordHash: await hashPassword('clave-segura-123'),
        role: 'admin_plu_arg',
        status: 'disabled',
        profile: { displayName: 'Admin PLU', firstName: 'Admin', lastName: 'PLU' },
      },
    ])
    const target = listen(createApp({ prisma }))

    const response = await fetch(`${target.url}/api/auth/login`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ email: 'admin@pluarg.com', password: 'clave-segura-123' }),
    })

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'Credenciales invalidas.' })

    await target.close()
  })

  it('cierra sesion y revoca el acceso posterior', async () => {
    const prisma = createPrismaDouble([
      {
        id: 'usr-1',
        email: 'admin@pluarg.com',
        passwordHash: await hashPassword('clave-segura-123'),
        role: 'admin_plu_arg',
        status: 'active',
        profile: { displayName: 'Admin PLU', firstName: 'Admin', lastName: 'PLU' },
      },
    ])
    const target = listen(createApp({ prisma }))

    const login = await fetch(`${target.url}/api/auth/login`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ email: 'admin@pluarg.com', password: 'clave-segura-123' }),
    })
    const cookie = sessionCookie(login)

    const logout = await fetch(`${target.url}/api/auth/logout`, {
      method: 'POST',
      headers: authHeaders(cookie),
    })

    expect(logout.status).toBe(204)

    const me = await fetch(`${target.url}/api/auth/me`, { headers: { Cookie: cookie } })

    // Soft-probe: sin sesión activa responde 200 + user null (no 401).
    expect(me.status).toBe(200)
    expect(await me.json()).toEqual({ user: null })

    await target.close()
  })

  /**
   * La validación de sesión tiene caché en memoria (server/lib/sessionCache.js)
   * para no pagar una consulta por request. Estos dos casos fijan las dos mitades
   * del trato: que efectivamente ahorre la consulta, y que revocar siga cortando
   * en el acto igual que antes.
   */
  it('relee la sesión de la base en cada request', async () => {
    const prisma = createPrismaDouble([
      {
        id: 'usr-1',
        email: 'admin@pluarg.com',
        passwordHash: await hashPassword('clave-segura-123'),
        role: 'admin_plu_arg',
        status: 'active',
        profile: { displayName: 'Admin PLU', firstName: 'Admin', lastName: 'PLU' },
      },
    ])
    let sessionReads = 0
    const findUnique = prisma.session.findUnique
    prisma.session.findUnique = async (args) => {
      sessionReads += 1
      return findUnique(args)
    }

    const target = listen(createApp({ prisma }))
    const login = await fetch(`${target.url}/api/auth/login`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ email: 'admin@pluarg.com', password: 'clave-segura-123' }),
    })
    const cookie = sessionCookie(login)

    const first = await fetch(`${target.url}/api/auth/me`, { headers: { Cookie: cookie } })
    expect(first.status).toBe(200)
    expect(sessionReads).toBe(1)

    // Sin caché en memoria: las instancias comparten la base, y una baja o un
    // cambio de permisos hecho en otra tiene que verse en el próximo pedido.
    for (let index = 0; index < 3; index += 1) {
      const repeat = await fetch(`${target.url}/api/auth/me`, { headers: { Cookie: cookie } })
      expect((await repeat.json()).user?.email).toBe('admin@pluarg.com')
    }
    expect(sessionReads).toBe(4)

    await target.close()
  })

  it('corta en el acto una sesión revocada aunque estuviera cacheada', async () => {
    const users = [
      {
        id: 'usr-1',
        email: 'admin@pluarg.com',
        passwordHash: await hashPassword('clave-segura-123'),
        role: 'admin_plu_arg',
        status: 'active',
        profile: { displayName: 'Admin PLU', firstName: 'Admin', lastName: 'PLU' },
      },
    ]
    const prisma = createPrismaDouble(users)
    const target = listen(createApp({ prisma }))

    const login = await fetch(`${target.url}/api/auth/login`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ email: 'admin@pluarg.com', password: 'clave-segura-123' }),
    })
    const cookie = sessionCookie(login)

    // Se calienta la caché.
    expect((await fetch(`${target.url}/api/auth/me`, { headers: { Cookie: cookie } })).status).toBe(
      200,
    )

    // Suspensión: es el camino que corre users.js al dar de baja o cambiar el
    // rol. Sin la purga, la sesión seguiría resolviéndose desde memoria con la
    // matriz de permisos vieja hasta que venciera el TTL.
    const { revokeSessionsForUser } = await import('../server/services/sessionService.js')
    await revokeSessionsForUser({ prisma, userId: 'usr-1' })

    const after = await fetch(`${target.url}/api/auth/me`, { headers: { Cookie: cookie } })
    expect(after.status).toBe(200)
    expect(await after.json()).toEqual({ user: null })

    await target.close()
  })

  it('emite cookie de atleta para staff sin revocar plu_session', async () => {
    const prisma = createPrismaDouble([
      {
        id: 'usr-1',
        email: 'admin@pluarg.com',
        passwordHash: await hashPassword('clave-segura-123'),
        role: 'admin_plu_arg',
        status: 'active',
        profile: {
          displayName: 'Admin PLU',
          firstName: 'Admin',
          lastName: 'PLU',
          phone: null,
        },
      },
    ])

    const athleteSessions = []
    const athletesStore = []
    const supabaseAdmin = {
      from(table) {
        if (table === 'athletes') {
          const state = { filters: {}, mode: 'select' }
          const api = {
            select() {
              return api
            },
            insert(row) {
              state.mode = 'insert'
              state.row = {
                id: 'ath-bridge-1',
                ...row,
              }
              athletesStore.push(state.row)
              return api
            },
            update(patch) {
              state.mode = 'update'
              state.patch = patch
              return api
            },
            eq(column, value) {
              state.filters[column] = value
              return api
            },
            is() {
              return api
            },
            maybeSingle: async () => {
              const hit = athletesStore.find(
                (row) =>
                  row.email === state.filters.email &&
                  row.organization_id === state.filters.organization_id,
              )
              return { data: hit ?? null, error: null }
            },
            single: async () => ({ data: state.row, error: null }),
          }
          return api
        }
        if (table === 'athlete_credentials') {
          return {
            insert: async () => ({ data: { athlete_id: 'ath-bridge-1' }, error: null }),
          }
        }
        if (table === 'athlete_sessions') {
          return {
            insert: async (row) => {
              athleteSessions.push(row)
              return { data: row, error: null }
            },
          }
        }
        if (table === 'domain_audit_logs' || table === 'operational_event_logs') {
          return {
            insert: async () => ({ data: {}, error: null }),
          }
        }
        throw new Error(`Tabla inesperada: ${table}`)
      },
    }

    const target = listen(createApp({ prisma, supabaseAdmin }))
    const login = await fetch(`${target.url}/api/auth/login`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ email: 'admin@pluarg.com', password: 'clave-segura-123' }),
    })
    const staffCookie = sessionCookie(login)
    expect(login.status).toBe(200)
    expect(staffCookie).toMatch(/^plu_session=/)

    const bridge = await fetch(`${target.url}/api/auth/athlete-session`, {
      method: 'POST',
      headers: authHeaders(staffCookie),
      body: '{}',
    })
    const bridgeBody = await bridge.json()
    const cookieHeader = bridge.headers.get('set-cookie') ?? ''

    expect(bridge.status).toBe(200)
    expect(bridgeBody.user).toMatchObject({
      role: 'athlete_plu',
      athleteId: 'ath-bridge-1',
      email: 'admin@pluarg.com',
      staffAvailable: true,
    })
    expect(bridgeBody.created).toBe(true)
    expect(cookieHeader).toContain('plu_athlete_session=')
    // La cookie de staff no se limpia en este response.
    expect(cookieHeader).not.toMatch(/plu_session=;/)
    expect(athleteSessions).toHaveLength(1)

    const me = await fetch(`${target.url}/api/auth/me`, { headers: { Cookie: staffCookie } })
    expect(me.status).toBe(200)
    expect((await me.json()).user?.id).toBe('usr-1')

    await target.close()
  })
})
