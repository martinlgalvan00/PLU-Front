import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { hashPassword } from '../server/services/passwordService.js'

/**
 * Alta de equipo de Seguridad dentro de un evento, de punta a punta:
 * quien administra carga las cuentas, cada persona entra con SU link/código y
 * queda dentro de SU evento. Corre contra dobles en memoria (sin Supabase real).
 *
 * Importante para quien da de alta: la clave temporal NO sirve en el login
 * general (responde `event_scope_mismatch`); la puerta se abre con el link o el
 * código personal que devuelve el alta.
 */

const SECRET = 'test-secret-equipo-seguridad-plu'
const ENV = { AUTH_SECRET: SECRET, APP_URL: 'http://localhost:5173' }
const ADMIN_PASSWORD = 'clave-admin-123'
const SLUG = 'pitbull-classic-2026'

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

function createPrismaDouble(users, grants = null) {
  const sessions = []
  let sequence = users.length
  return {
    users,
    ...(grants
      ? {
          userEventAccess: {
            findMany: async ({ where }) =>
              grants
                .filter((grant) => grant.eventId === where.eventId)
                .map((grant) => ({
                  eventSlug: grant.eventSlug,
                  securityTitle: grant.securityTitle ?? null,
                  user: users.find((user) => user.id === grant.userId),
                })),
          },
        }
      : {}),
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
      findMany: async ({ where } = {}) => {
        if (where?.email?.in) return users.filter((user) => where.email.in.includes(user.email))
        if (where?.eventId) {
          return users.filter(
            (user) => user.eventId === where.eventId && user.role === 'seguridad_plu_arg',
          )
        }
        return users
      },
      create: async ({ data }) => {
        if (users.some((user) => user.email === data.email)) {
          throw Object.assign(new Error('Correo duplicado'), { code: 'P2002' })
        }
        sequence += 1
        const user = {
          id: `usr-created-${sequence}`,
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
        if (!user ||
            (where.status && where.status !== user.status) ||
            (where.securityAccessVersion !== undefined && where.securityAccessVersion !== (user.securityAccessVersion ?? 0))) {
          throw Object.assign(new Error('Acceso actualizado'), { code: 'P2025' })
        }
        const { accessRole: _accessRole, profile, securityAccessVersion, ...plain } = data
        Object.assign(user, plain)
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
      updateMany: async ({ where, data }) => {
        const matches = users.filter(
          (user) =>
            (!where?.eventId || user.eventId === where.eventId) &&
            (!where?.role || user.role === where.role),
        )
        matches.forEach((user) => Object.assign(user, data))
        return { count: matches.length }
      },
    },
    session: {
      create: async ({ data }) => {
        const session = { id: `ses-${sessions.length + 1}`, createdAt: new Date(), ...data }
        sessions.push(session)
        return session
      },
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
      updateMany: async () => ({ count: 0 }),
    },
  }
}

function eventDouble({ endsAt = '2099-12-16T22:00:00.000Z' } = {}) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { id: 'evt-1', slug: SLUG, title: 'Pitbull Classic', ends_at: endsAt },
            error: null,
          }),
        }),
      }),
      insert: async () => ({ error: null }),
    }),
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

async function login(url, email, password, eventSlug) {
  const response = await fetch(`${url}/api/auth/login`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ email, password, eventSlug }),
  })
  return { response, cookie: response.headers.get('set-cookie')?.split(';')[0] }
}

// Bandeja de salida en memoria: sin ella el aviso corre en modo degradado, sin
// idempotencia, y no se puede probar el reenvío.
function mailDouble() {
  const rows = new Map()
  const send = vi.fn().mockResolvedValue({ messageId: 'm-1' })
  let entityRows = []
  return {
    send,
    setEntityRows: (next) => {
      entityRows = next
    },
    entityRows: (ids) => entityRows.filter((row) => ids.includes(row.entity_id)),
    brevo: { configured: true, send },
    notificationRepository: {
      async beginEmail(input) {
        if (rows.has(input.idempotencyKey)) {
          return { emailLog: rows.get(input.idempotencyKey), created: false }
        }
        const row = { id: `log-${rows.size + 1}`, status: 'processing', attempts_count: 1 }
        rows.set(input.idempotencyKey, row)
        return { emailLog: row, created: true }
      },
      async completeEmail(id, patch) {
        const row = [...rows.values()].find((candidate) => candidate.id === id)
        row.status = patch.status
        return row
      },
      async reopenFailedEmail() {
        return null
      },
      async findSuppression() {
        return null
      },
    },
  }
}

