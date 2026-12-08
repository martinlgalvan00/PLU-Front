import { generateKeyPairSync } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { createTicketSigningKeys } from '../server/modules/ticketCredentials/ticketSigningKeys.js'
import { issueTicketCredential } from '../server/modules/ticketCredentials/ticketCredentialService.js'
import { acceptSignedManifest, registryFromKeySet } from '../src/services/signedTicketOffline.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const TICKET_ID = 'c3333333-3333-4333-8333-333333333333'
const QR_TOKEN = 'b2222222-2222-4222-8222-222222222222'

function signingKeys() {
  const privatePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' })
  return createTicketSigningKeys({
    NODE_ENV: 'test',
    PLU_TICKET_SIGNING_KEYS: JSON.stringify({
      environment: 'test',
      activeKid: 't1',
      issue: true,
      keys: { t1: { privatePem } },
    }),
  })
}

const ROW = {
  id: TICKET_ID,
  event_id: EVENT_ID,
  qr_token: QR_TOKEN,
  credential_generation: 0,
  created_at: '2026-11-20T12:00:00Z',
  valid_until: new Date(Date.now() + 5 * 86400000).toISOString(),
}

function session() {
  return { user: { id: 'puerta-1', email: 'puerta-1@plu.test', permissions: ['admin.checkin.execute'] } }
}

function appWith(keys, repo = {}) {
  const repository = {
    findTicketForSignedCredential: vi.fn(async (id) => (id === TICKET_ID ? ROW : null)),
    verify: vi.fn(async (token) => ({
      ticket: { id: TICKET_ID, qr_token: token, event_id: EVENT_ID, status: 'pagada' },
      event: { id: EVENT_ID, slug: 'pitbull' },
      checkIn: null,
    })),
    checkIn: vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } })),
    findQrTokenByGateCode: vi.fn(async () => null),
    ...repo,
  }
  const app = createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    ticketRepository: repository,
    ticketSigningKeys: keys,
    env: { ...process.env, NODE_ENV: 'test' },
  })
  return { app, repository }
}

