import { Router } from 'express'
import { z } from 'zod'
import { hasPermission } from '../../src/lib/permissions.js'
import { HttpError } from '../lib/errors.js'
import { PRIMARY_ORGANIZATION_ID } from '../lib/organizations.js'
import { requireSupabaseClient } from '../lib/supabaseRpc.js'
import { requirePermission } from '../middleware/auth.js'
import { staffLimiter } from '../middleware/rateLimit.js'
import {
  DASHBOARD_PERIODS,
  getCachedDashboardMetrics,
} from '../modules/admin/dashboardMetricsService.js'

const querySchema = z.object({
  period: z.enum(DASHBOARD_PERIODS).default('30d'),
  refresh: z.enum(['0', '1']).optional(),
})

export function createDashboardRoutes(deps = {}) {
  const router = Router()
  const guard = requirePermission('admin.dashboard.read', { prisma: deps.getPrisma?.() })

  router.get('/dashboard-metrics', ...guard, staffLimiter, async (req, res, next) => {
    try {
      const parsed = querySchema.safeParse(req.query)
      if (!parsed.success) throw new HttpError(400, 'Período inválido.')

      const client = requireSupabaseClient(deps.getSupabaseAdmin?.())
      const scope = {
        athletes: hasPermission(req.auth.user, 'admin.athletes.read'),
        memberships: hasPermission(req.auth.user, 'admin.memberships.read'),
        registrations: hasPermission(req.auth.user, 'admin.registrations.read'),
        payments: hasPermission(req.auth.user, 'admin.payments.read'),
      }

      const data = await getCachedDashboardMetrics(client, {
        organizationId: PRIMARY_ORGANIZATION_ID,
        period: parsed.data.period,
        scope,
        bypassCache: parsed.data.refresh === '1',
      })

      res.set('Cache-Control', 'private, max-age=30')
      res.json(data)
    } catch (error) {
      next(error)
    }
  })

  return router
}