// Eventos + auditoría operativa en memoria: los ingresos que registra el login
// son los que después lee el tablero de "¿listo?".
function eventAndAuditDouble({ endsAt } = {}) {
  const events = eventDouble({ endsAt })
  const logs = []
  let clock = Date.parse('2026-12-12T09:00:00.000Z')
  return {
    logs,
    from(table) {
      if (table !== 'operational_event_logs') return events.from(table)
      const filters = []
      const query = {
        insert: async (row) => {
          clock += 1000
          logs.unshift({ ...row, created_at: new Date(clock).toISOString() })
          return { error: null }
        },
        select: () => query,
        eq: (column, value) => {
          filters.push((row) => row[column] === value)
          return query
        },
        in: (column, values) => {
          filters.push((row) => values.includes(row[column]))
          return query
        },
        order: () => query,
        limit: async (count) => ({
          data: logs.filter((row) => filters.every((keep) => keep(row))).slice(0, count),
          error: null,
        }),
      }
      return query
    },
  }
}

async function setup({ users = [], endsAt, mail = null, grants = null, audit = false } = {}) {
  const admin = await buildAdmin()
  const prisma = createPrismaDouble([admin, ...users], grants)
  const supabaseAdmin = audit ? eventAndAuditDouble({ endsAt }) : eventDouble({ endsAt })
  const target = listen(
    createApp({
      prisma,
      supabaseAdmin,
      env: ENV,
      ...(mail ? { brevo: mail.brevo, notificationRepository: mail.notificationRepository } : {}),
    }),
  )
  const { cookie } = await login(target.url, admin.email, ADMIN_PASSWORD)
  const bulk = (payload) =>
    fetch(`${target.url}/api/auth/security-users/bulk`, {
      method: 'POST',
      headers: headers(cookie),
      body: JSON.stringify({ eventId: 'evt-1', sendEmail: false, ...payload }),
    })
  const enterWithCode = (code, eventSlug = SLUG) =>
    fetch(`${target.url}/api/auth/security-gate`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ code, eventSlug }),
    })
  return { admin, prisma, target, cookie, bulk, enterWithCode, supabaseAdmin }
}

