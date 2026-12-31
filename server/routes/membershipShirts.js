import { z } from 'zod'
import { hasPermission } from '../../src/lib/permissions.js'
import { HttpError } from '../lib/errors.js'
import { logger } from '../lib/logger.js'
import { validateBody } from '../lib/validate.js'
import { requirePermission } from '../middleware/auth.js'
import {
  athleteWriteLimiter,
  eventExportLimiter,
  publicReadLimiter,
  staffLimiter,
} from '../middleware/rateLimit.js'
import { createMembershipShirtMailer } from '../modules/athletes/membershipShirtMailer.js'
import {
  createMembershipShirtRepository,
  membershipShirtsUnavailable,
} from '../modules/athletes/membershipShirtRepository.js'
import {
  MEMBERSHIP_SHIRT_ERRORS,
  MEMBERSHIP_SHIRT_SEASON_MAX,
  MEMBERSHIP_SHIRTS_ALL_SEASONS,
  MEMBERSHIP_SHIRT_SIZES,
} from '../../shared/membershipShirt.js'

/**
 * Remera sin cargo para afiliados. Se monta dentro de `/api/athletes` y reusa
 * su sesión de atleta, sus guards y el formato de actor.
 */

const seasonSchema = z
  .string()
  .trim()
  .min(1, 'Temporada inválida.')
  .max(MEMBERSHIP_SHIRT_SEASON_MAX, 'Temporada inválida.')
  // Postgres rechaza el byte nulo en un texto.
  .refine((season) => !season.includes('\u0000'), 'Temporada inválida.')
const sizeSchema = z.enum(MEMBERSHIP_SHIRT_SIZES, { error: 'Elegí un talle válido.' })
const sizeBody = z.object({ season: seasonSchema, size: sizeSchema })
const deliveryBody = z
  .object({ delivered: z.boolean(), size: sizeSchema.optional() })
  .refine((body) => !body.delivered || Boolean(body.size), {
    message: 'Falta el talle que se entrega.',
    path: ['size'],
  })

const remindersBody = z.object({
  season: seasonSchema.optional(),
  athleteId: z.string().uuid('Atleta inválido.').optional(),
})
// La función corta a los 60 segundos: el panel pide tandas hasta terminar.
const REMINDER_BATCH = 30
const REMINDER_DEADLINE_MS = 20_000
const REMINDER_COUNT_CAP = 200

function parseParam(schema, value, message) {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, message)
  return parsed.data
}

/** Una temporada, todas juntas (`scope=all`) o, sin nada, la que elige la base. */
function scopeFromQuery(query, { required = false } = {}) {
  if (query.scope !== undefined) {
    if (query.scope !== MEMBERSHIP_SHIRTS_ALL_SEASONS || query.season !== undefined) {
      throw new HttpError(400, 'Temporada inválida.')
    }
    return { season: null, allSeasons: true }
  }
  if (query.season === undefined && !required) return { season: null, allSeasons: false }
  return {
    season: parseParam(seasonSchema, query.season, 'Temporada inválida.'),
    allSeasons: false,
  }
}

/** Lo que ve el afiliado: sin identificadores internos. */
function toAthleteShirt({ season, scheduled, size, deliveredAt }) {
  return {
    season,
    scheduled: Boolean(scheduled),
    size: size ?? null,
    deliveredAt: deliveredAt ?? null,
  }
}

const handle = (fn) => async (req, res, next) => {
  try {
    const body = await fn(req)
    res.set('Cache-Control', 'private, no-store')
    res.json(body)
  } catch (error) {
    next(error)
  }
}

