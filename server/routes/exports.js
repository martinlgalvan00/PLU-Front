import { Router } from 'express'
import { z } from 'zod'
import { HttpError } from '../lib/errors.js'
import { PRIMARY_ORGANIZATION_ID } from '../lib/organizations.js'
import {
  assertSupabaseResult,
  isMissingRelation,
  requireSupabaseClient,
} from '../lib/supabaseRpc.js'
import { validateBody } from '../lib/validate.js'
import { requirePermission } from '../middleware/auth.js'
import { eventExportLimiter, staffLimiter } from '../middleware/rateLimit.js'
import {
  loadMembershipsExportData,
  MEMBERSHIPS_EXPORT_ROW_CAP,
} from '../modules/athletes/membershipsExportData.js'
import { loadPeopleExport, peopleExportFields } from '../modules/athletes/peopleExportData.js'
import { MEMBERSHIP_SHIRTS_EXPORT_ACTION } from '../modules/athletes/membershipShirtRepository.js'
import { loadEventDashboardData } from '../modules/events/eventDashboardData.js'
import { buildEventDashboardRows } from '../../shared/eventDashboard.js'
import {
  isPeopleGroup,
  PEOPLE_EXPORT_FORMATS,
  PEOPLE_FIELDS,
  PEOPLE_GROUPABLE_FIELDS,
} from '../../shared/peopleExport.js'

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
const EXPORT_HISTORY_ACTIONS = Object.freeze([
  'memberships.roster_exported',
  'event.participants_exported',
  'event.dashboard_exported',
  'event.door_roster_exported',
  'dashboard.executive_report_exported',
  'people.exported',
  MEMBERSHIP_SHIRTS_EXPORT_ACTION,
])
const peopleSelection = z.object({
  groups: z
    .array(z.string().refine(isPeopleGroup, 'Grupo de personas inválido.'))
    .min(1, 'Elegí a quiénes exportar.')
    .max(20, 'Elegiste demasiados grupos.'),
  match: z.enum(['any', 'all']).default('any'),
})
const peopleExport = peopleSelection.extend({
  fields: z.array(z.enum(PEOPLE_FIELDS)).max(PEOPLE_FIELDS.length).default([]),
  groupBy: z.enum(PEOPLE_GROUPABLE_FIELDS).nullish(),
  format: z.enum(PEOPLE_EXPORT_FORMATS),
})
const SLUG = /^[a-z0-9][a-z0-9-]{0,119}$/
export const EXPORT_ROW_CAP = 20000

function sanitizeExportActor(actorId) {
  const raw = String(actorId ?? '').trim()
  if (!raw) return 'Staff'
  const parts = raw.split(':')
  const candidate = parts.length > 1 ? parts.slice(1).join(':') : raw
  if (candidate.includes('@')) return candidate.split('@')[0]
  return candidate.slice(0, 48)
}