// El código viaja en el fragmento (#c=): no llega al servidor ni a sus logs.
const codeOf = (item) =>
  new URLSearchParams(new URL(item.accessUrl).hash.replace(/^#/, '')).get('c')

describe('alta de equipo de Seguridad en un evento: recorrido completo', () => {
  it('cada persona dada de alta entra con su propio link y queda dentro de su evento', async () => {
    const { target, bulk, enterWithCode } = await setup()
    try {
      const response = await bulk({
        users: [
          { name: 'Puerta Uno', email: 'puerta1@pluarg.test' },
          { name: 'Puerta Dos', email: 'puerta2@pluarg.test' },
          { name: 'Puerta Tres', email: 'puerta3@pluarg.test' },
        ],
      })
      const body = await response.json()
      expect(response.status).toBe(201)
      expect(body.created).toHaveLength(3)

      // Cada link lleva un código distinto: nadie entra como otra persona.
      const codes = body.created.map(codeOf)
      expect(new Set(codes).size).toBe(3)

      for (const item of body.created) {
        const entered = await enterWithCode(codeOf(item))
        const session = await entered.json()
        expect(entered.status).toBe(200)
        expect(entered.headers.get('set-cookie')).toContain('HttpOnly')
        expect(session.user).toMatchObject({
          email: item.user.email,
          role: 'seguridad_plu_arg',
          eventSlug: SLUG,
        })

        // La sesión que se abre es usable: /me responde con la misma cuenta.
        const cookie = entered.headers.get('set-cookie').split(';')[0]
        const me = await fetch(`${target.url}/api/auth/me`, { headers: headers(cookie) })
        expect(me.status).toBe(200)
        expect((await me.json()).user).toMatchObject({ email: item.user.email })
      }
    } finally {
      await target.close()
    }
  })

  it('el link sólo abre la puerta de SU evento', async () => {
    const { target, bulk, enterWithCode } = await setup()
    try {
      const body = await (
        await bulk({ users: [{ name: 'Puerta Uno', email: 'puerta1@pluarg.test' }] })
      ).json()
      const code = codeOf(body.created[0])

      expect((await enterWithCode(code, 'otro-evento-2026')).status).toBe(401)
      expect((await enterWithCode(code)).status).toBe(200)
      // Un código inventado tampoco entra.
      expect((await enterWithCode('ZZZ-ZZZ')).status).toBe(401)
    } finally {
      await target.close()
    }
  })

  it('la clave temporal no abre el login general: el aviso dice a qué puerta ir', async () => {
    const { target, bulk } = await setup()
    try {
      const body = await (
        await bulk({ users: [{ name: 'Puerta Uno', email: 'puerta1@pluarg.test' }] })
      ).json()
      const [item] = body.created
      expect(item.tempPassword).toBeTruthy()

      const { response, cookie } = await login(target.url, item.user.email, item.tempPassword)
      const refusal = await response.json()
      expect(response.status).toBe(401)
      expect(refusal).toMatchObject({ code: 'event_scope_mismatch', eventSlug: SLUG })
      expect(cookie).toBeUndefined()
    } finally {
      await target.close()
    }
  })

  it('el email se guarda en minúsculas aunque lo carguen con mayúsculas y espacios', async () => {
    const { target, prisma, bulk } = await setup()
    try {
      const response = await bulk({
        users: [{ name: 'Puerta Uno', email: '  Puerta1@PLUARG.test ' }],
      })
      const body = await response.json()
      expect(response.status).toBe(201)
      expect(body.created[0].user.email).toBe('puerta1@pluarg.test')
      expect(prisma.users.some((user) => user.email === 'puerta1@pluarg.test')).toBe(true)
    } finally {
      await target.close()
    }
  })

  it('reenviar el mismo lote (el primer intento "no cargó") no duplica ni rompe los links', async () => {
    const { target, prisma, bulk, enterWithCode } = await setup()
    try {
      const payload = { users: [{ name: 'Puerta Uno', email: 'puerta1@pluarg.test' }] }
      const first = await (await bulk(payload)).json()
      const second = await (await bulk(payload)).json()

      expect(second.created).toHaveLength(1)
      expect(second.created[0].reused).toBe(true)
      expect(second.skipped).toEqual([])
      expect(prisma.users.filter((user) => user.email === 'puerta1@pluarg.test')).toHaveLength(1)

      // El link que ya se había mandado sigue sirviendo.
      expect(codeOf(second.created[0])).toBe(codeOf(first.created[0]))
      expect((await enterWithCode(codeOf(first.created[0]))).status).toBe(200)
    } finally {
      await target.close()
    }
  })

  it('volver a dar de alta una cuenta una por una tampoco cambia el link que ya tenía', async () => {
    const { target, cookie, enterWithCode } = await setup()
    try {
      const single = () =>
        fetch(`${target.url}/api/auth/security-users`, {
          method: 'POST',
          headers: headers(cookie),
          body: JSON.stringify({
            eventId: 'evt-1',
            name: 'Puerta Uno',
            email: 'puerta1@pluarg.test',
            sendEmail: false,
          }),
        }).then((response) => response.json())

      const first = await single()
      const second = await single()

      expect(second.reused).toBe(true)
      expect(second.accessCode).toBe(first.accessCode)
      // Activa y del mismo evento: la contraseña del primer mail sigue valiendo.
      expect(second.tempPassword).toBeNull()
      expect((await enterWithCode(first.accessCode)).status).toBe(200)
    } finally {
      await target.close()
    }
  })

  it('un lote mezclado da de alta lo válido y explica por qué omitió el resto', async () => {
    const athlete = {
      id: 'usr-athlete',
      email: 'atleta@pluarg.test',
      passwordHash: await hashPassword('x'),
      role: 'atleta',
      status: 'active',
      profile: { firstName: 'Ata', lastName: 'Leta' },
      eventId: null,
    }
    const otherEventGuard = {
      id: 'usr-other',
      email: 'otro@pluarg.test',
      passwordHash: await hashPassword('x'),
      role: 'seguridad_plu_arg',
      status: 'active',
      profile: { firstName: 'Otro', lastName: 'Evento' },
      eventId: 'evt-2',
      eventSlug: 'otro-evento-2026',
    }
    const { target, bulk } = await setup({ users: [athlete, otherEventGuard] })
    try {
      const response = await bulk({
        users: [
          { name: 'Puerta Uno', email: 'puerta1@pluarg.test' },
          { name: 'Ata Leta', email: 'atleta@pluarg.test' },
          { name: 'Otro Evento', email: 'otro@pluarg.test' },
        ],
      })
      const body = await response.json()

      expect(response.status).toBe(201)
      expect(body.created.map((item) => item.user.email)).toEqual(['puerta1@pluarg.test'])
      expect(body.skipped).toEqual(
        expect.arrayContaining([
          { email: 'atleta@pluarg.test', reason: 'exists' },
          { email: 'otro@pluarg.test', reason: 'other_event' },
        ]),
      )
      expect(body.skipped).toHaveLength(2)
    } finally {
      await target.close()
    }
  })

  it('un correo repetido dentro del lote se rechaza entero, antes de crear nada', async () => {
    const { target, prisma, bulk } = await setup()
    try {
      const response = await bulk({
        users: [
          { name: 'Puerta Uno', email: 'puerta1@pluarg.test' },
          { name: 'Puerta Uno Bis', email: 'PUERTA1@pluarg.test' },
        ],
      })
      expect(response.status).toBe(400)
      expect(prisma.users.some((user) => user.email === 'puerta1@pluarg.test')).toBe(false)
    } finally {
      await target.close()
    }
  })

  it('rechaza más de 50 cuentas por lote y nombres demasiado cortos', async () => {
    const { target, bulk } = await setup()
    try {
      const tooMany = Array.from({ length: 51 }, (_, index) => ({
        name: `Persona ${index}`,
        email: `persona${index}@pluarg.test`,
      }))
      expect((await bulk({ users: tooMany })).status).toBe(400)
      expect((await bulk({ users: [{ name: 'Al', email: 'al@pluarg.test' }] })).status).toBe(400)
      expect((await bulk({ users: [{ name: 'Sin Correo', email: 'no-es-correo' }] })).status).toBe(
        400,
      )
    } finally {
      await target.close()
    }
  })

  it('no se pueden dar de alta cuentas en un evento que ya terminó', async () => {
    const { target, prisma, bulk } = await setup({ endsAt: '2020-01-01T00:00:00.000Z' })
    try {
      const response = await bulk({ users: [{ name: 'Puerta Uno', email: 'puerta1@pluarg.test' }] })
      expect(response.status).toBe(410)
      expect(prisma.users.some((user) => user.email === 'puerta1@pluarg.test')).toBe(false)
    } finally {
      await target.close()
    }
  })

  it('sin sesión no se da de alta a nadie, y la puerta no se da de alta a sí misma', async () => {
    const { target, bulk, enterWithCode } = await setup()
    try {
      const created = await (
        await bulk({ users: [{ name: 'Puerta Uno', email: 'puerta1@pluarg.test' }] })
      ).json()
      const guardSession = await enterWithCode(codeOf(created.created[0]))
      const guardCookie = guardSession.headers.get('set-cookie').split(';')[0]

      const payload = JSON.stringify({
        eventId: 'evt-1',
        users: [{ name: 'Intruso Uno', email: 'intruso@pluarg.test' }],
      })
      const anonymous = await fetch(`${target.url}/api/auth/security-users/bulk`, {
        method: 'POST',
        headers: headers(),
        body: payload,
      })
      const asGuard = await fetch(`${target.url}/api/auth/security-users/bulk`, {
        method: 'POST',
        headers: headers(guardCookie),
        body: payload,
      })

      expect(anonymous.status).toBe(401)
      expect(asGuard.status).toBe(403)
    } finally {
      await target.close()
    }
  })

  it('la baja masiva corta el ingreso de todo el equipo del evento', async () => {
    const { target, cookie, bulk, enterWithCode } = await setup()
    try {
      const created = await (
        await bulk({
          users: [
            { name: 'Puerta Uno', email: 'puerta1@pluarg.test' },
            { name: 'Puerta Dos', email: 'puerta2@pluarg.test' },
          ],
        })
      ).json()
      const codes = created.created.map(codeOf)
      expect((await enterWithCode(codes[0])).status).toBe(200)

      const off = await fetch(`${target.url}/api/auth/security-users/deactivate-all`, {
        method: 'POST',
        headers: headers(cookie),
        body: JSON.stringify({ eventId: 'evt-1' }),
      })
      expect(off.status).toBe(200)

      for (const code of codes) {
        expect((await enterWithCode(code)).status).toBe(401)
      }
    } finally {
      await target.close()
    }
  })
})

describe('reenvío del link de Seguridad por email', () => {
  it('dos altas simultáneas del mismo correo conservan una cuenta, un acceso y un envío', async () => {
    const mail = mailDouble()
    const { target, cookie, prisma } = await setup({ mail })
    try {
      const email = 'guardia-simultanea@pluarg.test'
      const post = () =>
        fetch(`${target.url}/api/auth/security-users`, {
          method: 'POST',
          headers: headers(cookie),
          body: JSON.stringify({ eventId: 'evt-1', email, sendEmail: true }),
        })
      const responses = await Promise.all([post(), post()])
      expect(responses.map(({ status }) => status)).toEqual([201, 201])
      const created = await Promise.all(responses.map((response) => response.json()))
      expect(prisma.users.filter((user) => user.email === email)).toHaveLength(1)
      expect(new Set(created.map((item) => item.accessCode)).size).toBe(1)
      expect(created.every((item) => item.accessCode)).toBe(true)
      expect(mail.send).toHaveBeenCalledOnce()
    } finally {
      await target.close()
    }
  })

  it('si el proveedor falla, conserva el alta y el reenvío no cambia la clave ni la sesión', async () => {
    const mail = mailDouble()
    mail.send.mockRejectedValueOnce(new Error('Proveedor no disponible'))
    const { target, cookie, bulk } = await setup({ mail })
    try {
      const email = 'guardia-envio@pluarg.test'
      const first = await bulk({ users: [{ email }], sendEmail: true })
      expect(first.status).toBe(201)
      expect(first.headers.get('cache-control')).toBe('no-store')
      const [created] = (await first.json()).created
      expect(created).toMatchObject({ emailed: false, emailStatus: 'failed' })
      const signedIn = await login(target.url, email, created.tempPassword, SLUG)
      expect(signedIn.response.status).toBe(200)

      const response = await fetch(`${target.url}/api/auth/security-users/${created.user.id}/access-link`, {
        method: 'POST',
        headers: headers(cookie),
        body: JSON.stringify({ sendEmail: true }),
      })
      expect(response.status).toBe(200)
      const resend = await response.json()
      expect(resend).toMatchObject({ emailed: true, emailStatus: 'accepted', code: created.accessCode })
      expect(resend.tempPassword).toBeUndefined()
      expect(mail.send.mock.calls[1][0].params.hasPassword).toBe(false)
      const me = await fetch(`${target.url}/api/auth/me`, { headers: headers(signedIn.cookie) })
      expect((await me.json()).user.id).toBe(created.user.id)
      expect((await login(target.url, email, created.tempPassword, SLUG)).response.status).toBe(200)
    } finally {
      await target.close()
    }
  })

  it('al reactivar, envía un acceso nuevo y vuelve inválido el anterior', async () => {
    const mail = mailDouble()
    const { target, cookie, bulk, enterWithCode } = await setup({ mail })
    try {
      const payload = { users: [{ email: 'guardia-reactivada@pluarg.test' }], sendEmail: true }
      const [first] = (await (await bulk(payload)).json()).created
      expect(first.emailStatus).toBe('accepted')
      const again = (await (await bulk(payload)).json()).created[0]
      expect(again).toMatchObject({ accessCode: first.accessCode, emailStatus: 'recent' })
      expect(mail.send).toHaveBeenCalledTimes(1)

      const disabled = await fetch(`${target.url}/api/auth/security-users/${first.user.id}/status`, {
        method: 'PATCH',
        headers: headers(cookie),
        body: JSON.stringify({ status: 'disabled' }),
      })
      expect(disabled.status).toBe(200)

      const [reactivated] = (await (await bulk(payload)).json()).created
      expect(reactivated.user.id).toBe(first.user.id)
      expect(reactivated.emailStatus).toBe('accepted')
      expect(reactivated.accessCode).not.toBe(first.accessCode)
      expect(reactivated.tempPassword).not.toBe(first.tempPassword)
      expect(mail.send).toHaveBeenCalledTimes(2)
      expect(mail.send.mock.calls[1][0].params.tempPassword).toBe(reactivated.tempPassword)
      expect((await enterWithCode(first.accessCode)).status).toBe(401)
      expect((await enterWithCode(reactivated.accessCode)).status).toBe(200)
    } finally {
      await target.close()
    }
  })

  it('renueva para el reenvío un código que venció durante un evento abierto', async () => {
    const mail = mailDouble()
    const { target, cookie, prisma, bulk, enterWithCode } = await setup({ mail })
    try {
      const email = 'guardia-renovar@pluarg.test'
      const [first] = (await (await bulk({ users: [{ email }] })).json()).created
      const record = prisma.users.find((user) => user.id === first.user.id)
      record.securityAccessExpiresAt = new Date(Date.now() - 60_000)
      const response = await fetch(`${target.url}/api/auth/security-users/${first.user.id}/access-link`, {
        method: 'POST',
        headers: headers(cookie),
        body: JSON.stringify({ sendEmail: true }),
      })
      const renewal = await response.json()
      expect(response.status).toBe(200)
      expect(renewal.emailStatus).toBe('accepted')
      expect(renewal.code).not.toBe(first.accessCode)
      expect((await enterWithCode(first.accessCode)).status).toBe(401)
      expect((await enterWithCode(renewal.code)).status).toBe(200)
      expect((await login(target.url, email, first.tempPassword, SLUG)).response.status).toBe(200)
    } finally {
      await target.close()
    }
  })

  it('cada reenvío manda un mail de verdad; el doble clic no lo repite', async () => {
    const mail = mailDouble()
    const { target, cookie, bulk } = await setup({ mail })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date())
    try {
      const created = (
        await (await bulk({ users: [{ name: 'Puerta Uno', email: 'puerta1@pluarg.test' }] })).json()
      ).created[0]
      const resend = (body = {}) =>
        fetch(`${target.url}/api/auth/security-users/${created.user.id}/access-link`, {
          method: 'POST',
          headers: headers(cookie),
          body: JSON.stringify({ sendEmail: true, ...body }),
        }).then((response) => response.json())

      // Primer reenvío: sale el mail.
      expect((await resend()).emailed).toBe(true)
      expect(mail.send).toHaveBeenCalledTimes(1)

      // Doble clic en la misma ventana: no se duplica.
      expect((await resend()).emailed).toBe(true)
      expect(mail.send).toHaveBeenCalledTimes(1)

      // Pasada la ventana, con el mismo link, "Reenviar" vuelve a mandar. Antes
      // decía "enviado" sin mandar nada.
      vi.setSystemTime(new Date(Date.now() + 3 * 60 * 1000))
      const again = await resend()
      expect(again.emailed).toBe(true)
      expect(mail.send).toHaveBeenCalledTimes(2)
      expect(
        mail.send.mock.calls[1][0].params.gateUrl ?? JSON.stringify(mail.send.mock.calls[1][0]),
      ).toContain(again.code)

      // Rotar cambia el link: sale otro mail enseguida, sin esperar la ventana.
      const rotated = await resend({ rotate: true })
      expect(rotated.code).not.toBe(again.code)
      expect(mail.send).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
      await target.close()
    }
  })

  it('da de alta solo con email, envía bienvenida con credenciales temporales y deja iniciar sesión directo', async () => {
    const mail = mailDouble()
    const { target, cookie } = await setup({ mail })
    try {
      const response = await fetch(`${target.url}/api/auth/security-users`, {
        method: 'POST',
        headers: headers(cookie),
        body: JSON.stringify({
          eventId: 'evt-1',
          email: 'nuevo.guardia@pluarg.test',
          sendEmail: true,
        }),
      })
      const created = await response.json()

      expect(response.status).toBe(201)
      expect(created.emailed).toBe(true)
      expect(created.user.name).toBe('Nuevo Guardia')
      expect(created.tempPassword).toBeTruthy()
      expect(mail.send).toHaveBeenCalledTimes(1)

      const sentCall = mail.send.mock.calls[0][0]
      expect(sentCall.subject).toBe('Bienvenido al sector de seguridad en Pitbull Classic')
      expect(sentCall.params).toMatchObject({
        email: 'nuevo.guardia@pluarg.test',
        tempPassword: created.tempPassword,
        hasPassword: true,
        accessCode: created.accessCode,
        eventTitle: 'Pitbull Classic',
      })
      expect(sentCall.htmlContent).toContain('Bienvenido al sector de seguridad en')
      expect(sentCall.htmlContent).toContain(created.tempPassword)

      // Ingresa sesión con esas credenciales temporales directo en el evento (sin bloqueo de cambio obligatorio).
      const gateLogin = await fetch(`${target.url}/api/auth/login`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          email: 'nuevo.guardia@pluarg.test',
          password: created.tempPassword,
          eventSlug: SLUG,
        }),
      })
      const session = await gateLogin.json()
      expect(gateLogin.status).toBe(200)
      expect(session.user).toMatchObject({
        email: 'nuevo.guardia@pluarg.test',
        role: 'seguridad_plu_arg',
        eventSlug: SLUG,
        mustChangePassword: false,
      })
    } finally {
      await target.close()
    }
  })
})

