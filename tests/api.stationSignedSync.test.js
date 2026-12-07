import { generateKeyPairSync } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { createTicketSigningKeys } from '../server/modules/ticketCredentials/ticketSigningKeys.js'
import { issueTicketCredential } from '../server/modules/ticketCredentials/ticketCredentialService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

// Ingreso offline del puesto con QR firmado (PT1): la lista v2 no trae el
// token, así que la cola manda el PT1 y el servidor lo verifica antes de
// acreditar. Mismas reglas que el resto de la sincronización.

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const TICKET_ID = 'c3333333-3333-4333-8333-333333333333'
const QR_TOKEN = 'b2222222-2222-4222-8222-222222222222'

const headers = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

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
  created_at: '2026-01-10T12:00:00Z',
  valid_until: new Date(Date.now() + 5 * 86_400_000).toISOString(),
}

const openEvent = { id: EVENT_ID, slug: 'torneo-a', ends_at: '2000-01-01T12:00:00Z', event_days: [{ date: '2099-12-06' }] }

function stationSession() {
  return {
    user: {
      id: 'puerta-1',
      email: 'puerta-1@plu.test',
      role: 'seguridad_plu_arg',
      permissions: ['admin.checkin.execute', 'admin.events.read'],
      eventId: EVENT_ID,
      eventSlug: 'torneo-a',
      securityZone: { name: 'Puerta Norte', scope: 'gate_tickets' },
    },
  }
}

function supabaseDouble() {
  const checkIns = {
    select: () => checkIns,
    eq: () => checkIns,
    like: () => checkIns,
    not: () => checkIns,
    order: () => checkIns,
    limit: async () => ({ data: [], error: null }),
  }
  return {
    from: (table) => {
      if (table === 'check_ins') return checkIns
      if (table === 'events') {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: openEvent }) }) }) }
      }
      return {
        upsert: () => ({ select: async () => ({ data: [], error: null }) }),
        insert: async () => ({ data: null, error: null }),
      }
    },
  }
}

function appWith(keys, row = ROW) {
  const repository = {
    findTicketForSignedCredential: vi.fn(async (id) => (id === row.id ? row : null)),
    locateTicketForCheckIn: vi.fn(async () => ({ id: TICKET_ID, event_id: EVENT_ID })),
    checkIn: vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } })),
    checkInForce: vi.fn(),
  }
  const app = createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: supabaseDouble(),
    ticketRepository: repository,
    ticketSigningKeys: keys,
    env: { ...process.env, NODE_ENV: 'test' },
  })
  return { server: listen(app), repository }
}

function sync(server, body) {
  return fetch(`${server.url}/api/tickets/checkin/station/sync`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ eventSlug: 'torneo-a', kind: 'ticket', ...body }),
  })
}

afterEach(() => vi.clearAllMocks())

describe('POST /checkin/station/sync con PT1', () => {
  it('verifica la firma y acredita la entrada que firmó', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const keys = signingKeys()
    const { server, repository } = appWith(keys)
    try {
      const response = await sync(server, { qrToken: null, signedCredential: issueTicketCredential(keys, ROW) })
      expect(response.status).toBe(200)
      expect(repository.checkIn).toHaveBeenCalledWith(QR_TOKEN, expect.anything(), expect.anything(), 'gate_tickets')
    } finally {
      await server.close()
    }
  })

  it('firma alterada o PT1 de otro evento: 400 y no acredita', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const keys = signingKeys()
    const code = issueTicketCredential(keys, ROW)
    const tampered = code.slice(0, -2) + (code.at(-2) === 'A' ? 'B' : 'A') + code.at(-1)
    const foreign = issueTicketCredential(keys, { ...ROW, event_id: 'a9999999-9999-4999-8999-999999999999' })
    const { server, repository } = appWith(keys)
    try {
      const bad = await sync(server, { signedCredential: tampered })
      expect(bad.status).toBe(400)
      expect((await bad.json()).code).toBe('TICKET_CREDENTIAL_INVALID')
      const other = await sync(server, { signedCredential: foreign })
      expect(other.status).toBe(400)
      expect(repository.checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('credencial reemplazada después de encolarla: 409, no acredita', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const keys = signingKeys()
    const code = issueTicketCredential(keys, ROW)
    const { server, repository } = appWith(keys, { ...ROW, credential_generation: 1 })
    try {
      const response = await sync(server, { signedCredential: code })
      expect(response.status).toBe(409)
      expect(repository.checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('sin token ni PT1, o con texto que no es PT1: 400', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const { server, repository } = appWith(signingKeys())
    try {
      expect((await sync(server, { qrToken: null })).status).toBe(400)
      expect((await sync(server, { signedCredential: QR_TOKEN })).status).toBe(400)
      expect(repository.checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })
})