export function createExportRoutes(deps = {}) {
  const router = Router()
  const guard = requirePermission('admin.exports.admin', { prisma: deps.getPrisma?.() })
  const historyGuard = requirePermission(
    ['admin.exports.admin', 'admin.exports.plu_usa'],
    { prisma: deps.getPrisma?.() },
    { mode: 'any' },
  )

  // Historial reciente de exportaciones auditadas (últimas 30).
  router.get('/history', ...historyGuard, staffLimiter, async (_req, res, next) => {
    try {
      const client = requireSupabaseClient(deps.getSupabaseAdmin?.())
      const result = await client
        .from('domain_audit_logs')
        .select('id, action, actor_id, metadata, created_at')
        .in('action', EXPORT_HISTORY_ACTIONS)
        .order('created_at', { ascending: false })
        .limit(30)

      const rows = assertSupabaseResult(result, 'No se pudo leer el historial de exportaciones.') ?? []
      res.set('Cache-Control', 'no-store')
      res.json({
        entries: rows.map((row) => ({
          id: row.id,
          action: row.action,
          actor: sanitizeExportActor(row.actor_id),
          createdAt: row.created_at,
          format: row.metadata?.format ?? null,
          rows: row.metadata?.rows ?? null,
          dataset: row.metadata?.dataset ?? null,
          eventSlug: row.metadata?.eventSlug ?? null,
          period: row.metadata?.period ?? null,
          truncated: Boolean(row.metadata?.truncated),
        })),
      })
    } catch (error) {
      next(error)
    }
  })

  // Registro auditado de descarga del Reporte Ejecutivo en PDF.
  router.post('/executive-report/audit', ...guard, staffLimiter, async (req, res, next) => {
    try {
      const client = requireSupabaseClient(deps.getSupabaseAdmin?.())
      const period = ['7d', '30d', 'season', 'all'].includes(req.body?.period)
        ? req.body.period
        : '30d'
      const audit = await client.from('domain_audit_logs').insert({
        action: 'dashboard.executive_report_exported',
        entity_type: 'organization',
        entity_id: PRIMARY_ORGANIZATION_ID,
        actor_type: 'staff',
        actor_id: `${req.auth.user.id}:${req.auth.user.email}`,
        metadata: {
          format: 'pdf',
          period,
        },
      })
      assertSupabaseResult(audit, 'No se pudo registrar la exportación.')
      res.status(204).end()
    } catch (error) {
      next(error)
    }
  })

  // Padrón completo de afiliados (sin el tope de 400 del snapshot del panel).
  // El navegador arma el PDF con `shared/affiliatesPdf.js` sobre esta foto;
  // queda auditado y sin caché porque incluye DNI, email y teléfono.
  router.get('/memberships', ...guard, staffLimiter, eventExportLimiter, async (req, res, next) => {
    try {
      const format = EXPORT_FORMATS.has(req.query.format) ? req.query.format : 'pdf'
      const client = requireSupabaseClient(deps.getSupabaseAdmin?.())
      const dataset = await loadMembershipsExportData(client, {
        organizationId: PRIMARY_ORGANIZATION_ID,
        limit: MEMBERSHIPS_EXPORT_ROW_CAP,
      })

      const audit = await client.from('domain_audit_logs').insert({
        action: 'memberships.roster_exported',
        entity_type: 'organization',
        entity_id: PRIMARY_ORGANIZATION_ID,
        actor_type: 'staff',
        actor_id: `${req.auth.user.id}:${req.auth.user.email}`,
        metadata: {
          format,
          rows: dataset.total,
          truncated: Boolean(dataset.truncated),
          cutoff: dataset.cutoff,
        },
      })
      assertSupabaseResult(audit, 'No se pudo registrar la exportación.')

      res.set('Cache-Control', 'no-store')
      res.json(dataset)
    } catch (error) {
      next(error)
    }
  })

  // Cuántas personas entran en la selección. No devuelve datos personales, así
  // que no se audita: la pantalla lo pide en cada cambio.
  router.post(
    '/people/count',
    ...guard,
    staffLimiter,
    validateBody(peopleSelection),
    async (req, res, next) => {
      try {
        const client = requireSupabaseClient(deps.getSupabaseAdmin?.())
        const { total, summary } = await loadPeopleExport(client, req.validatedBody)
        res.set('Cache-Control', 'no-store')
        res.json({ total, summary })
      } catch (error) {
        next(error)
      }
    },
  )

  // Exportador a medida: solo salen los campos pedidos. El archivo se arma en
  // el navegador; sin rastro de auditoría no se entregan datos.
  router.post(
    '/people',
    ...guard,
    staffLimiter,
    eventExportLimiter,
    validateBody(peopleExport),
    async (req, res, next) => {
      try {
        const { groups, match, format, groupBy } = req.validatedBody
        const emailsOnly = format === 'emails'
        const fields = emailsOnly
          ? ['email']
          : peopleExportFields(req.validatedBody.fields, groupBy)
        const client = requireSupabaseClient(deps.getSupabaseAdmin?.())
        const dataset = await loadPeopleExport(client, {
          groups,
          match,
          fields,
          deliverableOnly: emailsOnly,
        })
        const audit = await client.from('domain_audit_logs').insert({
          action: 'people.exported',
          entity_type: 'organization',
          entity_id: PRIMARY_ORGANIZATION_ID,
          actor_type: 'staff',
          actor_id: `${req.auth.user.id}:${req.auth.user.email}`,
          metadata: { format, rows: dataset.total, groups, match, fields },
        })
        assertSupabaseResult(audit, 'No se pudo registrar la exportación.')

        res.set('Cache-Control', 'no-store')
        res.json(dataset)
      } catch (error) {
        next(error)
      }
    },
  )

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