describe('lote grande con envío por mail', () => {
  it('manda los mails con tope de paralelismo y todos pueden entrar con su link', async () => {
    const mail = mailDouble()
    let inFlight = 0
    let peak = 0
    mail.send.mockImplementation(async () => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight -= 1
      return { messageId: 'm-1' }
    })
    const { target, bulk, enterWithCode } = await setup({ mail })
    try {
      const users = Array.from({ length: 20 }, (_, index) => ({
        email: `guardia${index + 1}@pluarg.test`,
      }))
      const response = await bulk({ users, sendEmail: true })
      const body = await response.json()

      expect(response.status).toBe(201)
      expect(body.skipped).toEqual([])
      expect(body.created).toHaveLength(20)
      expect(body.created.every((item) => item.emailed)).toBe(true)
      expect(mail.send).toHaveBeenCalledTimes(20)
      // EMAIL_BROADCAST_CONCURRENCY por defecto: nunca 20 envíos juntos.
      expect(peak).toBeGreaterThan(1)
      expect(peak).toBeLessThanOrEqual(8)

      const entries = await Promise.all(body.created.map((item) => enterWithCode(codeOf(item))))
      expect(entries.map((entry) => entry.status)).toEqual(Array(20).fill(200))
    } finally {
      await target.close()
    }
  })
})

