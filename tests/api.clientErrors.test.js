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

async function mountRoute({ now } = {}) {
  const log = fakeLogger()
  const app = express()
  app.use(express.json())
  app.use('/api/client-errors', createClientErrorRoutes({ log, now }))
  const base = await listen(app)
  const post = (body) =>
    fetch(`${base}/api/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1' },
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
