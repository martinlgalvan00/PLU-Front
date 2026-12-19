// Montaje compartido de las stories de Roles, Auditoría y Analítica.
//
// Una story que solo importa `admin.css` y no monta el shell da una captura
// engañosa (sidebar de antd, tablas claras, pestañas truncadas que no existen en
// el panel real). Acá se monta lo mismo que `AdminPage`: `AppConfigProvider` >
// `AdminShell` > `.admin-page`, las mismas hojas y `data-surface="admin"`.
//
// Solo lo importan archivos *.stories.jsx: no entra al bundle de la app.
import { useEffect } from 'react'
import AdminShell from '../../components/layout/AdminShell.jsx'
import AdminActionToasts from '../../components/admin/AdminActionToasts.jsx'
import { AppConfigProvider } from '../../providers/AppConfigProvider.jsx'
import { ADMIN_RESOURCE_PREFIX } from '../../lib/adminResources.js'
import { clearResources } from '../../lib/resourceCache.js'
import '../../styles/layout/admin-shell.css'
import '../../styles/pages/admin.css'
import '../../styles/pages/admin-institutional.css'
import '../../styles/pages/admin-minimal.css'
import '../../styles/pages/admin-dashboard-bento.css'
import '../../styles/pages/admin-audit.css'
import '../../styles/pages/admin-analytics.css'
import '../../styles/pages/admin-pricing.css'
import '../../styles/pages/admin-event-console.css'
import '../../styles/pages/admin-modals.css'
import '../../styles/pages/admin-staff-applications.css'
import {
  PREVIEW_ANALYTICS,
  PREVIEW_AUDIT_FACETS,
  PREVIEW_AUDIT_OVERVIEW_ATTENTION,
  PREVIEW_AUDIT_ROWS,
  previewTimeseries,
} from './adminPreviewFixtures.js'

const ALLOWED_SECTIONS = [
  'dashboard',
  'events',
  'people',
  'payments',
  'audit',
  'analytics',
  'system-status',
  'users',
  'roles',
]

export function AdminPreviewShell({ section, children }) {
  useEffect(() => {
    document.documentElement.dataset.surface = 'admin'
    return () => {
      delete document.documentElement.dataset.surface
    }
  }, [])

  return (
    <AppConfigProvider>
      <AdminShell
        activeSection={section}
        roleLabel="Super Admin"
        onSectionChange={() => {}}
        onExit={() => {}}
        navBadges={{}}
        allowedSections={ALLOWED_SECTIONS}
      >
        <div className="admin-page">{children}</div>
        <AdminActionToasts />
      </AdminShell>
    </AppConfigProvider>
  )
}

function json(body) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

/**
 * Doble de los endpoints de lectura de Auditoría y Analítica. Intercepta
 * `fetch` en vez de reemplazar los services: el componente ejercita el camino
 * real (service → normalización → estado). Devuelve la función que lo restaura.
 *
 * `overrides` pisa piezas puntuales: `auditRows`, `auditOverview`, `timeseries`.
 */
