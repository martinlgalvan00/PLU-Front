import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * «Entrar con un código por mail» (13/12): en dos días de torneo hubo ~150
 * logins fallidos de gente que no recordaba la clave. El atleta pide un código
 * de 6 dígitos y lo canjea por la misma sesión que /login.
 *
 * La lógica de vencimiento, uso único e intentos vive en la base
 * (consume_athlete_login_code, ver tests/integration/athleteLoginCode.*); acá
 * se prueba que la ruta no la saltee, que no delate qué mails tienen cuenta y
 * que deje la auditoría como los otros logins. Datos inventados.
 */

const mail = vi.hoisted(() => ({ send: vi.fn() }))

vi.mock('../server/modules/notifications/emailDispatcher.js', () => ({
  createEmailDispatcher: () => ({ send: mail.send }),
}))

const { createApp } = await import('../server/app.js')
const { hashLoginCode } = await import('../server/services/athleteLoginCode.js')

const ATHLETE_ID = '11111111-1111-4111-8111-111111111111'
const EMAIL = 'lucia.prueba@plu.test'
const REJECTED = 'El código no es válido o ya venció. Revisalo o pedí uno nuevo.'
const SENT = 'Si existe una cuenta con ese correo, te enviamos un código para entrar. Vence en 10 minutos.'

const headers = {
  Origin: 'http://localhost:5173',
  'Content-Type': 'application/json',
  'X-PLU-Request': 'browser',
}

