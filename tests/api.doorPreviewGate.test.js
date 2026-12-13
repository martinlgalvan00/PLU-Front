import { describe, expect, it } from 'vitest'
import { createApp } from '../server/app.js'
import { hashPassword } from '../server/services/passwordService.js'
import { createAccessToken } from '../server/services/securityAccessToken.js'

/**
 * La puerta en una preview de Vercel. El 12/12, 4 de los 5 ingresos por código
 * de puerta fueron en la preview de `dev`, que opera contra la base de
 * producción: el puesto quedaba andando en un sitio que nadie miraba. En una
 * preview la puerta responde 403 con el dominio oficial, salvo que QA la
 * habilite con ALLOW_PREVIEW_DOOR_LOGIN=true; los links que arma el panel
 * apuntan siempre a producción.
 */

const SECRET = 'test-secret-puerta-preview-plu'
const SLUG = 'torneo-de-prueba-2099'
const LOCAL_ENV = { AUTH_SECRET: SECRET, APP_URL: 'http://localhost:5173' }
const PREVIEW_ENV = {
  ...LOCAL_ENV,
  VERCEL_ENV: 'preview',
  VERCEL_BRANCH_URL: 'plu-git-dev-prueba.vercel.app',
}
const ADMIN_PASSWORD = 'clave-admin-123'
const GUARD_PASSWORD = 'clave-puerta-456'

function listen(app) {
  const server = app.listen(0)
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function headers(cookie) {
  return {
    Origin: 'http://localhost:5173',
    'Content-Type': 'application/json',
    'X-PLU-Request': 'browser',
    ...(cookie ? { Cookie: cookie } : {}),
  }
}

function createPrismaDouble(users) {
  const sessions = []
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
        users.find(
          (user) =>
            (!where?.eventSlug || user.eventSlug === where.eventSlug) &&
            (!where?.role || user.role === where.role) &&
            (!where?.securityAccessCode || user.securityAccessCode === where.securityAccessCode),
        ) ?? null,
      findMany: async () => users,
      update: async ({ where, data }) => {
        const user = users.find((item) => item.id === where.id)
        const { accessRole: _accessRole, profile: _profile, securityAccessVersion, ...plain } = data
        Object.assign(user, plain)
        if (securityAccessVersion !== undefined) {
          user.securityAccessVersion = typeof securityAccessVersion === 'number'
            ? securityAccessVersion
            : (user.securityAccessVersion ?? 0) + securityAccessVersion.increment
        }
        return user
      },
    },
    session: {
      create: async ({ data }) => {
        const session = { id: `ses-${sessions.length + 1}`, createdAt: new Date(), ...data }
        sessions.push(session)
        return session
      },
      findUnique: async ({ where }) => {
        const session = sessions.find((item) => item.tokenHash === where.tokenHash)
        return session ? { ...session, user: users.find((user) => user.id === session.userId) } : null
      },
      updateMany: async () => ({ count: 0 }),
    },
  }
}

function eventDouble() {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { id: 'evt-1', slug: SLUG, title: 'Torneo de prueba', ends_at: '2099-12-16T22:00:00.000Z' },
            error: null,
          }),
        }),
      }),
      insert: async () => ({ error: null }),
    }),
  }
}

async function buildUsers() {
  return [
    {
      id: 'usr-admin',
      email: 'admin@prueba.test',
      passwordHash: await hashPassword(ADMIN_PASSWORD),
      role: 'admin_maximal',
      status: 'active',
      profile: { firstName: 'Admin', lastName: 'Prueba' },
      eventId: null,
    },
    {
      id: 'usr-guard',
      email: 'puesto@prueba.test',
      passwordHash: await hashPassword(GUARD_PASSWORD),
      role: 'seguridad_plu_arg',
      status: 'active',
      profile: { firstName: 'Puesto', lastName: 'Prueba' },
      eventId: 'evt-1',
      eventSlug: SLUG,
    },
  ]
}

async function setup(env) {
  const users = await buildUsers()
  const target = listen(createApp({ prisma: createPrismaDouble(users), supabaseAdmin: eventDouble(), env }))
  const post = (path, body, cookie) =>
    fetch(`${target.url}${path}`, { method: 'POST', headers: headers(cookie), body: JSON.stringify(body) })
  return { target, post }
}

const tokenFor = (userId) =>
  createAccessToken({
    userId,
    eventId: 'evt-1',
    expiresAt: new Date(Date.now() + 60_000),
    secret: SECRET,
  })

describe('puerta de Seguridad en una preview de Vercel', () => {
  it('el link de puerta responde 403 con el dominio oficial y no abre sesión', async () => {
    const { target, post } = await setup(PREVIEW_ENV)
    try {
      const response = await post('/api/auth/security-gate', { token: tokenFor('usr-guard') })
      const body = await response.json()
      expect(response.status).toBe(403)
      expect(body.code).toBe('door_login_production_only')
      expect(body.error).toBe('Este acceso funciona solo en www.powerliftingunited.ar')
      expect(response.headers.get('set-cookie')).toBeNull()

      const byCode = await post('/api/auth/security-gate', { code: 'ABC-DEF', eventSlug: SLUG })
      expect(byCode.status).toBe(403)
    } finally {
      await target.close()
    }
  })

  it('el login con el evento del puesto también se cierra; el login del panel sigue', async () => {
    const { target, post } = await setup(PREVIEW_ENV)
    try {
      const door = await post('/api/auth/login', {
        email: 'puesto@prueba.test',
        password: GUARD_PASSWORD,
        eventSlug: SLUG,
      })
      expect(door.status).toBe(403)
      expect((await door.json()).code).toBe('door_login_production_only')

      const panel = await post('/api/auth/login', { email: 'admin@prueba.test', password: ADMIN_PASSWORD })
      expect(panel.status).toBe(200)
    } finally {
      await target.close()
    }
  })

  it('con ALLOW_PREVIEW_DOOR_LOGIN=true la preview abre la puerta para QA', async () => {
    const { target, post } = await setup({ ...PREVIEW_ENV, ALLOW_PREVIEW_DOOR_LOGIN: 'true' })
    try {
      const response = await post('/api/auth/security-gate', { token: tokenFor('usr-guard') })
      expect(response.status).toBe(200)
    } finally {
      await target.close()
    }
  })

  it('en local la puerta funciona como siempre', async () => {
    const { target, post } = await setup(LOCAL_ENV)
    try {
      const response = await post('/api/auth/security-gate', { token: tokenFor('usr-guard') })
      expect(response.status).toBe(200)
    } finally {
      await target.close()
    }
  })

  it('el link que copia el admin desde la preview lleva al sitio oficial', async () => {
    const { target, post } = await setup(PREVIEW_ENV)
    try {
      const login = await post('/api/auth/login', { email: 'admin@prueba.test', password: ADMIN_PASSWORD })
      const cookie = login.headers.get('set-cookie')?.split(';')[0]
      const response = await post(
        '/api/auth/security-users/usr-guard/access-link',
        { sendEmail: false },
        cookie,
      )
      const body = await response.json()
      expect(response.status).toBe(200)
      expect(body.url.startsWith(`https://www.powerliftingunited.ar/evento/${SLUG}/seguridad#c=`)).toBe(true)
    } finally {
      await target.close()
    }
  })
})