function post(server, path, body) {
  return fetch(`${server.url}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:5173',
      'X-PLU-Request': 'browser',
    },
    body: body ? JSON.stringify(body) : undefined,
  })
}

afterEach(() => vi.restoreAllMocks())

describe('QR firmado (PT1) en la puerta', () => {
  it('el check-in con el QR firmado termina en el mismo qr_token que el QR viejo', async () => {
    readSessionFromRequest.mockResolvedValue(session())
    const keys = signingKeys()
    const code = issueTicketCredential(keys, ROW)
    const { app, repository } = appWith(keys)
    const server = listen(app)
    try {
      const response = await post(server, `/api/tickets/checkin/${encodeURIComponent(code)}`)
      expect(response.status).toBe(200)
      expect(repository.findTicketForSignedCredential).toHaveBeenCalledWith(TICKET_ID)
      expect(repository.checkIn).toHaveBeenCalledTimes(1)
      expect(repository.checkIn.mock.calls[0][0]).toBe(QR_TOKEN)

      // El QR viejo de la misma entrada va a la misma RPC con el mismo token:
      // el índice único de ingresos es uno solo para los dos.
      const legacy = await post(server, `/api/tickets/checkin/${QR_TOKEN}`)
      expect(legacy.status).toBe(200)
      expect(repository.checkIn.mock.calls[1][0]).toBe(QR_TOKEN)
    } finally {
      await server.close()
    }
  })

  it('una firma alterada se rechaza antes de tocar la base y nunca cae a legacy', async () => {
    readSessionFromRequest.mockResolvedValue(session())
    const keys = signingKeys()
    const code = issueTicketCredential(keys, ROW)
    const forged = `${code.slice(0, 30)}${code[30] === 'A' ? 'B' : 'A'}${code.slice(31)}`
    const { app, repository } = appWith(keys)
    const server = listen(app)
    try {
      const response = await post(server, `/api/tickets/checkin/${encodeURIComponent(forged)}`)
      expect(response.status).toBe(400)
      expect((await response.json()).code).toBe('TICKET_CREDENTIAL_INVALID')
      expect(repository.findTicketForSignedCredential).not.toHaveBeenCalled()
      expect(repository.verify).not.toHaveBeenCalled()
      expect(repository.checkIn).not.toHaveBeenCalled()

      const preview = await post(server, '/api/tickets/checkin/preview', { code: forged })
      expect(preview.status).toBe(400)
      expect(repository.verify).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('regresión: "PT2:…" se trata como credencial firmada, nunca como código de puerta', async () => {
    readSessionFromRequest.mockResolvedValue(session())
    const { app, repository } = appWith(signingKeys())
    const server = listen(app)
    try {
      for (const path of ['/api/tickets/checkin/PT2%3AABC']) {
        const response = await post(server, path)
        expect(response.status).toBe(400)
        expect((await response.json()).code).toBe('TICKET_CREDENTIAL_INVALID')
      }
      const preview = await post(server, '/api/tickets/checkin/preview', { code: 'PT2:ABC' })
      expect(preview.status).toBe(400)
      expect(repository.findQrTokenByGateCode).not.toHaveBeenCalled()
      expect(repository.verify).not.toHaveBeenCalled()
      expect(repository.checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('preview: el QR firmado muestra la misma entrada', async () => {
    readSessionFromRequest.mockResolvedValue(session())
    const keys = signingKeys()
    const { app, repository } = appWith(keys)
    const server = listen(app)
    try {
      const response = await post(server, '/api/tickets/checkin/preview', {
        code: issueTicketCredential(keys, ROW).toLowerCase(),
      })
      expect(response.status).toBe(200)
      expect(repository.verify).toHaveBeenCalledWith(QR_TOKEN)
    } finally {
      await server.close()
    }
  })

  it('una credencial reemplazada (reemitida) ya no entra', async () => {
    readSessionFromRequest.mockResolvedValue(session())
    const keys = signingKeys()
    const old = issueTicketCredential(keys, ROW)
    const { app, repository } = appWith(keys, {
      findTicketForSignedCredential: vi.fn(async () => ({ ...ROW, credential_generation: 1 })),
    })
    const server = listen(app)
    try {
      const response = await post(server, `/api/tickets/checkin/${encodeURIComponent(old)}`)
      expect(response.status).toBe(409)
      expect((await response.json()).code).toBe('TICKET_CREDENTIAL_SUPERSEDED')
      expect(repository.checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('sin claves configuradas: 503 explícito, no un ingreso sin verificar', async () => {
    readSessionFromRequest.mockResolvedValue(session())
    const keys = signingKeys()
    const code = issueTicketCredential(keys, ROW)
    const { app, repository } = appWith(createTicketSigningKeys({ VERCEL_ENV: 'production' }))
    const server = listen(app)
    try {
      const response = await post(server, `/api/tickets/checkin/${encodeURIComponent(code)}`)
      expect(response.status).toBe(503)
      expect(repository.checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })
})

describe('manifiesto y claves para el puesto', () => {
  it('la lista offline viaja firmada y el puesto la verifica con las claves de /keys', async () => {
    readSessionFromRequest.mockResolvedValue(session())
    const keys = signingKeys()
    const { app } = appWith(keys, {
      allowlist: vi.fn(async () => ({
        tickets: [{ ticketId: TICKET_ID, qrToken: QR_TOKEN, status: 'pagada', credentialGeneration: 0 }],
        registrations: [],
      })),
      allowlistRevision: vi.fn(async () => 'rev-1'),
    })
    const server = listen(app)
    const headers = { Origin: 'http://localhost:5173', 'X-PLU-Request': 'browser' }
    try {
      const keySet = await (await fetch(`${server.url}/api/ticket-credentials/keys`, { headers })).json()
      expect(keySet.keys).toHaveLength(1)
      expect(JSON.stringify(keySet)).not.toMatch(/"d"|PRIVATE/)

      const list = await fetch(`${server.url}/api/tickets/allowlist/pitbull`, { headers })
      expect(list.status).toBe(200)
      const body = await list.json()
      expect(body.manifestSignature).toMatchObject({ alg: 'Ed25519', kid: 't1' })

      const registry = registryFromKeySet(keySet)
      const accepted = await acceptSignedManifest(body, { registry, eventSlug: 'pitbull' })
      expect(accepted.ok).toBe(true)

      body.tickets[0].status = 'pagada-falsa'
      expect((await acceptSignedManifest(body, { registry, eventSlug: 'pitbull' })).reason).toBe('body_mismatch')
    } finally {
      await server.close()
    }
  })

  it('sin claves la lista sale igual que siempre, sin firma', async () => {
    readSessionFromRequest.mockResolvedValue(session())
    const { app } = appWith(createTicketSigningKeys({ VERCEL_ENV: 'production' }), {
      allowlist: vi.fn(async () => ({ tickets: [], registrations: [] })),
    })
    const server = listen(app)
    try {
      const list = await fetch(`${server.url}/api/tickets/allowlist/pitbull`, {
        headers: { Origin: 'http://localhost:5173', 'X-PLU-Request': 'browser' },
      })
      expect(list.status).toBe(200)
      expect((await list.json()).manifestSignature).toBeUndefined()
    } finally {
      await server.close()
    }
  })
})
