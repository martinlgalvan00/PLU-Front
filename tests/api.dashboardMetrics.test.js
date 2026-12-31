import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { clearDashboardMetricsCache } from '../server/modules/admin/dashboardMetricsService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

const headers = { Origin: 'http://localhost:5173' }

function session(permissions) {
  return { user: { id: 'u1', email: 'u1@plu.test', permissions } }
}

function supabaseDouble() {
  const audits = [
    {
      id: 'aud-1',
      action: 'memberships.roster_exported',
      actor_id: 'u1:director@plu.ar',
      metadata: { format: 'pdf', rows: 75 },
      created_at: '2026-12-21T12:00:00Z',
    },
  ]
  return {
    from(table) {
      const builder = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        gte: () => builder,
        lte: () => builder,
        lt: () => builder,
        not: () => builder,
        or: () => builder,
        order: () => builder,
        limit: () => Promise.resolve({ data: table === 'domain_audit_logs' ? audits : [], error: null }),
        range: () => Promise.resolve({ data: [], error: null }),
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

afterEach(() => {
  clearDashboardMetricsCache()
  vi.clearAllMocks()
})

describe('GET /api/admin/dashboard-metrics y GET /api/exports/history', () => {
  it('devuelve métricas ejecutivas con permiso admin.dashboard.read y bloquea sin permiso', async () => {
    const server = listen(appWith(supabaseDouble()))
    try {
      readSessionFromRequest.mockResolvedValueOnce(session(['admin.athletes.read']))
      const forbidden = await fetch(`${server.url}/api/admin/dashboard-metrics?period=30d`, { headers })
      expect(forbidden.status).toBe(403)

      readSessionFromRequest.mockResolvedValueOnce(
        session(['admin.dashboard.read', 'admin.athletes.read', 'admin.memberships.read']),
      )
      const ok = await fetch(`${server.url}/api/admin/dashboard-metrics?period=30d`, { headers })
      expect(ok.status).toBe(200)
      const body = await ok.json()
      expect(body.period).toBe('30d')
      expect(body.kpis.finance).toBeNull()
      expect(body.kpis.memberships).not.toBeNull()
    } finally {
      await server.close()
    }
  })

  it('expone historial sanitizado de exportaciones detrás de admin.exports.*', async () => {
    const server = listen(appWith(supabaseDouble()))
    try {
      readSessionFromRequest.mockResolvedValueOnce(session(['admin.athletes.read']))
      const forbidden = await fetch(`${server.url}/api/exports/history`, { headers })
      expect(forbidden.status).toBe(403)

      readSessionFromRequest.mockResolvedValueOnce(session(['admin.exports.admin']))
      const ok = await fetch(`${server.url}/api/exports/history`, { headers })
      expect(ok.status).toBe(200)
      const body = await ok.json()
      expect(body.entries).toEqual([
        expect.objectContaining({
          action: 'memberships.roster_exported',
          actor: 'director',
          format: 'pdf',
          rows: 75,
        }),
      ])
    } finally {
      await server.close()
    }
  })
})
