import { describe, expect, it } from 'vitest'
import { createApp } from '../server/app.js'
import { hashPassword } from '../server/services/passwordService.js'

const ENV = { AUTH_SECRET: 'test-secret-alta-de-staff-plu', APP_URL: 'http://localhost:5173' }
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

// Doble de Prisma con lo justo para /api/auth/login (sesión) y /api/users.
function createPrismaDouble(seedUsers) {
  const users = [...seedUsers]
  const sessions = []
  const auditLogs = []
  let seq = users.length
  const prisma = {
    user: {
      findUnique: async ({ where }) => {
        if (where.email) return users.find((user) => user.email === where.email) ?? null
        return users.find((user) => user.id === where.id) ?? null
      },
      findMany: async ({ where }) => {
        const roles = where?.role?.in
        return users.filter((user) => (roles ? roles.includes(user.role) : true))
      },
      create: async ({ data }) => {
        seq += 1
        const user = {
          id: `usr-${seq}`,
          email: data.email,
          role: data.role,
          status: data.status,
          passwordHash: data.passwordHash ?? null,
          mustChangePassword: data.mustChangePassword ?? false,
          passwordExpiresAt: data.passwordExpiresAt ?? null,
          eventId: data.eventId ?? null,
          eventSlug: data.eventSlug ?? null,
          profile: data.profile?.create ?? null,
        }
        users.push(user)
        return user
      },
      update: async ({ where, data }) => {
        const user = users.find((item) => item.id === where.id)
        const { profile, identities, ...rest } = data
        Object.assign(user, rest)
        if (profile?.upsert) user.profile = { ...(user.profile ?? {}), ...profile.upsert.update }
        if (identities?.deleteMany) user.identities = []
        return user
      },
      delete: async ({ where }) => {
        const index = users.findIndex((item) => item.id === where.id)
        if (index === -1) throw new Error('Usuario inexistente')
        const [deleted] = users.splice(index, 1)
        return deleted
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
      updateMany: async () => ({ count: 0 }),
    },
    auditLog: {
      create: async ({ data }) => {
        const auditLog = { id: `audit-${auditLogs.length + 1}`, ...data }
        auditLogs.push(auditLog)
        return auditLog
      },
    },
  }

  prisma.$transaction = async (callback) => callback(prisma)
  prisma._state = { auditLogs, users }
  return prisma
}

async function buildAdmin(role = 'admin_plu_arg') {
  return {
    id: 'usr-admin',
    email: 'admin@pluarg.test',
    passwordHash: await hashPassword(ADMIN_PASSWORD),
    role,
    status: 'active',
    profile: { firstName: 'Admin', lastName: 'PLU' },
    eventId: null,
    eventSlug: null,
  }
}

async function loginAdmin(url) {
  const response = await fetch(`${url}/api/auth/login`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ email: 'admin@pluarg.test', password: ADMIN_PASSWORD }),
  })
  return response.headers.get('set-cookie')?.split(';')[0]
}


function staff(overrides = {}) {
  return {
    id: 'usr-plu',
    email: 'equipo@pluarg.test',
    passwordHash: 'hash-viejo',
    mustChangePassword: false,
    role: 'operador_plu_arg',
    status: 'active',
    profile: { firstName: 'Equipo', lastName: 'PLU', displayName: 'Equipo PLU' },
    identities: [{ provider: 'auth0', providerSubject: 'google|viejo' }],
    eventId: null,
    eventSlug: null,
    ...overrides,
  }
}