export function registerMembershipShirtRoutes(
  router,
  { client, athlete, prisma, writeGuard, actorLabel, env = process.env, brevo = null },
) {
  const repo = () => createMembershipShirtRepository(client())
  const mailer = () => createMembershipShirtMailer({ client: client(), env, brevo })
  const readGuard = requirePermission('admin.memberships.read', { prisma })
  const exportGuard = requirePermission(['admin.memberships.read', 'admin.exports.admin'], {
    prisma,
  })

  router.get(
    '/me/membership-shirts',
    publicReadLimiter,
    handle(async (req) => {
      const { athleteId } = await athlete(req)
      const shirts = await repo().listForAthlete(athleteId)
      return { available: shirts !== null, shirts: (shirts ?? []).map(toAthleteShirt) }
    }),
  )

  router.put(
    '/me/membership-shirts',
    athleteWriteLimiter,
    validateBody(sizeBody),
    handle(async (req) => {
      const { athleteId } = await athlete(req)
      const shirt = await repo().setSize({
        ...req.validatedBody,
        athleteId,
        actorType: 'athlete',
        actor: String(athleteId),
      })
      return { shirt: toAthleteShirt(shirt) }
    }),
  )

  router.get(
    '/admin/membership-shirts',
    ...readGuard,
    staffLimiter,
    handle(async (req) => {
      const scope = scopeFromQuery(req.query)
      const [reminders, roster] = await Promise.all([
        // Los avisos son un agregado: si fallan, el padrón se muestra igual.
        repo()
          .listReminderStatus()
          .catch(() => null),
        repo().list(scope),
      ])
      if (!roster) {
        return { available: false, season: null, seasons: [], rows: [], total: 0, truncated: false }
      }
      // El nombre alcanza para entregar. DNI y gimnasio son de la ficha del
      // atleta, igual que en el resto del panel.
      const rows = hasPermission(req.auth.user, 'admin.athletes.read')
        ? roster.rows
        : roster.rows.map((row) => ({ ...row, documentId: null, gym: null }))
      return {
        available: true,
        ...roster,
        rows,
        reminders: {
          available: Array.isArray(reminders) && mailer().configured,
          automatic: env.MEMBERSHIP_SHIRT_NOTICE_JOB_ENABLED === 'true',
          rows: Array.isArray(reminders) ? reminders : [],
        },
      }
    }),
  )

  router.post(
    '/admin/membership-shirts/reminders',
    ...writeGuard,
    staffLimiter,
    validateBody(remindersBody),
    handle(async (req) => {
      const target = { ...req.validatedBody, manual: true }
      const sender = mailer()
      if (!sender.configured) {
        throw new HttpError(503, 'El envío de mails no está configurado.', {
          code: MEMBERSHIP_SHIRT_ERRORS.MAIL_UNAVAILABLE,
        })
      }
      const result = await sender.sendBatch({
        ...target,
        limit: REMINDER_BATCH,
        deadlineMs: REMINDER_DEADLINE_MS,
      })
      if (!result) throw membershipShirtsUnavailable()
      const { sent, failed } = result
      if (result.processed > 0) {
        // Los mails ya salieron y cada uno quedó en el outbox: un error acá
        // haría creer que no se enviaron.
        await repo()
          .auditReminders({ ...target, actor: actorLabel(req), sent, failed })
          .catch((err) => logger.warn('membership_shirt.reminders_not_audited', { err }))
      }
      const left = await repo().listReminders({ ...target, limit: REMINDER_COUNT_CAP })
      return { sent, failed, remaining: left?.length ?? 0 }
    }),
  )

  router.get(
    '/admin/membership-shirts/export',
    ...exportGuard,
    staffLimiter,
    eventExportLimiter,
    handle((req) =>
      repo().exportRoster({
        ...scopeFromQuery(req.query, { required: true }),
        actor: actorLabel(req),
      }),
    ),
  )

  router.put(
    '/admin/membership-shirts/athletes/:athleteId',
    ...writeGuard,
    staffLimiter,
    validateBody(sizeBody),
    handle(async (req) => ({
      shirt: await repo().setSize({
        ...req.validatedBody,
        athleteId: parseParam(z.string().uuid(), req.params.athleteId, 'Atleta inválido.'),
        actorType: 'staff',
        actor: actorLabel(req),
      }),
    })),
  )

  router.put(
    '/admin/membership-shirts/:shirtId/delivery',
    ...writeGuard,
    staffLimiter,
    validateBody(deliveryBody),
    handle(async (req) => ({
      shirt: await repo().setDelivery({
        ...req.validatedBody,
        shirtId: parseParam(z.string().uuid(), req.params.shirtId, 'Remera inválida.'),
        actor: actorLabel(req),
      }),
    })),
  )
}