describe('actividad de ingreso del equipo de Seguridad', () => {
  async function readActivity(target, cookie, eventId = 'evt-1') {
    return fetch(`${target.url}/api/auth/security-users/access-activity?eventId=${eventId}`, {
      headers: headers(cookie),
    })
  }

  it('cuenta las sesiones que abre cada enlace y deja en cero a quien nunca entró', async () => {
    const { target, cookie, bulk, enterWithCode } = await setup()
    try {
      const created = (
        await (
          await bulk({
            users: [
              { name: 'Puerta Uno', email: 'puerta1@pluarg.test' },
              { name: 'Puerta Dos', email: 'puerta2@pluarg.test' },
            ],
          })
        ).json()
      ).created
      const [uno, dos] = created

      // El mismo enlace abierto tres veces: tres sesiones, que es lo que delata una filtración.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        expect((await enterWithCode(codeOf(uno))).status).toBe(200)
      }

      const response = await readActivity(target, cookie)
      expect(response.headers.get('cache-control')).toBe('no-store')
      const { activity } = await response.json()
      const byId = Object.fromEntries(activity.map((item) => [item.userId, item]))

      expect(byId[uno.user.id].activeSessions).toBe(3)
      expect(byId[uno.user.id].firstLoginAt).toBeTruthy()
      expect(byId[uno.user.id].lastLoginAt).toBeTruthy()
      expect(byId[uno.user.id].sessions).toHaveLength(3)

      expect(byId[dos.user.id].activeSessions).toBe(0)
      expect(byId[dos.user.id].firstLoginAt).toBeNull()
      // Nada que identifique la red ni la sesión sale del servidor.
      expect(JSON.stringify(activity)).not.toMatch(/ipHash|tokenHash/)
    } finally {
      await target.close()
    }
  })

  it('dice si llegó el mail de acceso de cada cuenta y a qué despliegue lleva su enlace', async () => {
    const mail = mailDouble()
    const asked = []
    mail.notificationRepository.listEntityEmails = async (input) => {
      asked.push(input)
      return mail.entityRows(input.entityIds)
    }
    const { target, cookie, bulk } = await setup({ mail })
    try {
      const [uno, dos] = (
        await (
          await bulk({
            users: [
              { name: 'Puerta Uno', email: 'puerta1@pluarg.test' },
              { name: 'Puerta Dos', email: 'puerta2@pluarg.test' },
            ],
          })
        ).json()
      ).created
      mail.setEntityRows([
        // Del más nuevo al más viejo: el reenvío de Uno manda sobre el primero.
        {
          entity_id: uno.user.id,
          status: 'delivered',
          created_at: '2026-12-10T16:22:00.000Z',
          delivered_at: '2026-12-10T16:22:09.000Z',
          link: 'https://plu-git-dev-equipo.vercel.app/evento/pitbull-classic-2026/seguridad',
        },
        {
          entity_id: uno.user.id,
          status: 'bounced',
          created_at: '2026-12-10T16:00:00.000Z',
          link: 'https://www.powerliftingunited.ar/evento/pitbull-classic-2026/seguridad',
        },
      ])

      const body = await (await readActivity(target, cookie)).json()
      const byId = Object.fromEntries(body.activity.map((item) => [item.userId, item]))

      expect(asked[0]).toMatchObject({ type: 'security_access', entityType: 'security_user' })
      expect(asked[0].entityIds.sort()).toEqual([uno.user.id, dos.user.id].sort())
      expect(body.invitesAvailable).toBe(true)
      expect(body.deployment).toEqual({ host: 'localhost:5173', target: 'local' })
      expect(byId[uno.user.id].invite).toMatchObject({
        status: 'delivered',
        at: '2026-12-10T16:22:09.000Z',
        linkHost: 'plu-git-dev-equipo.vercel.app',
        linkTarget: 'preview',
        count: 2,
      })
      // Sin mail registrado: null, que la pantalla lee como "no se le mandó".
      expect(byId[dos.user.id].invite).toBeNull()
    } finally {
      await target.close()
    }
  })

  it('si el registro de mails no responde, el ingreso se informa igual', async () => {
    const mail = mailDouble()
    mail.notificationRepository.listEntityEmails = async () => {
      throw new Error('supabase caído')
    }
    const { target, cookie, bulk } = await setup({ mail })
    try {
      await bulk({ users: [{ name: 'Puerta Uno', email: 'puerta1@pluarg.test' }] })
      const response = await readActivity(target, cookie)
      const body = await response.json()
      expect(response.status).toBe(200)
      expect(body.invitesAvailable).toBe(false)
      expect(body.activity).toHaveLength(1)
      expect(body.activity[0].invite).toBeUndefined()
    } finally {
      await target.close()
    }
  })

  it('dice con qué método entró cada uno, si tiene acceso emitido y hasta cuándo vale', async () => {
    const { target, cookie, bulk, enterWithCode } = await setup({ audit: true })
    try {
      const [uno, dos] = (
        await (
          await bulk({
            users: [
              { name: 'Puerta Uno', email: 'puerta1@pluarg.test' },
              { name: 'Puerta Dos', email: 'puerta2@pluarg.test' },
            ],
          })
        ).json()
      ).created
      expect((await enterWithCode(codeOf(uno))).status).toBe(200)

      const body = await (await readActivity(target, cookie)).json()
      const byId = Object.fromEntries(body.activity.map((item) => [item.userId, item]))

      expect(body.loginsAvailable).toBe(true)
      expect(byId[uno.user.id]).toMatchObject({
        status: 'active',
        accessIssued: true,
        accessExpiresAt: uno.expiresAt,
        lastLogin: { method: 'security_gate', deployment: 'development' },
      })
      // Nunca entró: el registro responde, pero no hay ingreso suyo.
      expect(byId[dos.user.id].lastLogin).toEqual({ method: null, deployment: null, at: null })
      // El código de puerta no sale del servidor.
      expect(JSON.stringify(body)).not.toContain(codeOf(uno))
    } finally {
      await target.close()
    }
  })

  it('suma a los responsables de Seguridad del evento con su último ingreso', async () => {
    const coordinator = {
      id: 'usr-coord',
      email: 'coordinacion@pluarg.test',
      passwordHash: await hashPassword('clave-coord-123'),
      role: 'plu_arg',
      status: 'active',
      lastLoginAt: new Date('2026-12-12T10:00:00.000Z'),
      accessRole: { key: 'coordinador_seguridad', active: true },
      profile: { firstName: 'Coordinación', lastName: 'Prueba' },
    }
    const outsider = {
      id: 'usr-otro',
      email: 'otro@pluarg.test',
      role: 'plu_arg',
      status: 'active',
      accessRole: { key: 'organizador_evento', active: true },
      profile: { firstName: 'Otro', lastName: 'Rol' },
    }
    const { target, cookie, supabaseAdmin } = await setup({
      users: [coordinator, outsider],
      audit: true,
      grants: [
        { userId: 'usr-coord', eventId: 'evt-1', eventSlug: SLUG, securityTitle: 'Jefa de puerta' },
        { userId: 'usr-otro', eventId: 'evt-1', eventSlug: SLUG },
        { userId: 'usr-coord', eventId: 'evt-2', eventSlug: 'otro-evento' },
      ],
    })
    try {
      supabaseAdmin.logs.unshift({
        organization_id: '00000000-0000-4000-8000-000000000001',
        entity_type: 'staff_user',
        entity_id: 'usr-coord',
        action: 'auth.login_succeeded',
        metadata: { method: 'athlete_password', deployment: 'production' },
        created_at: '2026-12-12T10:00:00.000Z',
      })
      const body = await (await readActivity(target, cookie)).json()
      expect(body.coordinators).toEqual([
        {
          userId: 'usr-coord',
          name: 'Coordinación Prueba',
          email: 'coordinacion@pluarg.test',
          roleKey: 'coordinador_seguridad',
          status: 'active',
          securityTitle: 'Jefa de puerta',
          lastLoginAt: '2026-12-12T10:00:00.000Z',
          lastLogin: {
            method: 'athlete_password',
            deployment: 'production',
            at: '2026-12-12T10:00:00.000Z',
          },
          gateUrl: `http://localhost:5173/evento/${SLUG}/seguridad`,
        },
      ])
    } finally {
      await target.close()
    }
  })

  it('exige eventId y sesión de quien administra', async () => {
    const { target, cookie } = await setup()
    try {
      expect((await readActivity(target, cookie, '')).status).toBe(400)
      const anonymous = await fetch(
        `${target.url}/api/auth/security-users/access-activity?eventId=evt-1`,
        { headers: headers() },
      )
      expect(anonymous.status).toBe(401)
    } finally {
      await target.close()
    }
  })
})
