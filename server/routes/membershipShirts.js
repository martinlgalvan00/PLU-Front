import { z } from 'zod'
import { hasPermission } from '../../src/lib/permissions.js'
import { HttpError } from '../lib/errors.js'
import { validateBody } from '../lib/validate.js'
import { requirePermission } from '../middleware/auth.js'
import {
  athleteWriteLimiter,
  eventExportLimiter,
  publicReadLimiter,
  staffLimiter,
} from '../middleware/rateLimit.js'
import { createMembershipShirtRepository } from '../modules/athletes/membershipShirtRepository.js'
import {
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
  { client, athlete, prisma, writeGuard, actorLabel },
) {
  const repo = () => createMembershipShirtRepository(client())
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
      const roster = await repo().list(scopeFromQuery(req.query))
      if (!roster) {
        return { available: false, season: null, seasons: [], rows: [], total: 0, truncated: false }
      }
      // El nombre alcanza para entregar. DNI y gimnasio son de la ficha del
      // atleta, igual que en el resto del panel.
      const rows = hasPermission(req.auth.user, 'admin.athletes.read')
        ? roster.rows
        : roster.rows.map((row) => ({ ...row, documentId: null, gym: null }))
      return { available: true, ...roster, rows }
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
