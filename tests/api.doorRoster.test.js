import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

const headers = { Origin: 'http://localhost:5173' }

function session(permissions, extra = {}) {
  return { user: { id: 'u1', email: 'u1@plu.test', permissions, ...extra } }
}

/** Supabase con un evento, una inscripción y la tabla de auditoría. */
function supabaseDouble({ auditError = null } = {}) {
  const audits = []
  const data = {
    events: [
      { id: 'e1', slug: 'pitbull', title: 'Pitbull Classic', starts_at: '2026-12-12T12:00:00Z' },
    ],
    event_registrations: [{ id: 'r1', athlete_id: 'a1', status: 'confirmada' }],
    athletes: [{ id: 'a1', full_name: 'Martina Gómez', document_id: '40111222' }],
  }
  return {
    audits,
    from(table) {
      if (table === 'domain_audit_logs') {
        return {
          insert: async (row) => {
            audits.push(row)
            return { data: null, error: auditError }
          },
        }
      }
      const rows = data[table] ?? []
      const result = Promise.resolve({ data: rows, error: null })
      const builder = {
        select: () => builder,
        eq: () => builder,
        neq: () => builder,
        order: () => builder,
        range: () => result,
        in: () => result,
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (resolve, reject) => result.then(resolve, reject),
      }
      return builder
    },
  }
}

function appWith(supabase) {
  return createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: supabase,
    env: { ...process.env, NODE_ENV: 'test' },
  })
}

afterEach(() => vi.clearAllMocks())

describe('GET /api/events/:slug/door-roster', () => {
  it('un admin con lectura de inscripciones lo baja y queda auditado', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.registrations.read']))
    const supabase = supabaseDouble()
    const server = listen(appWith(supabase))
    try {
      const response = await fetch(`${server.url}/api/events/pitbull/door-roster?format=xlsx`, {
        headers,
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      const body = await response.json()
      expect(body.event).toEqual({
        slug: 'pitbull',
        title: 'Pitbull Classic',
        startsAt: '2026-12-12T12:00:00Z',
      })
      expect(body.eventId).toBeUndefined()
      expect(body.rows[0]).toMatchObject({ fullName: 'Martina Gómez', documentId: '40111222' })
      expect(supabase.audits).toEqual([
        expect.objectContaining({
          action: 'event.door_roster_exported',
          entity_id: 'e1',
          actor_id: 'u1:u1@plu.test',
          metadata: { format: 'xlsx', rows: 1, eventSlug: 'pitbull' },
        }),
      ])
    } finally {
      await server.close()
    }
  })

  it('si no se puede auditar, no entrega los datos', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.registrations.read']))
    const server = listen(appWith(supabaseDouble({ auditError: { message: 'caído' } })))
    try {
      const response = await fetch(`${server.url}/api/events/pitbull/door-roster`, { headers })
      expect(response.status).toBeGreaterThanOrEqual(500)
      expect(await response.text()).not.toContain('40111222')
    } finally {
      await server.close()
    }
  })

  it('la cuenta de puerta no lo puede bajar', async () => {
    readSessionFromRequest.mockResolvedValue(
      session(['admin.checkin.execute', 'admin.events.read'], { eventSlug: 'pitbull' }),
    )
    const supabase = supabaseDouble()
    const server = listen(appWith(supabase))
    try {
      const response = await fetch(`${server.url}/api/events/pitbull/door-roster`, { headers })
      expect(response.status).toBe(403)
      expect(supabase.audits).toEqual([])
    } finally {
      await server.close()
    }
  })
})
