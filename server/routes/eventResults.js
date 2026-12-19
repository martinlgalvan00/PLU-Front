import { z } from 'zod'
import { computeMeetAnalytics } from '../../shared/meetAnalytics.js'
import { summarizePublishedCompetition } from '../../shared/publishedMeetCompetition.js'
import { toPublicMeetSheet } from '../../shared/publicMeetSheet.js'
import { HttpError } from '../lib/errors.js'
import { assertEventAccess } from '../lib/eventScope.js'
import { PUBLIC_CACHE_SECONDS, publicReadCache } from '../lib/http.js'
import { assertSupabaseResult, requireSupabaseClient } from '../lib/supabaseRpc.js'
import { validateBody } from '../lib/validate.js'
import { requirePermission } from '../middleware/auth.js'
import { publicReadLimiter, staffLimiter } from '../middleware/rateLimit.js'
import {
  isMeetSheetPubliclyVisible,
  listPublishedMeetSlugs,
  loadSiteEvent,
  matchAthleteGyms,
  publishMeetSheet,
  readMeetSheet,
  readMeetSheetMeta,
  replaceMeetSheet,
  staffMeetResultRows,
  unpublishMeetSheet,
} from '../services/eventMeetResults.js'
import { awardsForRows, parseLiftingCastCsv } from '../services/liftingResultImport.js'
import {
  fetchOpenPowerliftingEntries,
  listArgentinaPluMeets,
  suggestOpenPowerliftingMeet,
} from '../services/openPowerliftingMeets.js'

const importSchema = z.object({
  csv: z.string().min(1, 'Falta el archivo.').max(700_000, 'El archivo supera el tamaño permitido.'),
  apply: z.boolean().optional(),
})

const openPowerliftingImportSchema = z.object({
  meetId: z.string().trim().regex(/^\d{3,6}$/, 'El meet de OpenPowerlifting no es válido.'),
  apply: z.boolean().optional(),
})

function parsePublicSlug(value) {
  const slug = String(value ?? '').trim()
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new HttpError(400, 'Slug de evento inválido.')
  }
  return slug
}

function actorOf(req) {
  return req.auth?.user?.email || req.auth?.user?.id || null
}

function sheetPayload(rows, { preview = false, imported = 0, errors = [], sheet } = {}) {
  return {
    preview,
    imported,
    errors,
    sheet,
    rows: staffMeetResultRows(rows),
    awards: awardsForRows(rows),
    analytics: computeMeetAnalytics(rows),
  }
}

async function auditMeetResults(client, req, event, action, metadata = {}) {
  const audit = await client.from('domain_audit_logs').insert({
    action,
    entity_type: 'event',
    entity_id: event.id,
    actor_type: 'staff',
    actor_id: req.auth?.user ? `${req.auth.user.id}:${req.auth.user.email}` : actorOf(req),
    metadata: { eventSlug: event.slug, ...metadata },
  })
  assertSupabaseResult(audit, 'No se pudo registrar el cambio de la planilla.')
}

