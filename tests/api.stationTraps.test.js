import { generateKeyPairSync } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { createTicketSigningKeys } from '../server/modules/ticketCredentials/ticketSigningKeys.js'
import { DOOR_TRAPS, PITBULL_EVENT_ID } from '../scripts/door-traps.mjs'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

/*
 * QR y códigos trampa (scripts/door-traps.mjs) contra la ruta real del puesto
 * de Seguridad. La misma lista arma la hoja PDF para probarlos con el
 * teléfono: si una trampa cambia de resultado, este test lo dice antes.
 * Lo que se exige además del resultado: ninguna trampa registra un ingreso,
 * ninguna devuelve datos de una persona y todas quedan en la auditoría.
 */

const headers = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

const openEvent = {
  id: PITBULL_EVENT_ID,
  slug: 'pitbull-classic-2026',
  ends_at: '2000-01-01T12:00:00Z',
  event_days: [{ date: '2099-12-06' }],
}

let userSeq = 0
function securitySession() {
  userSeq += 1
  return {
    user: {
      // Una cuenta por trampa: el freno de códigos vive en memoria.
      id: `puesto-trampa-${userSeq}`,
      email: `puesto-trampa-${userSeq}@plu.test`,
      role: 'seguridad_plu_arg',
      permissions: ['admin.checkin.execute'],
      eventId: PITBULL_EVENT_ID,
      eventSlug: 'pitbull-classic-2026',
      securityZone: { name: 'Puerta general', scope: 'gate_tickets' },
    },
  }
}

function signingKeys() {
  const privatePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' })
  return createTicketSigningKeys({
    NODE_ENV: 'test',
    PLU_TICKET_SIGNING_KEYS: JSON.stringify({
      environment: 'test',
      activeKid: 'plu1',
      issue: true,
      keys: { plu1: { privatePem } },
    }),
  })
}

function supabaseDouble(inserts) {
  const empty = {
    select: () => empty,
    eq: () => empty,
    in: () => empty,
    like: () => empty,
    not: () => empty,
    order: () => empty,
    limit: async () => ({ data: [], error: null }),
    maybeSingle: async () => ({ data: null, error: null }),
  }
  return {
    from: (table) => {
      if (table === 'events') {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: openEvent }) }) }) }
      }
      return {
        ...empty,
        upsert: (row) => {
          inserts.push(...(Array.isArray(row) ? row : [row]))
          return { select: async () => ({ data: [], error: null }) }
        },
        insert: async (row) => {
          inserts.push(...(Array.isArray(row) ? row : [row]))
          return { data: null, error: null }
        },
      }
    },
    rpc: async () => ({ data: null, error: null }),
  }
}

function appWith(inserts) {
  // La base real no tiene nada de esto: toda búsqueda vuelve vacía.
  const repository = {
    resolveEventIdBySlug: vi.fn(async () => PITBULL_EVENT_ID),
    locateTicketForCheckIn: vi.fn(async () => null),
    findQrTokenByGateCode: vi.fn(async () => null),
    findTicketForSignedCredential: vi.fn(async () => null),
    lookupCheckinCredentials: vi.fn(async () => []),
    verify: vi.fn(async () => null),
    getRegistrationEventId: vi.fn(async () => null),
    checkIn: vi.fn(),
    checkInRegistration: vi.fn(),
  }
  const app = createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: supabaseDouble(inserts),
    athleteRepository: { staffCredential: async () => null },
    ticketRepository: repository,
    ticketSigningKeys: signingKeys(),
    env: { ...process.env, NODE_ENV: 'test' },
  })
  return { app, repository }
}

function scan(server, code, mode) {
  return fetch(`${server.url}/api/tickets/checkin/station`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ eventSlug: 'pitbull-classic-2026', code, ...(mode ? { mode } : {}) }),
  })
}

afterEach(() => vi.clearAllMocks())

describe('puesto de Seguridad: QR y códigos trampa', () => {
  for (const trap of DOOR_TRAPS) {
    it(`${trap.title}: ${trap.online}, sin ingreso ni datos de nadie`, async () => {
      readSessionFromRequest.mockResolvedValue(securitySession())
      const inserts = []
      const { app, repository } = appWith(inserts)
      const server = listen(app)
      try {
        for (const mode of ['preview', undefined, 'deny']) {
          const response = await scan(server, trap.text, mode)
          const body = await response.json()
          expect(response.status, `${trap.id} ${mode ?? 'commit'}`).toBeLessThan(500)
          expect(body.outcome, `${trap.id} ${mode ?? 'commit'}`).toBe(trap.online)
          expect(body.person ?? null).toBeNull()
        }
        expect(repository.checkIn).not.toHaveBeenCalled()
        expect(repository.checkInRegistration).not.toHaveBeenCalled()
        const scans = inserts.filter((row) => row && 'outcome' in row && 'scanned_at' in row)
        expect(scans.length, `${trap.id}: auditado`).toBeGreaterThan(0)
        // El rastro nunca guarda el texto escaneado.
        expect(JSON.stringify(scans)).not.toContain(trap.text)
      } finally {
        server.close()
      }
    })
  }

  it('un texto de más de 500 caracteres se rechaza sin tocar la base', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession())
    const inserts = []
    const { app, repository } = appWith(inserts)
    const server = listen(app)
    try {
      const response = await scan(server, 'A'.repeat(600), 'preview')
      expect(response.status).toBe(400)
      expect(repository.locateTicketForCheckIn).not.toHaveBeenCalled()
      expect(repository.checkIn).not.toHaveBeenCalled()
    } finally {
      server.close()
    }
  })
})