async function patchProfile(url, cookie, userId, body) {
  const response = await fetch(`${url}/api/users/${userId}/profile`, {
    method: 'PATCH',
    headers: authHeaders(cookie),
    body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

describe('editar nombre y mail de un empleado (PATCH /api/users/:id/profile)', () => {
  it('corrige solo el nombre sin tocar el acceso', async () => {
    const prisma = createPrismaDouble([await buildAdmin(), staff()])
    const target = listen(createApp({ prisma, env: ENV }))
    try {
      const cookie = await loginAdmin(target.url)
      const { status, body } = await patchProfile(target.url, cookie, 'usr-plu', {
        name: 'Juan Martín Funes',
      })
      const saved = prisma._state.users.find((user) => user.id === 'usr-plu')
      expect(status).toBe(200)
      expect(body.user.name).toBe('Juan Martín Funes')
      expect(body.emailed).toBe(false)
      expect(saved.profile).toMatchObject({ firstName: 'Juan', lastName: 'Martín Funes' })
      expect(saved.passwordHash).toBe('hash-viejo')
      expect(saved.identities).toHaveLength(1)
      expect(prisma._state.auditLogs).toContainEqual(
        expect.objectContaining({
          action: 'user.profile_updated',
          entityId: 'usr-plu',
          after: { name: 'Juan Martín Funes' },
        }),
      )
    } finally {
      await target.close()
    }
  })

  it('cambiar el mail emite una invitación nueva y corta los logins del mail viejo', async () => {
    const prisma = createPrismaDouble([await buildAdmin(), staff()])
    const target = listen(createApp({ prisma, env: ENV }))
    try {
      const cookie = await loginAdmin(target.url)
      const { status, body } = await patchProfile(target.url, cookie, 'usr-plu', {
        email: ' Nuevo@PLUarg.test ',
        sendEmail: false,
        returnLink: true,
      })
      const saved = prisma._state.users.find((user) => user.id === 'usr-plu')
      expect(status).toBe(200)
      expect(body.user.email).toBe('nuevo@pluarg.test')
      expect(body.invitationUrl).toEqual(expect.any(String))
      expect(saved.mustChangePassword).toBe(true)
      expect(saved.passwordHash).not.toBe('hash-viejo')
      expect(saved.identities).toEqual([])
      expect(prisma._state.auditLogs).toContainEqual(
        expect.objectContaining({
          action: 'user.credential_issued',
          entityId: 'usr-plu',
          after: { reason: 'email_change' },
        }),
      )
      expect(prisma._state.auditLogs).toContainEqual(
        expect.objectContaining({
          action: 'user.profile_updated',
          before: { email: 'equipo@pluarg.test' },
          after: { email: 'nuevo@pluarg.test' },
        }),
      )
    } finally {
      await target.close()
    }
  })

  it('el mismo mail no cuenta como cambio', async () => {
    const prisma = createPrismaDouble([await buildAdmin(), staff()])
    const target = listen(createApp({ prisma, env: ENV }))
    try {
      const cookie = await loginAdmin(target.url)
      const { status, body } = await patchProfile(target.url, cookie, 'usr-plu', {
        email: 'equipo@pluarg.test',
      })
      expect(status).toBe(200)
      expect(body.emailed).toBe(false)
      expect(prisma._state.users.find((user) => user.id === 'usr-plu').passwordHash).toBe('hash-viejo')
    } finally {
      await target.close()
    }
  })

  it('rechaza un mail que ya usa otra cuenta (409)', async () => {
    const prisma = createPrismaDouble([
      await buildAdmin(),
      staff(),
      staff({ id: 'usr-otro', email: 'otro@pluarg.test' }),
    ])
    const target = listen(createApp({ prisma, env: ENV }))
    try {
      const cookie = await loginAdmin(target.url)
      const { status } = await patchProfile(target.url, cookie, 'usr-plu', {
        email: 'otro@pluarg.test',
      })
      expect(status).toBe(409)
    } finally {
      await target.close()
    }
  })

  it('no edita la propia cuenta, ni sin datos, ni a Seguridad', async () => {
    const prisma = createPrismaDouble([
      await buildAdmin(),
      staff({ id: 'usr-seg', role: 'seguridad_plu_arg', email: 'seg@pluarg.test' }),
    ])
    const target = listen(createApp({ prisma, env: ENV }))
    try {
      const cookie = await loginAdmin(target.url)
      expect((await patchProfile(target.url, cookie, 'usr-admin', { name: 'Otro Nombre' })).status).toBe(400)
      expect((await patchProfile(target.url, cookie, 'usr-seg', { name: 'Otro Nombre' })).status).toBe(400)
      expect((await patchProfile(target.url, cookie, 'usr-plu', {})).status).toBe(400)
    } finally {
      await target.close()
    }
  })

  it('no edita a un Super Admin desde una cuenta de menor rango', async () => {
    const prisma = createPrismaDouble([
      await buildAdmin(),
      staff({ id: 'usr-max', role: 'admin_maximal', email: 'max@pluarg.test' }),
    ])
    const target = listen(createApp({ prisma, env: ENV }))
    try {
      const cookie = await loginAdmin(target.url)
      const { status } = await patchProfile(target.url, cookie, 'usr-max', { email: 'yo@pluarg.test' })
      expect(status).toBe(403)
      expect(prisma._state.users.find((user) => user.id === 'usr-max').email).toBe('max@pluarg.test')
    } finally {
      await target.close()
    }
  })
})
