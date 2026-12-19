import { Router } from 'express'
import { z } from 'zod'
import { HttpError } from '../lib/errors.js'
import { PUBLIC_CACHE_SECONDS, publicReadCache } from '../lib/http.js'
import { requireSupabaseClient } from '../lib/supabaseRpc.js'
import { validateBody } from '../lib/validate.js'
import { requirePermission } from '../middleware/auth.js'
import { publicReadLimiter, staffLimiter } from '../middleware/rateLimit.js'
import {
  listAdminRecords,
  listPublishedRecords,
  listRecordRevisions,
  proposeRecord,
  proposeRecordsFromSheet,
  publishRecord,
  reviewRecord,
} from '../services/pluRecords.js'
import {
  isMeetSheetPubliclyVisible,
  loadSiteEvent,
  readMeetSheet,
  readMeetSheetMeta,
} from '../services/eventMeetResults.js'

const proposeSchema = z.object({
  sex: z.string().min(1),
  division: z.string().min(1),
  weightClass: z.string().min(1),
  equipment: z.string().min(1),
  lift: z.string().min(1),
  markKg: z.coerce.number().positive(),
  athleteName: z.string().trim().min(1).max(160),
  athleteId: z.string().uuid().optional().nullable(),
  eventId: z.string().uuid().optional().nullable(),
  eventSlug: z.string().trim().max(120).optional().nullable(),
  eventTitle: z.string().trim().max(160).optional().nullable(),
  achievedOn: z.string().trim().max(10).optional().nullable(),
  source: z.string().trim().max(80).optional().nullable(),
  notes: z.string().trim().max(800).optional().nullable(),
})

const reviewSchema = z.object({
  decision: z.enum(['homologate', 'observe', 'reject']),
  notes: z.string().trim().max(800).optional().nullable(),
})

const sheetScanSchema = z.object({
  eventSlug: z.string().trim().min(1).max(120),
})

function actorOf(req) {
  return req.auth?.user?.email || req.auth?.user?.id || null
}

function parseRecordId(value) {
  const id = String(value ?? '').trim()
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    throw new HttpError(400, 'Identificador de récord inválido.')
  }
  return id
}

export function createRecordRoutes(deps) {
  const router = Router()
  const permissionDeps = { prisma: deps.getPrisma?.() ?? deps.prisma }
  const readGuard = requirePermission('admin.results.read', permissionDeps)
  const writeGuard = requirePermission('admin.results.write', permissionDeps)
  const getSupabaseAdmin = deps.getSupabaseAdmin

  router.get('/', publicReadLimiter, async (req, res, next) => {
    try {
      const client = requireSupabaseClient(getSupabaseAdmin())
      const includeHistory = String(req.query?.view ?? '') === 'history'
      const payload = await listPublishedRecords(client, { includeHistory })
      res.set('Cache-Control', publicReadCache(PUBLIC_CACHE_SECONDS.CATALOG))
      res.json(payload)
    } catch (error) {
      next(error)
    }
  })

  router.get('/admin', ...readGuard, staffLimiter, async (_req, res, next) => {
    try {
      const client = requireSupabaseClient(getSupabaseAdmin())
      const records = await listAdminRecords(client)
      res.set('Cache-Control', 'private, no-store')
      res.json({ records })
    } catch (error) {
      next(error)
    }
  })

  router.get('/admin/:recordId/revisions', ...readGuard, staffLimiter, async (req, res, next) => {
    try {
      const client = requireSupabaseClient(getSupabaseAdmin())
      const revisions = await listRecordRevisions(client, parseRecordId(req.params.recordId))
      res.set('Cache-Control', 'private, no-store')
      res.json({ revisions })
    } catch (error) {
      next(error)
    }
  })

  router.post(
    '/admin/from-sheet',
    ...writeGuard,
    staffLimiter,
    validateBody(sheetScanSchema),
    async (req, res, next) => {
      try {
        const client = requireSupabaseClient(getSupabaseAdmin())
        const event = await loadSiteEvent(client, req.validatedBody.eventSlug)
        const sheet = await readMeetSheetMeta(client, event.id)
        const rows = await readMeetSheet(client, event.id)
        if (!isMeetSheetPubliclyVisible(event, sheet, rows.length)) {
          throw new HttpError(404, 'No encontramos ese evento.')
        }
        const dated = await client
          .from('events')
          .select('id, starts_at')
          .eq('id', event.id)
          .maybeSingle()
        const summary = await proposeRecordsFromSheet(
          client,
          { ...event, starts_at: dated?.data?.starts_at ?? null },
          rows,
          actorOf(req),
        )
        res.status(201).json(summary)
      } catch (error) {
        next(error)
      }
    },
  )

  router.post('/', ...writeGuard, staffLimiter, validateBody(proposeSchema), async (req, res, next) => {
    try {
      const client = requireSupabaseClient(getSupabaseAdmin())
      const record = await proposeRecord(client, req.validatedBody, actorOf(req))
      res.status(201).json({ record })
    } catch (error) {
      next(error)
    }
  })

  router.post(
    '/admin/:recordId/review',
    ...writeGuard,
    staffLimiter,
    validateBody(reviewSchema),
    async (req, res, next) => {
      try {
        const client = requireSupabaseClient(getSupabaseAdmin())
        const record = await reviewRecord(
          client,
          parseRecordId(req.params.recordId),
          req.validatedBody,
          actorOf(req),
        )
        res.json({ record })
      } catch (error) {
        next(error)
      }
    },
  )

  router.post('/admin/:recordId/publish', ...writeGuard, staffLimiter, async (req, res, next) => {
    try {
      const client = requireSupabaseClient(getSupabaseAdmin())
      const record = await publishRecord(client, parseRecordId(req.params.recordId), actorOf(req))
      res.json({ record })
    } catch (error) {
      next(error)
    }
  })

  return router
}
