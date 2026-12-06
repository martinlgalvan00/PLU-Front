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

const SNAPSHOT = {
  event: {
    id: 'e1',
    slug: 'pitbull',
    title: 'Pitbull Classic',
    startsAt: '2026-12-12T12:00:00Z',
    endsAt: null,
  },
  dataset: 'participants',
  cutoff: '2026-12-12T14:00:00Z',
  total: 1,
  truncated: false,
  rows: [
    {
      kind: 'athlete',
      ref: 'INS-ABCDEF12',
      name: 'Martina Gómez',
      docSuffix: '1222',
      status: 'confirmada',
    },
  ],
}

function supabaseDouble({ rpc = { data: SNAPSHOT, error: null }, auditError = null } = {}) {
  const audits = []
  const calls = []
  return {
    audits,
    calls,
    rpc: async (name, args) => {
      calls.push({ name, args })
      return rpc
    },
    from(table) {
      if (table !== 'domain_audit_logs') throw new Error(`tabla inesperada ${table}`)
      return {
        insert: async (row) => {
          audits.push(row)
          return { data: null, error: auditError }
        },
      }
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

async function get(supabase, path) {
  const server = listen(appWith(supabase))
  try {
    const response = await fetch(`${server.url}${path}`, { headers })
    return { status: response.status, headers: response.headers, text: await response.text() }
  } finally {
    await server.close()
  }
}

afterEach(() => vi.clearAllMocks())

describe('GET /api/exports/events/:slug/:dataset', () => {
  it('entrega la instantánea sin caché, sin el id interno y deja auditoría', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.exports.admin']))
    const supabase = supabaseDouble()
    const response = await get(supabase, '/api/exports/events/pitbull/participants?format=csv')

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = JSON.parse(response.text)
    expect(body.event).toEqual({
      slug: 'pitbull',
      title: 'Pitbull Classic',
      startsAt: '2026-12-12T12:00:00Z',
      endsAt: null,
    })
    expect(body.rows).toHaveLength(1)
    expect(body.cutoff).toBe('2026-12-12T14:00:00Z')
    expect(supabase.calls).toEqual([
      {
        name: 'staff_get_event_export_snapshot',
        args: { p_event_slug: 'pitbull', p_dataset: 'participants', p_limit: 20000 },
      },
    ])
    expect(supabase.audits).toEqual([
      expect.objectContaining({
        action: 'event.participants_exported',
        entity_id: 'e1',
        actor_id: 'u1:u1@plu.test',
        metadata: {
          eventSlug: 'pitbull',
          dataset: 'participants',
          format: 'csv',
          rows: 1,
          truncated: false,
          cutoff: '2026-12-12T14:00:00Z',
        },
      }),
    ])
  })

  it('si no se puede auditar, no entrega los datos', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.exports.admin']))
    const response = await get(
      supabaseDouble({ auditError: { message: 'caído' } }),
      '/api/exports/events/pitbull/participants',
    )
    expect(response.status).toBeGreaterThanOrEqual(500)
    expect(response.text).not.toContain('Martina')
  })

  it('la cuenta de puerta y quien solo lee inscripciones no pueden exportar', async () => {
    for (const permissions of [
      ['admin.checkin.execute', 'admin.events.read'],
      ['admin.registrations.read'],
    ]) {
      readSessionFromRequest.mockResolvedValue(session(permissions))
      const supabase = supabaseDouble()
      const response = await get(supabase, '/api/exports/events/pitbull/participants')
      expect(response.status).toBe(403)
      expect(supabase.calls).toEqual([])
    }
  })

  it('rechaza juegos de datos y slugs inválidos sin tocar la base', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.exports.admin']))
    const supabase = supabaseDouble()
    expect((await get(supabase, '/api/exports/events/pitbull/tickets_raw')).status).toBe(400)
    expect((await get(supabase, '/api/exports/events/Pitbull%20Classic/participants')).status).toBe(
      400,
    )
    expect(supabase.calls).toEqual([])
  })

  it('los rechazos de planilla en papel son un juego de datos propio', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.exports.admin']))
    const supabase = supabaseDouble()
    const response = await get(supabase, '/api/exports/events/pitbull/paper_rejections?format=pdf')
    expect(response.status).toBe(200)
    expect(supabase.calls[0].args.p_dataset).toBe('paper_rejections')
    expect(supabase.audits[0].metadata).toMatchObject({
      dataset: 'paper_rejections',
      format: 'pdf',
    })
  })

  it('evento inexistente: 404 sin auditoría', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.exports.admin']))
    const supabase = supabaseDouble({ rpc: { data: null, error: null } })
    const response = await get(supabase, '/api/exports/events/no-existe/records')
    expect(response.status).toBe(404)
    expect(supabase.audits).toEqual([])
  })

  it('sin la migración aplicada responde 503 EXPORTS_UNAVAILABLE', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.exports.admin']))
    const supabase = supabaseDouble({
      rpc: {
        data: null,
        error: { code: 'PGRST202', message: 'Could not find the function in the schema cache' },
      },
    })
    const response = await get(supabase, '/api/exports/events/pitbull/incidents')
    expect(response.status).toBe(503)
    expect(response.text).toContain('EXPORTS_UNAVAILABLE')
  })
})
