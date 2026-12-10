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

/** Responsable de puerta: Administrador de Seguridad asignado a este evento. */
function coordinator() {
  return session(['admin.events.read', 'admin.checkin.execute', 'admin.checkin.audit'], {
    eventScoped: true,
    eventAccess: [{ eventId: 'e1', eventSlug: 'pitbull' }],
  })
}

/** Supabase con un evento, una inscripción, una entrada y la tabla de auditoría. */
function supabaseDouble({ auditError = null } = {}) {
  const audits = []
  const data = {
    events: [{ id: 'e1', slug: 'pitbull', title: 'Pitbull Classic', starts_at: '2026-12-12T12:00:00Z' }],
    event_registrations: [
      { id: '1a2b3c4d-0000-4000-8000-000000000001', athlete_id: 'a1', status: 'confirmada' },
    ],
    athletes: [{ id: 'a1', full_name: 'Martina Gómez', document_id: '40111222' }],
    tickets: [
      { id: 't1', ticket_code: 'TCK-00012', attendee_name: 'Ana Ruiz', attendee_dni: '30111222', status: 'pagada' },
    ],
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

async function get(supabase, path = '/api/events/pitbull/door-sheet?format=xlsx') {
  const server = listen(appWith(supabase))
  try {
    const response = await fetch(`${server.url}${path}`, { headers })
    return { status: response.status, text: await response.text(), headers: response.headers }
  } finally {
    await server.close()
  }
}

afterEach(() => vi.clearAllMocks())

describe('GET /api/events/:slug/door-sheet', () => {
  it('el responsable de puerta del evento la baja completa y queda auditado', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const supabase = supabaseDouble()
    const response = await get(supabase)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = JSON.parse(response.text)
    expect(body.eventId).toBeUndefined()
    expect(body.rows.map((row) => [row.kind, row.ref, row.documentId])).toEqual([
      ['ticket', 'TCK-00012', '30111222'],
      ['registration', 'INS-1A2B3C4D', '40111222'],
    ])
    expect(supabase.audits).toEqual([
      expect.objectContaining({
        action: 'event.door_sheet_exported',
        entity_id: 'e1',
        actor_id: 'u1:u1@plu.test',
        metadata: { format: 'xlsx', rows: 2, registrations: 1, tickets: 1, eventSlug: 'pitbull' },
      }),
    ])
  })

  it('un admin global también la baja', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.checkin.audit']))
    expect((await get(supabaseDouble())).status).toBe(200)
  })

  it('si no se puede auditar, no entrega los datos', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const response = await get(supabaseDouble({ auditError: { message: 'caído' } }))
    expect(response.status).toBeGreaterThanOrEqual(500)
    expect(response.text).not.toContain('40111222')
  })

  it('la cuenta del puesto de Seguridad no la puede bajar (lleva DNI completo)', async () => {
    readSessionFromRequest.mockResolvedValue(
      session(['admin.events.read', 'admin.checkin.execute', 'admin.tickets.enable', 'admin.checkin.override'], {
        eventSlug: 'pitbull',
      }),
    )
    const supabase = supabaseDouble()
    const response = await get(supabase)
    expect(response.status).toBe(403)
    expect(response.text).not.toContain('40111222')
    expect(supabase.audits).toEqual([])
  })

  it('el organizador del evento tampoco: no es responsable de puerta', async () => {
    readSessionFromRequest.mockResolvedValue(
      session(['admin.events.read', 'admin.registrations.read'], {
        eventScoped: true,
        eventAccess: [{ eventId: 'e1', eventSlug: 'pitbull' }],
      }),
    )
    expect((await get(supabaseDouble())).status).toBe(403)
  })

  it('el responsable de otro evento no baja la de este', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const supabase = supabaseDouble()
    const response = await get(supabase, '/api/events/otro-evento/door-sheet')
    expect(response.status).toBe(403)
    expect(supabase.audits).toEqual([])
  })
})