function listen(app) {
  const server = app.listen(0)
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function athleteRow(overrides = {}) {
  return {
    id: ATHLETE_ID,
    full_name: 'Lucía Prueba',
    email: EMAIL,
    status: 'registrado',
    email_verified_at: '2026-11-01T12:00:00Z',
    password_hash: null,
    ...overrides,
  }
}

async function withApp(run, { row = athleteRow(), consume = { ok: true }, locked = [] } = {}) {
  mail.send.mockResolvedValue({ status: 'sent' })
  const athleteRepository = {
    findLogin: vi.fn(async (email) => (row && email === row.email ? row : null)),
    issueLoginCode: vi.fn(async () => true),
    consumeLoginCode: vi.fn(async () => consume),
  }
  const inserts = []
  const rpc = vi.fn(async (name, args) => {
    if (name === 'inspect_identity_lock') {
      return {
        data: locked.includes(args.p_scope)
          ? { locked: true, retryAfterSeconds: 600 }
          : { locked: false, retryAfterSeconds: 0 },
        error: null,
      }
    }
    return { data: { locked: false }, error: null }
  })
  const supabaseAdmin = {
    rpc,
    from: vi.fn((table) => ({
      insert: vi.fn(async (values) => {
        inserts.push({ table, values })
        return { data: null, error: null }
      }),
    })),
  }
  const prisma = { user: { findFirst: vi.fn(async () => null) } }
  const target = listen(createApp({ athleteRepository, supabaseAdmin, prisma }))
  const post = (path, body) =>
    fetch(`${target.url}/api/athletes${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    })
  const rpcScopes = (name) =>
    rpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args.p_scope)
  const audits = (action) =>
    inserts
      .filter(({ table, values }) => table === 'operational_event_logs' && values.action === action)
      .map(({ values }) => values)
  try {
    await run({ post, repo: athleteRepository, rpcScopes, audits, inserts })
  } finally {
    await target.close()
  }
}

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

describe('POST /api/athletes/login-code (pedir el código)', () => {
  it('manda un código de 6 dígitos y en la base guarda sólo su hash', async () => {
    await withApp(async ({ post, repo, rpcScopes }) => {
      const response = await post('/login-code', { email: 'Lucia.Prueba@PLU.test' })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ ok: true, message: SENT })

      expect(mail.send).toHaveBeenCalledTimes(1)
      const [type, input] = mail.send.mock.calls[0]
      expect(type).toBe('login_code')
      expect(input.to).toBe(EMAIL)
      expect(input.params.code).toMatch(/^\d{6}$/)
      expect(input.params.expiresInMinutes).toBe(10)

      const [athleteId, codeHash, expiresAt] = repo.issueLoginCode.mock.calls[0]
      expect(athleteId).toBe(ATHLETE_ID)
      expect(codeHash).toBe(hashLoginCode({ athleteId, code: input.params.code }))
      expect(codeHash).not.toContain(input.params.code)
      const ttl = expiresAt.getTime() - Date.now()
      expect(ttl).toBeGreaterThan(9 * 60 * 1000)
      expect(ttl).toBeLessThanOrEqual(10 * 60 * 1000)

      // Cada pedido cuenta en el tope por mail.
      expect(rpcScopes('register_identity_failure')).toEqual(['login_code_request'])
    })
  })

  it('un mail sin cuenta recibe exactamente la misma respuesta y no se manda nada', async () => {
    await withApp(
      async ({ post, repo, rpcScopes }) => {
        const response = await post('/login-code', { email: 'nadie@plu.test' })
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ ok: true, message: SENT })
        expect(repo.issueLoginCode).not.toHaveBeenCalled()
        expect(mail.send).not.toHaveBeenCalled()
        // El tope cuenta igual: el bloqueo no distingue cuentas reales.
        expect(rpcScopes('register_identity_failure')).toEqual(['login_code_request'])
      },
      { row: null },
    )
  })

  it('una cuenta bloqueada tampoco recibe código, con la misma respuesta', async () => {
    await withApp(
      async ({ post, repo }) => {
        const response = await post('/login-code', { email: EMAIL })
        expect(await response.json()).toEqual({ ok: true, message: SENT })
        expect(repo.issueLoginCode).not.toHaveBeenCalled()
        expect(mail.send).not.toHaveBeenCalled()
      },
      { row: athleteRow({ status: 'bloqueado' }) },
    )
  })

  it('pasado el tope de pedidos del mail responde igual pero no manda otro código', async () => {
    await withApp(
      async ({ post, repo }) => {
        const response = await post('/login-code', { email: EMAIL })
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ ok: true, message: SENT })
        expect(repo.findLogin).not.toHaveBeenCalled()
        expect(mail.send).not.toHaveBeenCalled()
      },
      { locked: ['login_code_request'] },
    )
  })

  it('si la base no guarda el código, no lo manda y la respuesta no cambia', async () => {
    await withApp(async ({ post, repo }) => {
      repo.issueLoginCode.mockRejectedValueOnce(new Error('rpc caída'))
      const response = await post('/login-code', { email: EMAIL })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ ok: true, message: SENT })
      expect(mail.send).not.toHaveBeenCalled()
    })
  })

  it('rechaza un mail mal escrito antes de tocar la base', async () => {
    await withApp(async ({ post, repo }) => {
      const response = await post('/login-code', { email: 'no-es-un-mail' })
      expect(response.status).toBe(400)
      expect(repo.findLogin).not.toHaveBeenCalled()
    })
  })
})

describe('POST /api/athletes/login-code/verify (canjear el código)', () => {
  it('con el código correcto abre la misma sesión que /login y lo audita como email_code', async () => {
    await withApp(async ({ post, repo, rpcScopes, audits }) => {
      const response = await post('/login-code/verify', {
        email: EMAIL,
        code: '204718',
        remember: true,
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('set-cookie')).toContain('plu_athlete_session=')
      expect(response.headers.get('set-cookie')).toContain('HttpOnly')
      expect((await response.json()).user).toMatchObject({
        role: 'athlete_plu',
        athleteId: ATHLETE_ID,
        email: EMAIL,
      })

      expect(repo.consumeLoginCode).toHaveBeenCalledWith(
        ATHLETE_ID,
        hashLoginCode({ athleteId: ATHLETE_ID, code: '204718' }),
        5,
      )
      expect(rpcScopes('clear_identity_failures').sort()).toEqual([
        'athlete_login',
        'login_code',
        'login_code_request',
      ])
      const [succeeded] = audits('auth.login_succeeded')
      expect(succeeded).toMatchObject({
        entity_type: 'athlete',
        entity_id: ATHLETE_ID,
        actor_type: 'athlete',
        severity: 'success',
      })
      expect(succeeded.metadata).toMatchObject({ method: 'email_code', remember: true })
    })
  })

  it.each([
    ['vencido', 'expired'],
    ['ya usado', 'used'],
    ['con los intentos agotados', 'locked'],
    ['incorrecto', 'mismatch'],
    ['nunca pedido', 'missing'],
  ])('un código %s no abre sesión y responde lo mismo que cualquier rechazo', async (_label, reason) => {
    await withApp(
      async ({ post, rpcScopes, audits }) => {
        const response = await post('/login-code/verify', { email: EMAIL, code: '111111' })
        expect(response.status).toBe(400)
        expect(response.headers.get('set-cookie')).toBeNull()
        expect(await response.json()).toMatchObject({
          error: REJECTED,
          code: 'LOGIN_CODE_REJECTED',
        })
        expect(rpcScopes('register_identity_failure')).toEqual(['login_code'])
        const [failed] = audits('auth.login_failed')
        expect(failed.metadata).toMatchObject({ method: 'email_code', reason })
        expect(audits('auth.login_succeeded')).toHaveLength(0)
      },
      { consume: { ok: false, reason } },
    )
  })

  it('un mail sin cuenta recibe el mismo rechazo y no llega a consultar códigos', async () => {
    await withApp(
      async ({ post, repo, audits }) => {
        const response = await post('/login-code/verify', { email: 'nadie@plu.test', code: '204718' })
        expect(response.status).toBe(400)
        expect((await response.json()).error).toBe(REJECTED)
        expect(repo.consumeLoginCode).not.toHaveBeenCalled()
        expect(audits('auth.login_failed')[0].metadata.reason).toBe('no_account')
      },
      { row: null },
    )
  })

  it('una cuenta bloqueada no entra aunque el código sea correcto', async () => {
    await withApp(
      async ({ post, repo }) => {
        const response = await post('/login-code/verify', { email: EMAIL, code: '204718' })
        expect(response.status).toBe(400)
        expect(repo.consumeLoginCode).not.toHaveBeenCalled()
      },
      { row: athleteRow({ status: 'bloqueado' }) },
    )
  })

  it('con el mail bloqueado por fallos de código corta antes de mirar el código', async () => {
    await withApp(
      async ({ post, repo }) => {
        const response = await post('/login-code/verify', { email: EMAIL, code: '204718' })
        expect(response.status).toBe(429)
        expect((await response.json()).code).toBe('identity_locked')
        expect(repo.consumeLoginCode).not.toHaveBeenCalled()
      },
      { locked: ['login_code'] },
    )
  })

  it('el bloqueo por contraseñas fallidas no impide entrar con el código', async () => {
    await withApp(
      async ({ post }) => {
        const response = await post('/login-code/verify', { email: EMAIL, code: '204718' })
        expect(response.status).toBe(200)
      },
      { locked: ['athlete_login'] },
    )
  })

  it('exige 6 dígitos', async () => {
    await withApp(async ({ post, repo }) => {
      for (const code of ['12345', '1234567', 'abcdef']) {
        const response = await post('/login-code/verify', { email: EMAIL, code })
        expect(response.status).toBe(400)
      }
      expect(repo.consumeLoginCode).not.toHaveBeenCalled()
    })
  })
})

describe('tope por IP + mail', () => {
  // Los limiters de auth se saltean en NODE_ENV=test; acá se miden de verdad.
  // Va último: el contador en memoria vive lo que dura el archivo.
  it('a los 20 pedidos del mismo mail desde la misma IP responde 429; otro mail sigue', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('E2E_DISABLE_AUTH_RATE_LIMIT', '')
    await withApp(async ({ post }) => {
      const email = 'tope.prueba@plu.test'
      const statuses = []
      for (let index = 0; index < 20; index += 1) {
        statuses.push((await post('/login-code', { email })).status)
      }
      expect(statuses.every((status) => status === 200)).toBe(true)
      expect((await post('/login-code', { email })).status).toBe(429)
      expect((await post('/login-code/verify', { email, code: '204718' })).status).toBe(429)
      expect((await post('/login-code', { email: 'otra.prueba@plu.test' })).status).toBe(200)
    })
  })
})
