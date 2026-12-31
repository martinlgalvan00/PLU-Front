import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearDashboardMetricsCache,
  computeDashboardMetrics,
  resolveDashboardPeriodRange,
} from '../server/modules/admin/dashboardMetricsService.js'
import { buildExecutiveReportPdf, executiveReportFileName } from '../shared/executiveReportPdf.js'

vi.mock('../server/modules/finance/ledgerReport.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    loadLedgerRows: vi.fn(async (_client, { from }) => ({
      rows: [
        {
          id: 'l-1',
          kind: 'income',
          occurredOn: from === '2026-11-22' ? '2026-12-10' : '2026-11-05',
          amount: from === '2026-11-22' ? 250000 : 120000,
          currency: 'ARS',
        },
        {
          id: 'l-2',
          kind: 'income',
          occurredOn: '2026-12-12',
          amount: 100,
          currency: 'USD',
        },
      ],
      warnings: [],
    })),
  }
})

function supabaseDouble() {
  const tables = {
    athletes: [
      { id: 'a1', gym: 'Pitbull Barbell Club', birth_date: '1994-05-01', documents_grandfathered: false, created_at: '2026-12-10T15:00:00Z' },
      { id: 'a2', gym: 'pitbull barbell club', birth_date: '1995-03-01', documents_grandfathered: true, created_at: '2026-12-01T15:00:00Z' },
      { id: 'a3', gym: 'Power House', birth_date: '1996-02-01', documents_grandfathered: false, created_at: '2026-10-01T15:00:00Z' },
    ],
    athlete_documents: [
      { athlete_id: 'a1', kind: 'dni_front' },
      { athlete_id: 'a1', kind: 'dni_back' },
    ],
    memberships: [
      { id: 'm1', athlete_id: 'a1', status: 'activa', start_date: '2026-12-01', expiration_date: '2027-12-01', created_at: '2026-12-01T12:00:00Z' },
      { id: 'm2', athlete_id: 'a2', status: 'activa', start_date: '2026-01-01', expiration_date: '2027-01-05', created_at: '2026-01-01T12:00:00Z' },
      { id: 'm3', athlete_id: 'a3', status: 'activa', start_date: '2025-01-01', expiration_date: '2026-01-01', created_at: '2025-01-01T12:00:00Z' },
    ],
    event_registrations: [
      { id: 'r1', athlete_id: 'a1', status: 'confirmada', created_at: '2026-12-15T12:00:00Z' },
      { id: 'r2', athlete_id: 'a2', status: 'observada', created_at: '2026-12-18T12:00:00Z' },
    ],
  }
  return {
    from(table) {
      const rows = tables[table] ?? []
      const builder = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        range: (from, to) => Promise.resolve({ data: rows.slice(from, to + 1), error: null }),
      }
      return builder
    },
  }
}

afterEach(() => {
  clearDashboardMetricsCache()
  vi.clearAllMocks()
})

describe('dashboardMetricsService + executiveReportPdf', () => {
  it('resuelve rangos calendario en horario de Argentina con período previo', () => {
    const now = new Date('2026-12-21T15:00:00Z')
    const r30 = resolveDashboardPeriodRange('30d', now)
    expect(r30.from).toBe('2026-11-22')
    expect(r30.to).toBe('2026-12-21')
    expect(r30.previous).toEqual({ from: '2026-10-23', to: '2026-11-21' })

    const rAll = resolveDashboardPeriodRange('all', now)
    expect(rAll.previous).toBeNull()
  })

  it('calcula vigencia real, embudo, top gimnasios unificado y finanzas ARS/USD por separado', async () => {
    const now = new Date('2026-12-21T15:00:00Z')
    const metrics = await computeDashboardMetrics(supabaseDouble(), { period: '30d', now })

    // m3 tiene status='activa' pero venció el 2026-01-01 → debe contar como vencida, no activa.
    expect(metrics.membershipHealth).toMatchObject({
      active: 2,
      expiringSoon: 1,
      expired: 1,
      coverageRate: 67,
    })
    expect(metrics.funnel).toEqual({
      registeredAthletes: 3,
      documentsComplete: 2, // a1 (DNI completo) + a2 (grandfathered)
      currentMembers: 2,
      confirmedCompetitors: 1,
    })
    expect(metrics.topGyms[0]).toEqual({ gym: 'Pitbull Barbell Club', count: 2 })
    expect(metrics.kpis.finance.incomeArs).toBe(250000)
    expect(metrics.kpis.finance.totalsByCurrency.USD.income).toBe(100)
    expect(metrics.monthlyTrend).toHaveLength(6)

    const pdf = buildExecutiveReportPdf(metrics, { locale: 'es', compress: false })
    expect(pdf.getNumberOfPages()).toBe(1)
    expect(pdf.output()).toContain('Reporte Ejecutivo')
    expect(executiveReportFileName('30d', now)).toBe('reporte-ejecutivo-plu-30d-2026-12-21.pdf')
  })

  it('oculta finanzas si el alcance RBAC no incluye pagos', async () => {
    const metrics = await computeDashboardMetrics(supabaseDouble(), {
      period: '30d',
      scope: { athletes: true, memberships: true, registrations: true, payments: false },
      now: new Date('2026-12-21T15:00:00Z'),
    })
    expect(metrics.kpis.finance).toBeNull()
    expect(metrics.monthlyTrend.every((row) => row.revenueArs === null)).toBe(true)
  })
})
