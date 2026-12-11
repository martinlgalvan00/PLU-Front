import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import {
  maskAccountEmail,
  readTicketClaimToken,
  signTicketClaimToken,
} from '../server/modules/ticketing/ticketClaimLink.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * "Compré con otro mail": la cuenta pide traer esas compras, el enlace va a
 * ese mail y sólo funciona con la cuenta que lo pidió.
 */

const ATHLETE_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ID = '99999999-9999-4999-8999-999999999999'

function athleteSupabase(athleteId) {
  const athlete = {
    id: athleteId,
    email: 'cuenta@example.com',
    document_id: '30111222',
    email_verified_at: '2026-01-01T00:00:00.000Z',
  }
  return {
    from(table) {
      if (table === 'athlete_sessions') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: 'session-1',
                  athlete_id: athlete.id,
                  expires_at: '2099-01-01T00:00:00.000Z',
                  revoked_at: null,
                  last_seen_at: new Date().toISOString(),
                },
                error: null,
              }),
            }),
          }),
          update: () => ({ eq: async () => ({ data: null, error: null }) }),
        }
      }
      if (table === 'athletes') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: athlete, error: null }) }) }),
        }
      }
      throw new Error(`Tabla inesperada: ${table}`)
    },
  }
}

function memoryMails() {
  const logs = new Map()
  return {
    logs,
    async beginEmail(input) {
      if (logs.has(input.idempotencyKey)) return { created: false, emailLog: logs.get(input.idempotencyKey) }
      const emailLog = { id: input.idempotencyKey, status: 'sending', params: input.params }
      logs.set(input.idempotencyKey, emailLog)
      return { created: true, emailLog }
    },
    async completeEmail(id, patch) {
      const next = { ...logs.get(id), ...patch, id }
      logs.set(id, next)
      return next
    },
    async findSuppression() {
      return null
    },
  }
}

function claimApp({ athleteId = ATHLETE_ID, ticketRepository, mails = memoryMails(), send = vi.fn() }) {
  return createApp({
    prisma: null,
    supabaseAdmin: athleteSupabase(athleteId),
    ticketRepository,
    notificationRepository: mails,
    brevo: { send, configured: true },
    env: { ...process.env, NODE_ENV: 'test', VITE_APP_URL: 'https://plu.test' },
  })
}

const json = { 'Content-Type': 'application/json', Origin: 'http://localhost:5173', 'X-PLU-Request': 'browser' }
const asAthlete = { ...json, Cookie: 'plu_athlete_session=claim-test' }

describe('enlace para traer compras de otro mail', () => {
  it('firma, vence y no se puede adulterar', () => {
    const now = new Date('2026-12-10T12:00:00Z')
    const token = signTicketClaimToken({ kind: 'athlete', id: ATHLETE_ID, email: 'Otro@Example.com' }, { now })
    expect(readTicketClaimToken(token, { now })).toEqual({
      status: 'ok',
      kind: 'athlete',
      id: ATHLETE_ID,
      email: 'otro@example.com',
    })
    expect(readTicketClaimToken(token, { now: new Date('2026-12-11T12:00:01Z') }).status).toBe('expired')
    const [payload, signature] = token.split('.')
    const forged = Buffer.from(
      JSON.stringify({ k: 'athlete', a: OTHER_ID, e: 'otro@example.com', x: now.getTime() + 1e6 }),
    ).toString('base64url')
    expect(readTicketClaimToken(`${forged}.${signature}`, { now }).status).toBe('invalid')
    expect(readTicketClaimToken(`${payload}.x${signature.slice(1)}`, { now }).status).toBe('invalid')
    expect(readTicketClaimToken('', { now }).status).toBe('invalid')
    expect(maskAccountEmail('camila@example.com')).toBe('ca***@example.com')
  })

  it('el pedido manda el enlace a ese mail, con la misma respuesta haya o no compras', async () => {
    const send = vi.fn().mockResolvedValue({ messageId: 'brevo-claim' })
    const listClaimableOrdersByEmail = vi.fn(async (email) =>
      email === 'otro@example.com' ? [{ id: 'ord-1', reference: 'TORD-1' }] : [],
    )
    const app = claimApp({ ticketRepository: { listClaimableOrdersByEmail }, send })
    const server = listen(app)
    try {
      const ask = (email, headers = asAthlete) =>
        fetch(`${server.url}/api/tickets/mine/claim-requests`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ email }),
        })
      const anonymous = await ask('otro@example.com', json)
      expect(anonymous.status).toBe(401)

      const none = await ask('nadie@example.com')
      const some = await ask('Otro@Example.com')
      expect(none.status).toBe(202)
      expect(some.status).toBe(202)
      expect(await none.json()).toEqual(await some.json())
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
      const payload = JSON.stringify(send.mock.calls[0][0])
      expect(payload).toContain('otro@example.com')
      expect(payload).toContain('/mi-cuenta?section=entradas')
      expect(payload).toContain('cu***@example.com')

      // Repetir dentro de la hora no manda otro.
      await ask('otro@example.com')
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(send).toHaveBeenCalledTimes(1)
    } finally {
      await server.close()
    }
  })

  it('confirmar trae las compras sólo con la cuenta que lo pidió', async () => {
    const claimOrdersByEmail = vi.fn(async () => [{ id: 'ord-1', reference: 'TORD-1' }])
    const token = signTicketClaimToken({ kind: 'athlete', id: ATHLETE_ID, email: 'otro@example.com' })

    const other = listen(claimApp({ athleteId: OTHER_ID, ticketRepository: { claimOrdersByEmail } }))
    try {
      const response = await fetch(`${other.url}/api/tickets/mine/claim`, {
        method: 'POST',
        headers: asAthlete,
        body: JSON.stringify({ token }),
      })
      expect(response.status).toBe(403)
      expect(claimOrdersByEmail).not.toHaveBeenCalled()
    } finally {
      await other.close()
    }

    const own = listen(claimApp({ ticketRepository: { claimOrdersByEmail } }))
    try {
      const post = (body) =>
        fetch(`${own.url}/api/tickets/mine/claim`, { method: 'POST', headers: asAthlete, body: JSON.stringify(body) })
      const bad = await post({ token: `${token.slice(0, -2)}xx` })
      expect(bad.status).toBe(400)
      const expired = signTicketClaimToken(
        { kind: 'athlete', id: ATHLETE_ID, email: 'otro@example.com' },
        { now: new Date('2020-01-01T00:00:00Z') },
      )
      expect((await post({ token: expired })).status).toBe(410)

      const ok = await post({ token })
      expect(ok.status).toBe(200)
      expect(await ok.json()).toEqual({ claimed: 1 })
      expect(claimOrdersByEmail).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'athlete', id: ATHLETE_ID }),
        'otro@example.com',
      )
    } finally {
      await own.close()
    }
  })
})