export function installAdminMockApi(overrides = {}) {
  const originalFetch = globalThis.fetch
  const auditRows = overrides.auditRows ?? PREVIEW_AUDIT_ROWS
  const auditOverview = overrides.auditOverview ?? PREVIEW_AUDIT_OVERVIEW_ATTENTION
  // Cada historia arranca sin la caché de la anterior.
  clearResources(ADMIN_RESOURCE_PREFIX)

  globalThis.fetch = async (input, init) => {
    const url = String(typeof input === 'string' ? input : (input?.url ?? ''))
    const params = new URL(url, 'http://localhost').searchParams
    const days = Number(params.get('days') ?? 30)

    const contextMatch = url.match(/\/api\/audit\/([^/?]+)\/context/)
    if (contextMatch) {
      const event = auditRows.find((row) => row.id === decodeURIComponent(contextMatch[1]))
      return json({
        event,
        context: {
          request: [],
          actorBefore: auditRows.slice(3, 5),
          actorAfter: auditRows.slice(0, 2),
          entity: auditRows.slice(5, 7),
        },
      })
    }
    if (url.includes('/api/admin-maintenance/health') && overrides.systemHealth) {
      return json(overrides.systemHealth)
    }
    if (url.includes('/api/audit/facets')) return json(PREVIEW_AUDIT_FACETS)
    if (url.includes('/api/audit/overview')) return json(auditOverview)
    if (/\/api\/audit(\?|$)/.test(url)) return json({ entries: auditRows, nextCursor: null })

    if (url.includes('/api/payments/operations/failure-reasons')) {
      return json({ reasons: PREVIEW_ANALYTICS.failureReasons })
    }
    if (url.includes('/api/payments/operations')) {
      return json({ summary: { health: { healthy: true } }, blockers: [] })
    }

    if (url.includes('/api/analytics/report')) {
      return json({
        range: { from: null, to: null },
        overview: PREVIEW_ANALYTICS.overview,
        previousOverview: PREVIEW_ANALYTICS.previousOverview,
        pages: PREVIEW_ANALYTICS.pages,
        funnel: PREVIEW_ANALYTICS.funnel,
        formFunnels: PREVIEW_ANALYTICS.formFunnels,
        access: PREVIEW_ANALYTICS.access,
        operational: PREVIEW_ANALYTICS.operational,
        alerts: PREVIEW_ANALYTICS.alerts,
        settledMemberships: { approved: 25, transfer: 22, online: 2, cash: 1 },
        timeseries: overrides.timeseries ?? previewTimeseries(days),
        unavailable: [],
      })
    }
    if (url.includes('/api/analytics/overview')) {
      return json(
        params.get('from') ? PREVIEW_ANALYTICS.previousOverview : PREVIEW_ANALYTICS.overview,
      )
    }
    if (url.includes('/api/analytics/timeseries')) {
      return json(overrides.timeseries ?? previewTimeseries(days))
    }
    if (url.includes('/api/analytics/pages')) return json({ pages: PREVIEW_ANALYTICS.pages })
    if (url.includes('/api/analytics/funnel')) return json({ steps: PREVIEW_ANALYTICS.funnel })
    if (url.includes('/api/analytics/access')) return json(PREVIEW_ANALYTICS.access)
    if (url.includes('/api/analytics/operational-summary')) {
      return json(PREVIEW_ANALYTICS.operational)
    }
    if (url.includes('/api/analytics/operational-alerts')) {
      return json({ alerts: PREVIEW_ANALYTICS.alerts })
    }
    if (url.includes('/api/analytics/live')) return json(PREVIEW_ANALYTICS.live)
    if (url.includes('/api/analytics/flows')) return json({ flows: PREVIEW_ANALYTICS.flows })
    if (url.includes('/api/analytics/elements')) {
      return json({ elements: PREVIEW_ANALYTICS.elements })
    }
    if (url.includes('/api/analytics/heatmap')) return json(PREVIEW_ANALYTICS.heatmap)
    if (url.includes('/api/events/results/competition')) {
      return json({
        publishedMeets: 1,
        athletes: 42,
        bestCoefficient: {
          athleteName: 'Lucía Méndez',
          score: 512.4,
          eventSlug: 'pitbull-classic-2026',
          eventTitle: 'Pitbull Classic 2026',
        },
        meets: [
          {
            slug: 'pitbull-classic-2026',
            title: 'Pitbull Classic 2026',
            athletes: 42,
            bestCoefficient: { athleteName: 'Lucía Méndez', score: 512.4, totalKg: 410 },
          },
        ],
      })
    }
    if (/\/api\/events\/[^/?]+\/results(?:\?|$)/.test(url)) {
      return json({
        sheet: { status: 'published' },
        rows: [{ athleteName: 'Lucía Méndez' }],
        analytics: {
          bestCoefficient: { athleteName: 'Lucía Méndez', score: 512.4 },
          bestTotal: { athleteName: 'Lucía Méndez', markKg: 410 },
          bestSquat: { athleteName: 'Lucía Méndez', markKg: 160 },
          bestBench: { athleteName: 'Martín Ríos', markKg: 120 },
          bestDeadlift: { athleteName: 'Lucía Méndez', markKg: 190 },
          counts: { lifters: 42, bySex: { M: 28, F: 14 } },
          quality: { missingSex: 0, missingBodyweight: 0, mastersMissingAge: 0 },
          standards: { available: false, reason: 'official_table_pending', best: null },
        },
      })
    }
    if (url.includes('/api/analytics/events/')) {
      return json({
        event: { slug: 'pitbull-classic-2026', title: 'Pitbull Classic', status: 'finalizado' },
        registrations: { total: 251, confirmed: 248 },
        tickets: { paid: 376, ordersApproved: 275, collectedArs: 6338001 },
        checkIns: {
          total: 665,
          athletes: 298,
          spectators: 367,
          byDay: [
            { day: '2026-12-12', entries: 348, athletes: 178, spectators: 170 },
            { day: '2026-12-13', entries: 314, athletes: 120, spectators: 194 },
          ],
        },
        pages: {
          pageviews: 3698,
          byPath: [{ path: '/pitbull', pageviews: 2812 }],
        },
      })
    }

    return originalFetch ? originalFetch(input, init) : json({})
  }

  return () => {
    globalThis.fetch = originalFetch
  }
}
