import { afterEach, describe, expect, it } from 'vitest'
import express from 'express'
import { createApp } from '../server/app.js'
import { createClientErrorRoutes, scrub } from '../server/routes/clientErrors.js'

const servers = []

async function listen(app) {
  const server = app.listen(0)
  servers.push(server)
  const { port } = server.address()
  return `http://127.0.0.1:${port}`
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((r) => server.close(r))))
})

function fakeLogger() {
  const lines = []
  const push = (level) => (event, context) => lines.push({ level, event, context })
  return { lines, debug: push('debug'), info: push('info'), warn: push('warn'), error: push('error') }
}

async function mountRoute({ now, getClient } = {}) {
  const log = fakeLogger()
  const app = express()
  app.use(express.json())
  app.use('/api/client-errors', createClientErrorRoutes({ log, now, getClient }))
  const base = await listen(app)
  const post = (body, headers = {}) =>
    fetch(`${base}/api/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1', ...headers },
      body: JSON.stringify(body),
    })
  return { log, post }
}

describe('scrub', () => {
  it('borra emails, DNI, UUID, tokens, códigos de puerta y querystrings', () => {
    const text = scrub(
      'fallo para juan.perez@gmail.com DNI 40.111.222 y 40111222 credencial 0f8c2b8e-1b2a-4c3d-9e8f-0123456789ab código AB2-K4M https://www.powerliftingunited.ar/?credencial=abc#c=XYZ eyJhbGciOiJIUzI1NiJ9abcdefghijkl Bearer abc.def',
      500,
    )
    expect(text).not.toMatch(/juan|40\.111|40111222|0f8c2b8e|AB2-K4M|credencial=|eyJhbGci|abc\.def/)
    expect(text).toContain('https://www.powerliftingunited.ar/')
  })
})

describe('POST /api/client-errors', () => {
  it('loguea client.error limpio, sin datos personales, y responde 204', async () => {
    const { log, post } = await mountRoute()
    const response = await post({
      kind: 'action',
      name: 'TypeError',
      message: 'No se pudo guardar la credencial de ana@example.com',
      frames: ['at x (https://www.powerliftingunited.ar/assets/QrCredentialSection-Bx12.js:10:20)', 'at <anonymous>'],
      route: '/cuenta/credencial?token=secreto',
      action: 'credential-download',
      online: true,
    })
    expect(response.status).toBe(204)
    expect(log.lines).toHaveLength(1)
    const [{ level, event, context }] = log.lines
    expect(level).toBe('error')
    expect(event).toBe('client.error')
    expect(context.message).not.toContain('ana@example.com')
    expect(context.frames).toEqual(['/assets/QrCredentialSection-Bx12.js:10:20'])
    expect(context.route).not.toContain('secreto')
    expect(context.os).toBe('iOS')
    expect(context).not.toHaveProperty('ip')
  })

  it('el mismo error repetido es una sola línea y después cuenta', async () => {
    let clock = 0
    const { log, post } = await mountRoute({ now: () => clock })
    const body = { kind: 'chunk', name: 'TypeError', message: 'Failed to fetch dynamically imported module' }
    for (let i = 0; i < 3; i += 1) expect((await post(body)).status).toBe(204)
    expect(log.lines.filter((line) => line.event === 'client.error')).toHaveLength(1)

    clock = 11 * 60 * 1000
    await post({ kind: 'render', name: 'Error', message: 'otro' })
    expect(log.lines).toContainEqual(
      expect.objectContaining({ event: 'client.error.repeat', context: expect.objectContaining({ suppressed: 2 }) }),
    )
  })

  it('rechaza campos fuera de la lista y tipos desconocidos', async () => {
    const { log, post } = await mountRoute()
    expect((await post({ kind: 'render', email: 'a@b.com' })).status).toBe(400)
    expect((await post({ kind: 'otro' })).status).toBe(400)
    expect(log.lines).toHaveLength(0)
  })

  it('montada en la app: pide el header de navegador y responde 204', async () => {
    const base = await listen(createApp())
    const withoutHeader = await fetch(`${base}/api/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'render' }),
    })
    expect(withoutHeader.status).toBe(403)
    const ok = await fetch(`${base}/api/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-PLU-Request': 'browser' },
      body: JSON.stringify({ kind: 'render', name: 'Error', message: 'test' }),
    })
    expect(ok.status).toBe(204)
  })
})

// 12/12, Pitbull: el error del teléfono de Seguridad sólo quedaba en los logs
// de Vercel, que el monitoreo no ve. Ahora la primera vez de cada error queda
// también en la base (domain_audit_logs, action client.error).
function fakeAuditClient({ fail = false } = {}) {
  const rows = []
  return {
    rows,
    from: (table) => ({
      insert: async (row) => {
        if (fail) throw new Error('base caída')
        rows.push({ table, row })
        return { error: null }
      },
    }),
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('POST /api/client-errors: registro en la base', () => {
  it('la primera vez de cada error queda en domain_audit_logs, ya limpia', async () => {
    const client = fakeAuditClient()
    const { post } = await mountRoute({ getClient: () => client })
    const body = { kind: 'chunk', name: 'TypeError', message: 'Failed to fetch dynamically imported module de ana@example.com', route: '/seguridad/pitbull?token=x' }
    expect((await post(body)).status).toBe(204)
    expect((await post(body)).status).toBe(204)
    await settle()
    expect(client.rows).toHaveLength(1)
    const [{ table, row }] = client.rows
    expect(table).toBe('domain_audit_logs')
    expect(row.action).toBe('client.error')
    expect(row.entity_type).toBe('client_error')
    expect(row.actor_type).toBe('browser')
    expect(row.metadata.kind).toBe('chunk')
    expect(JSON.stringify(row)).not.toMatch(/ana@example|token=x/)
  })

  it('si la base falla igual responde 204', async () => {
    const { post } = await mountRoute({ getClient: () => fakeAuditClient({ fail: true }) })
    expect((await post({ kind: 'render', message: 'boom' })).status).toBe(204)
    await settle()
  })

  it('no escribe más de 30 errores distintos por minuto', async () => {
    const client = fakeAuditClient()
    const { post } = await mountRoute({ getClient: () => client, now: () => 1_000_000 })
    for (let index = 0; index < 40; index += 1) {
      // IP distinta por reporte: el limiter por IP (60 cada 10 min) se comparte
      // entre todos los tests del archivo y acá se mide el tope de la base.
      await post(
        { kind: 'render', message: `error distinto ${String.fromCharCode(97 + (index % 26))}${index > 25 ? 'x' : ''}` },
        { 'x-vercel-forwarded-for': `10.9.0.${index + 1}` },
      )
    }
    await settle()
    expect(client.rows).toHaveLength(30)
  })
})

// Auditoría 13/12: el endpoint no pide sesión y escribe en domain_audit_logs.
// Se acota el abuso sin perder los reportes de los teléfonos.
describe('POST /api/client-errors: abuso sin sesión', () => {
  /** consume_rate_limit en memoria + insert, compartidos entre "lambdas". */
  function sharedAuditDb() {
    const rows = []
    const buckets = new Map()
    return {
      rows,
      rpc: async (fn, args) => {
        const hits = (buckets.get(args.p_key) ?? 0) + args.p_cost
        buckets.set(args.p_key, hits)
        return { data: { allowed: hits <= args.p_limit, hits, retryAfterSeconds: 60 }, error: null }
      },
      from: (table) => ({
        insert: async (row) => {
          rows.push({ table, row })
          return { error: null }
        },
      }),
    }
  }

  it('una misma IP escribe a lo sumo 10 en la base cada 10 minutos, pero se loguea todo', async () => {
    const client = fakeAuditClient()
    const { log, post } = await mountRoute({ getClient: () => client, now: () => 5_000_000 })
    for (let index = 0; index < 15; index += 1) {
      const response = await post(
        { kind: 'render', message: `ráfaga ${String.fromCharCode(97 + index)}` },
        { 'x-vercel-forwarded-for': '10.20.0.1' },
      )
      expect(response.status).toBe(204)
    }
    await settle()
    expect(client.rows).toHaveLength(10)
    expect(log.lines.filter((line) => line.event === 'client.error')).toHaveLength(15)
    // Otro teléfono no paga la ráfaga del primero.
    await post({ kind: 'render', message: 'otro teléfono' }, { 'x-vercel-forwarded-for': '10.20.0.2' })
    await settle()
    expect(client.rows).toHaveLength(11)
  })

  it('el tope de 30 por minuto se cuenta entre instancias', async () => {
    const client = sharedAuditDb()
    const a = await mountRoute({ getClient: () => client, now: () => 7_000_000 })
    const b = await mountRoute({ getClient: () => client, now: () => 7_000_000 })
    let ip = 0
    for (const { post } of [a, b]) {
      for (let index = 0; index < 25; index += 1) {
        ip += 1
        await post(
          { kind: 'render', message: `distinto ${ip.toString(36)}x${ip.toString(36)}` },
          { 'x-vercel-forwarded-for': `10.30.${Math.floor(ip / 200)}.${ip % 200}` },
        )
        await settle()
      }
    }
    // Sin balde compartido eran 50 (25 por instancia).
    expect(client.rows.length).toBeLessThanOrEqual(30)
    expect(client.rows.length).toBeGreaterThanOrEqual(25)
  })

  it('un cuerpo de más de 16 KB no se procesa: 413', async () => {
    const client = fakeAuditClient()
    const { log, post } = await mountRoute({ getClient: () => client })
    const response = await post({ kind: 'render', message: 'x'.repeat(20_000) })
    expect(response.status).toBe(413)
    await settle()
    expect(log.lines).toHaveLength(0)
    expect(client.rows).toHaveLength(0)
  })

  it('route y release fuera de forma: 400; una ruta real con comilla pasa', async () => {
    const { log, post } = await mountRoute()
    for (const route of ['https://evil.example/x', '//evil.example', '/a b', '/<script>', 'cuenta']) {
      expect((await post({ kind: 'render', route }, { 'x-vercel-forwarded-for': '10.40.0.1' })).status).toBe(400)
    }
    expect((await post({ kind: 'render', release: '<img src=x>' }, { 'x-vercel-forwarded-for': '10.40.0.1' })).status).toBe(400)
    expect(log.lines).toHaveLength(0)
    const ok = await post(
      { kind: 'render', message: 'ok', route: "/eventos/o'higgins", release: 'index-Bx12_a.js' },
      { 'x-vercel-forwarded-for': '10.40.0.1' },
    )
    expect(ok.status).toBe(204)
  })
})
