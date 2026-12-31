/**
 * dashboardMetricsApi.js — PLU ARG
 *
 * Cliente para el motor autoritativo de métricas ejecutivas del Dashboard
 * (`GET /api/admin/dashboard-metrics?period=7d|30d|season|all`).
 * Usa `resourceCache` para que cambiar entre períodos sea instantáneo y se
 * revalide en segundo plano sin vaciar la pantalla.
 */
import { env } from '../config/env.js'
import { apiGet } from '../lib/api.js'
import { adminResourceKey } from '../lib/adminResources.js'
import { fetchResource, peekResource } from '../lib/resourceCache.js'

export const DASHBOARD_PERIODS = Object.freeze(['7d', '30d', 'season', 'all'])
const MAX_AGE_MS = 60_000

function cacheKey(period) {
  return adminResourceKey('dashboard-metrics', period)
}

export function peekDashboardMetrics(period = '30d') {
  return peekResource(cacheKey(period)) ?? null
}

export async function fetchDashboardMetrics(period = '30d', { force = false } = {}) {
  if (env.demoMode) return null
  const normalized = DASHBOARD_PERIODS.includes(period) ? period : '30d'
  return fetchResource(
    cacheKey(normalized),
    () =>
      apiGet(
        `/api/admin/dashboard-metrics?period=${encodeURIComponent(normalized)}${force ? '&refresh=1' : ''}`,
      ),
    { maxAgeMs: MAX_AGE_MS, force },
  )
}
