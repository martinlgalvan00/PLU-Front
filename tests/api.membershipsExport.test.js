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

function supabaseDouble({ auditError = null, memberships = null, registrations = null } = {}) {
  const audits = []
  const membershipRows = memberships ?? [
    {
      id: 'mem-1',
      athlete_id: 'ath-1',
      year: 2026,
      status: 'activa',
      start_date: '2026-08-01',
      expiration_date: '2027-08-01',
      member_code: 'PLU-ARG-2026-000012',
      created_at: '2026-08-01T12:00:00Z',
      updated_at: '2026-08-01T12:00:00Z',
      athlete: {
        id: 'ath-1',
        full_name: 'Belén Giménez',
        document_id: '40111222',
        email: 'belen@plu.test',
        phone: '+5491122334455',
        birth_date: '1995-05-10',
        gym: 'Pitbull Barbell Club',
        sex: 'Femenino',
        division: 'Open',
        category: 'Raw',
        city: 'CABA',
        province: 'Buenos Aires',
        country: 'Argentina',
        status: 'afiliado_activo',
      },
    },
  ]
  const regRows = registrations ?? [{ athlete_id: 'ath-1', status: 'confirmada' }]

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
      const source = table === 'memberships' ? membershipRows : table === 'event_registrations' ? regRows : []
      const builder = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        in: (_col, values) =>
          Promise.resolve({
            data: source.filter((row) => values.includes(row.athlete_id)),
            error: null,
          }),
        range: (from, to) =>
          Promise.resolve({
            data: source.slice(from, to + 1),
            error: null,
          }),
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

describe('GET /api/exports/memberships', () => {
  it('devuelve el padrón completo de afiliados y registra auditoría', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.exports.admin']))
    const supabase = supabaseDouble()
    const server = listen(appWith(supabase))
    try {
      const response = await fetch(`${server.url}/api/exports/memberships?format=pdf`, { headers })
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      const body = await response.json()
      expect(body.total).toBe(1)
      expect(body.truncated).toBe(false)
      expect(body.rows[0]).toMatchObject({
        id: 'mem-1',
        memberCode: 'PLU-ARG-2026-000012',
        hasTournamentRegistration: true,
        athlete: expect.objectContaining({
          fullName: 'Belén Giménez',
          documentId: '40111222',
          email: 'belen@plu.test',
        }),
      })
      expect(supabase.audits).toEqual([
        expect.objectContaining({
          action: 'memberships.roster_exported',
          actor_id: 'u1:u1@plu.test',
          metadata: expect.objectContaining({
            format: 'pdf',
            rows: 1,
            truncated: false,
          }),
        }),
      ])
    } finally {
      await server.close()
    }
  })

  it('si falla la auditoría, no entrega datos personales', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.exports.admin']))
    const server = listen(appWith(supabaseDouble({ auditError: { message: 'audit down' } })))
    try {
      const response = await fetch(`${server.url}/api/exports/memberships?format=pdf`, { headers })
      expect(response.status).toBeGreaterThanOrEqual(500)
      const text = await response.text()
      expect(text).not.toContain('40111222')
      expect(text).not.toContain('belen@plu.test')
    } finally {
      await server.close()
    }
  })

  it('bloquea con 403 a roles sin admin.exports.admin', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.memberships.read']))
    const supabase = supabaseDouble()
    const server = listen(appWith(supabase))
    try {
      const response = await fetch(`${server.url}/api/exports/memberships?format=pdf`, { headers })
      expect(response.status).toBe(403)
      expect(supabase.audits).toEqual([])
    } finally {
      await server.close()
    }
  })
})
