import { Router } from 'express'
import { HttpError } from '../lib/errors.js'
import {
  assertSupabaseResult,
  isMissingRelation,
  requireSupabaseClient,
} from '../lib/supabaseRpc.js'
import { requirePermission } from '../middleware/auth.js'
import { eventExportLimiter, staffLimiter } from '../middleware/rateLimit.js'
import { loadEventDashboardData } from '../modules/events/eventDashboardData.js'
import { buildEventDashboardRows } from '../../shared/eventDashboard.js'

/**
 * Exportación de participantes de un evento (ver `docs/EXPORTS.md`).
 *
 *  GET /events/:slug/:dataset?format=csv|xlsx|pdf|print
 *
 *  GET /events/:slug/dashboard
 *
 * Datos del «Tablero en Excel» (entradas, órdenes, competidores e ingresos ya
 * normalizados, `shared/eventDashboard.js`); el .xlsx se arma en el navegador.
 *
 * Los juegos de datos devuelven UNA instantánea consistente (`staff_get_event_export_snapshot`):
 * los filtros, columnas y el archivo se arman en el navegador sobre esa foto,
 * así la base hace una sola consulta por descarga. `format` solo se registra
 * en la auditoría. Sin rastro de auditoría no se entregan datos.
 */

export const EXPORT_DATASETS = Object.freeze([
  'participants',
  'records',
  'incidents',
  'sync_conflicts',
  'paper_rejections',
])
const EXPORT_FORMATS = new Set(['csv', 'xlsx', 'pdf', 'print', 'preview'])
const SLUG = /^[a-z0-9][a-z0-9-]{0,119}$/
export const EXPORT_ROW_CAP = 20000

export function createExportRoutes(deps = {}) {
  const router = Router()
  const guard = requirePermission('admin.exports.admin', { prisma: deps.getPrisma?.() })

  // Antes que la ruta genérica: «dashboard» no es un juego de datos del snapshot.
  router.get(
    '/events/:slug/dashboard',
    ...guard,
    staffLimiter,
    eventExportLimiter,
    async (req, res, next) => {
      try {
        const slug = String(req.params.slug ?? '')
        if (!SLUG.test(slug)) throw new HttpError(400, 'Evento inválido.')
        const client = requireSupabaseClient(deps.getSupabaseAdmin?.())
        const loaded = await loadEventDashboardData(client, slug)
        if (!loaded) throw new HttpError(404, 'Evento no encontrado.')

        const data = buildEventDashboardRows(loaded.raw, { now: new Date() })
        const audit = await client.from('domain_audit_logs').insert({
          action: 'event.dashboard_exported',
          entity_type: 'event',
          entity_id: loaded.raw.event.id ?? null,
          actor_type: 'staff',
          actor_id: `${req.auth.user.id}:${req.auth.user.email}`,
          metadata: {
            eventSlug: slug,
            tickets: data.tickets.length,
            orders: data.orders.length,
            competitors: data.competitors.length,
            scans: data.scans.length,
            truncated: loaded.truncated,
            cutoff: data.event.cutoff,
          },
        })
        assertSupabaseResult(audit, 'No se pudo registrar la exportación.')

        res.set('Cache-Control', 'no-store')
        res.json({ ...data, truncated: loaded.truncated })
      } catch (error) {
        next(error)
      }
    },
  )

  router.get(
    '/events/:slug/:dataset',
    ...guard,
    staffLimiter,
    eventExportLimiter,
    async (req, res, next) => {
      try {
        const slug = String(req.params.slug ?? '')
        const dataset = String(req.params.dataset ?? '')
        if (!SLUG.test(slug)) throw new HttpError(400, 'Evento inválido.')
        if (!EXPORT_DATASETS.includes(dataset)) throw new HttpError(400, 'Exportación inválida.')
        const format = EXPORT_FORMATS.has(req.query.format) ? req.query.format : 'preview'

        const client = requireSupabaseClient(deps.getSupabaseAdmin?.())
        const result = await client.rpc('staff_get_event_export_snapshot', {
          p_event_slug: slug,
          p_dataset: dataset,
          p_limit: EXPORT_ROW_CAP,
        })
        if (result.error && (isMissingRelation(result.error) || result.error.code === '42883')) {
          throw new HttpError(503, 'Las exportaciones todavía no están habilitadas en esta base.', {
            code: 'EXPORTS_UNAVAILABLE',
          })
        }
        const snapshot = assertSupabaseResult(result, 'No se pudo leer la exportación.')
        if (!snapshot) throw new HttpError(404, 'Evento no encontrado.')

        const audit = await client.from('domain_audit_logs').insert({
          action: 'event.participants_exported',
          entity_type: 'event',
          entity_id: snapshot.event?.id ?? null,
          actor_type: 'staff',
          actor_id: `${req.auth.user.id}:${req.auth.user.email}`,
          metadata: {
            eventSlug: slug,
            dataset,
            format,
            rows: snapshot.total,
            truncated: Boolean(snapshot.truncated),
            cutoff: snapshot.cutoff,
          },
        })
        assertSupabaseResult(audit, 'No se pudo registrar la exportación.')

        const { id: _eventId, ...event } = snapshot.event ?? {}
        res.set('Cache-Control', 'no-store')
        res.json({ ...snapshot, event })
      } catch (error) {
        next(error)
      }
    },
  )

  return router
}