export function registerEventResultRoutes(router, { prisma, getSupabaseAdmin }) {
  const readGuard = requirePermission('admin.results.read', { prisma })
  const writeGuard = requirePermission('admin.results.write', { prisma })

  async function importParsedSheet(req, res, event, client, parsed, auditMeta) {
    const matched = await matchAthleteGyms(client, parsed.rows)
    if (!req.validatedBody.apply) {
      const sheet = await readMeetSheetMeta(client, event.id)
      res.json(sheetPayload(matched, { preview: true, errors: parsed.errors, sheet }))
      return
    }
    if (!matched.length) {
      throw new HttpError(400, 'No hay filas válidas para guardar.')
    }
    const imported = await replaceMeetSheet(client, event.id, matched, actorOf(req))
    await auditMeetResults(client, req, event, 'meet_results.imported', { imported, ...auditMeta })
    const sheet = await readMeetSheetMeta(client, event.id)
    res.json(sheetPayload(matched, { imported, errors: parsed.errors, sheet }))
  }

  router.get('/results/published', publicReadLimiter, async (_req, res, next) => {
    try {
      const client = requireSupabaseClient(getSupabaseAdmin())
      const slugs = await listPublishedMeetSlugs(client)
      res.set('Cache-Control', publicReadCache(PUBLIC_CACHE_SECONDS.CATALOG))
      res.json({ slugs })
    } catch (error) {
      next(error)
    }
  })

  router.get('/results/competition', ...readGuard, staffLimiter, async (_req, res, next) => {
    try {
      const client = requireSupabaseClient(getSupabaseAdmin())
      const slugs = await listPublishedMeetSlugs(client)
      const meets = []
      for (const slug of slugs) {
        const event = await loadSiteEvent(client, slug)
        const [rows, sheet] = await Promise.all([
          readMeetSheet(client, event.id),
          readMeetSheetMeta(client, event.id),
        ])
        if (!isMeetSheetPubliclyVisible(event, sheet, rows.length)) continue
        const analytics = computeMeetAnalytics(rows)
        meets.push({
          slug: event.slug,
          title: event.title,
          status: 'published',
          athletes: analytics.counts?.lifters ?? rows.length,
          bestCoefficient: analytics.bestCoefficient,
        })
      }
      res.set('Cache-Control', 'private, no-store')
      res.json(summarizePublishedCompetition(meets))
    } catch (error) {
      next(error)
    }
  })

  router.get('/:eventSlug/results/public', publicReadLimiter, async (req, res, next) => {
    try {
      const slug = parsePublicSlug(req.params.eventSlug)
      const client = requireSupabaseClient(getSupabaseAdmin())
      const event = await loadSiteEvent(client, slug)
      const sheet = await readMeetSheetMeta(client, event.id)
      const rows = await readMeetSheet(client, event.id)
      if (!isMeetSheetPubliclyVisible(event, sheet, rows.length)) {
        res.set('Cache-Control', 'no-store')
        throw new HttpError(404, 'No encontramos esa planilla.')
      }
      res.set('Cache-Control', publicReadCache(PUBLIC_CACHE_SECONDS.CATALOG))
      res.json(toPublicMeetSheet({ title: event.title, rows }))
    } catch (error) {
      next(error)
    }
  })

  router.get('/:eventSlug/results/opl-meets', ...readGuard, staffLimiter, async (req, res, next) => {
    try {
      const slug = parsePublicSlug(req.params.eventSlug)
      const client = requireSupabaseClient(getSupabaseAdmin())
      const event = await loadSiteEvent(client, slug)
      assertEventAccess(req, { eventId: event.id, slug: event.slug })
      const meets = await listArgentinaPluMeets()
      res.set('Cache-Control', 'private, no-store')
      res.json({
        meets,
        suggestedMeetId: suggestOpenPowerliftingMeet(meets, event.starts_at),
      })
    } catch (error) {
      next(error)
    }
  })

  router.get('/:eventSlug/results', ...readGuard, staffLimiter, async (req, res, next) => {
    try {
      const slug = parsePublicSlug(req.params.eventSlug)
      const client = requireSupabaseClient(getSupabaseAdmin())
      const event = await loadSiteEvent(client, slug)
      assertEventAccess(req, { eventId: event.id, slug: event.slug })
      const [rows, sheet] = await Promise.all([
        readMeetSheet(client, event.id),
        readMeetSheetMeta(client, event.id),
      ])
      res.json(sheetPayload(rows, { sheet }))
    } catch (error) {
      next(error)
    }
  })

  router.post(
    '/:eventSlug/results/import',
    ...writeGuard,
    staffLimiter,
    validateBody(importSchema),
    async (req, res, next) => {
      try {
        const slug = parsePublicSlug(req.params.eventSlug)
        const client = requireSupabaseClient(getSupabaseAdmin())
        const event = await loadSiteEvent(client, slug)
        assertEventAccess(req, { eventId: event.id, slug: event.slug })
        const parsed = parseLiftingCastCsv(req.validatedBody.csv)
        await importParsedSheet(req, res, event, client, parsed, { source: 'liftingcast' })
      } catch (error) {
        next(error)
      }
    },
  )

  router.post(
    '/:eventSlug/results/import-opl',
    ...writeGuard,
    staffLimiter,
    validateBody(openPowerliftingImportSchema),
    async (req, res, next) => {
      try {
        const slug = parsePublicSlug(req.params.eventSlug)
        const client = requireSupabaseClient(getSupabaseAdmin())
        const event = await loadSiteEvent(client, slug)
        assertEventAccess(req, { eventId: event.id, slug: event.slug })
        const csv = await fetchOpenPowerliftingEntries(req.validatedBody.meetId)
        const parsed = parseLiftingCastCsv(csv)
        await importParsedSheet(req, res, event, client, parsed, {
          source: 'openpowerlifting',
          meetId: req.validatedBody.meetId,
        })
      } catch (error) {
        next(error)
      }
    },
  )

  router.post('/:eventSlug/results/publish', ...writeGuard, staffLimiter, async (req, res, next) => {
    try {
      const slug = parsePublicSlug(req.params.eventSlug)
      const client = requireSupabaseClient(getSupabaseAdmin())
      const event = await loadSiteEvent(client, slug)
      assertEventAccess(req, { eventId: event.id, slug: event.slug })
      await publishMeetSheet(client, event.id, actorOf(req))
      await auditMeetResults(client, req, event, 'meet_results.published')
      const [rows, sheet] = await Promise.all([
        readMeetSheet(client, event.id),
        readMeetSheetMeta(client, event.id),
      ])
      res.json(sheetPayload(rows, { sheet }))
    } catch (error) {
      next(error)
    }
  })

  router.post(
    '/:eventSlug/results/unpublish',
    ...writeGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const slug = parsePublicSlug(req.params.eventSlug)
        const client = requireSupabaseClient(getSupabaseAdmin())
        const event = await loadSiteEvent(client, slug)
        assertEventAccess(req, { eventId: event.id, slug: event.slug })
        await unpublishMeetSheet(client, event.id, actorOf(req))
        await auditMeetResults(client, req, event, 'meet_results.unpublished')
        const [rows, sheet] = await Promise.all([
          readMeetSheet(client, event.id),
          readMeetSheetMeta(client, event.id),
        ])
        res.json(sheetPayload(rows, { sheet }))
      } catch (error) {
        next(error)
      }
    },
  )
}
