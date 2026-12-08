import { Router } from 'express'
import { z } from 'zod'
import { HttpError } from '../lib/errors.js'
import { getDocumentSigner } from '../lib/documentSigning.js'
import { resolveDeploymentAppUrl } from '../lib/deploymentEnvironment.js'
import { validateBody } from '../lib/validate.js'
import { requirePermission } from '../middleware/auth.js'
import {
  athleteWriteLimiter,
  documentVerifyLimiter,
  publicReadLimiter,
  staffLimiter,
} from '../middleware/rateLimit.js'
import { requireAthleteSession } from '../services/athleteSessionService.js'
import { isMembershipCurrent } from '../../src/services/membershipService.js'
import { membershipCertificateNow } from '../modules/athletes/membershipCertificate.js'
import {
  ATHLETE_EVENT_KINDS,
  buildContingencyListSnapshot,
  buildEventDocumentSnapshot,
  buildMembershipSnapshot,
  contingencyListReference,
  currentSubjectState,
  eventDocumentEligibility,
  normalizeListPartition,
  normalizeVerificationCode,
  ownerDocumentView,
  prepareOfficialDocument,
  publicVerificationView,
  subjectKeyFor,
  verifyStoredDocument,
} from '../modules/documents/officialDocuments.js'
import { createSupabaseOfficialDocumentRepository } from '../modules/documents/supabaseOfficialDocumentRepository.js'

/**
 * Documentos oficiales verificables (ver `docs/OFFICIAL_DOCUMENTS.md`).
 *
 *  GET  /keys                    claves públicas Ed25519 (público)
 *  GET  /verify/:code            verificación pública, sin PII (público)
 *  GET  /me                      qué puede emitir el atleta y qué ya tiene
 *  POST /me                      emite (o devuelve el ya emitido)
 *  GET  /admin/events/:slug      documentos de un evento (panel)
 *  POST /admin/:id/revoke        revoca con motivo (panel)
 *  POST /admin/events/:slug/contingency-lists   registra un listado impreso
 */

const SLUG = /^[a-z0-9][a-z0-9-]{0,119}$/
const UUID = z.string().uuid()

const issueSchema = z
  .object({
    kind: z.enum([...ATHLETE_EVENT_KINDS, 'membership_certificate']),
    registrationId: UUID.optional(),
  })
  .strict()
  .refine((body) => body.kind === 'membership_certificate' || Boolean(body.registrationId), {
    message: 'Falta la inscripción.',
  })

const revokeSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict()

const listSchema = z
  .object({
    partition: z
      .object({ from: z.string().max(1).optional(), to: z.string().max(1).optional() })
      .strict()
      .optional(),
    rowCount: z.number().int().min(0).max(100000),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    cutoffAt: z.string().datetime({ offset: true }),
  })
  .strict()

function parseSlug(value) {
  const slug = String(value ?? '')
  if (!SLUG.test(slug)) throw new HttpError(400, 'Evento inválido.')
  return slug
}

/** Fecha calendario de Argentina: la vigencia de la afiliación se cuenta en días locales. */
function todayInBuenosAires(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function staffActor(req) {
  return `staff:${req.auth.user.id}`
}

export function createDocumentRoutes(deps = {}) {
  const router = Router()
  const env = deps.env ?? process.env
  const appUrl = (resolveDeploymentAppUrl(env) || env.VITE_APP_URL || '').replace(/\/$/, '')
  const signer = () => deps.signer ?? getDocumentSigner()
  const repo = () =>
    deps.documentRepository ?? createSupabaseOfficialDocumentRepository(deps.getSupabaseAdmin?.())
  const athlete = (req) =>
    deps.requireAthlete
      ? deps.requireAthlete(req)
      : requireAthleteSession({ client: deps.getSupabaseAdmin?.(), req })

  const permissionDeps = { prisma: deps.getPrisma?.() }
  const readGuard = requirePermission('admin.registrations.read', permissionDeps)
  const writeGuard = requirePermission('admin.registrations.write', permissionDeps)
  // El listado de contingencia lo baja quien opera la puerta o quien ve el padrón.
  const listGuard = requirePermission(
    ['admin.registrations.read', 'admin.checkin.execute'],
    permissionDeps,
    { mode: 'any' },
  )

  router.get('/keys', publicReadLimiter, (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300')
    res.json({ keys: signer().publicKeys() })
  })

  router.get('/verify/:code', documentVerifyLimiter, async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store')
      const code = normalizeVerificationCode(req.params.code)
      if (!code) {
        res.status(404).json({ status: 'not_found' })
        return
      }
      const document = await repo().findByCode(code)
      if (!document) {
        res.status(404).json({ status: 'not_found' })
        return
      }
      const signature = verifyStoredDocument(signer(), document)
      let registration = null
      let membership = null
      if (document.registration_id) registration = await repo().findRegistration(document.registration_id)
      if (document.kind === 'membership_certificate') {
        const membershipId = document.subject_key.replace(/^membership:/, '')
        membership = UUID.safeParse(membershipId).success ? await repo().findMembership(membershipId) : null
      }
      const subjectState =
        document.kind === 'accreditation_certificate' || document.kind === 'participation_certificate'
          ? registration
            ? 'unchanged'
            : 'missing'
          : currentSubjectState({ kind: document.kind, registration, membership })
      res.json(publicVerificationView({ document, signature, subjectState }))
    } catch (error) {
      next(error)
    }
  })

  /** Estado de documentos del atleta: inscripciones con lo que puede emitir. */
  router.get('/me', athleteWriteLimiter, async (req, res, next) => {
    try {
      const auth = await athlete(req)
      const registrations = await repo().listAthleteRegistrations(auth.athleteId)
      const events = await repo().listEventsByIds([...new Set(registrations.map((row) => row.event_id))])
      const eventById = new Map(events.map((event) => [event.id, event]))
      const checkIns = await repo().firstCheckIns(registrations.map((row) => row.id))
      const issued = await repo().listForAthlete(auth.athleteId)
      const memberships = await repo().findCurrentMembership(auth.athleteId)
      const today = membershipCertificateNow(todayInBuenosAires())
      const now = new Date()
      res.set('Cache-Control', 'private, no-store')
      res.json({
        membership: {
          eligible: memberships.some((row) => isMembershipCurrent({
            status: row.status,
            startDate: row.start_date,
            expirationDate: row.expiration_date,
          }, today)),
        },
        events: registrations
          .filter((row) => eventById.has(row.event_id))
          .map((registration) => {
            const event = eventById.get(registration.event_id)
            return {
              registrationId: registration.id,
              event: {
                slug: event.slug,
                title: event.title,
                startsAt: event.starts_at,
                endsAt: event.ends_at,
              },
              status: registration.status,
              eligibility: eventDocumentEligibility({
                registration,
                event,
                checkIn: checkIns.get(registration.id) ?? null,
                now,
              }),
            }
          })
          .sort((a, b) => String(b.event.startsAt).localeCompare(String(a.event.startsAt))),
        documents: issued.map((document) => ownerDocumentView(document, { appUrl })),
      })
    } catch (error) {
      next(error)
    }
  })

  router.post('/me', athleteWriteLimiter, validateBody(issueSchema), async (req, res, next) => {
    try {
      const auth = await athlete(req)
      const { kind, registrationId } = req.validatedBody
      const person = await repo().findAthlete(auth.athleteId)
      if (!person) throw new HttpError(404, 'Atleta no encontrado.')
      let row

      if (kind === 'membership_certificate') {
        const today = membershipCertificateNow(todayInBuenosAires())
        const current = (await repo().findCurrentMembership(auth.athleteId))
          .filter((membership) =>
            isMembershipCurrent(
              {
                status: membership.status,
                startDate: membership.start_date,
                expirationDate: membership.expiration_date,
              },
              today,
            ),
          )
          .sort((a, b) => String(b.expiration_date).localeCompare(String(a.expiration_date)))[0]
        if (!current) {
          throw new HttpError(409, 'La constancia se emite solo con una afiliación vigente.', {
            code: 'MEMBERSHIP_NOT_CURRENT',
          })
        }
        row = prepareOfficialDocument({
          signer: signer(),
          kind,
          subjectKey: subjectKeyFor({ kind, membershipId: current.id }),
          athleteId: auth.athleteId,
          snapshot: buildMembershipSnapshot({ athlete: person, membership: current }),
          issuedBy: `athlete:${auth.athleteId}`,
        })
      } else {
        const registration = await repo().findRegistration(registrationId)
        // Otra persona o inexistente: el mismo 404, sin confirmar que existe.
        if (!registration || registration.athlete_id !== auth.athleteId) {
          throw new HttpError(404, 'Inscripción no encontrada.')
        }
        const [event] = await repo().listEventsByIds([registration.event_id])
        if (!event) throw new HttpError(404, 'Evento no encontrado.')
        const checkIn = (await repo().firstCheckIns([registration.id])).get(registration.id) ?? null
        const eligibility = eventDocumentEligibility({ registration, event, checkIn })[kind]
        if (!eligibility.ok) {
          throw new HttpError(409, 'Este documento todavía no se puede emitir.', {
            code: `DOCUMENT_${eligibility.reason.toUpperCase()}`,
          })
        }
        row = prepareOfficialDocument({
          signer: signer(),
          kind,
          subjectKey: subjectKeyFor({ kind, registrationId: registration.id }),
          eventId: event.id,
          registrationId: registration.id,
          athleteId: auth.athleteId,
          snapshot: buildEventDocumentSnapshot({ kind, event, registration, athlete: person, checkIn }),
          issuedBy: `athlete:${auth.athleteId}`,
        })
      }

      const { reused, document } = await repo().issue(row, 'reuse')
      if (!reused) {
        await repo().audit({
          action: 'official_document.issued',
          entityId: document.id,
          actorType: 'athlete',
          actorId: auth.athleteId,
          metadata: { kind, serial: document.serial, keyId: document.key_id },
        })
      }
      res.set('Cache-Control', 'private, no-store')
      res.status(reused ? 200 : 201).json({ reused, document: ownerDocumentView(document, { appUrl }) })
    } catch (error) {
      next(error)
    }
  })

  router.get('/admin/events/:slug', ...readGuard, staffLimiter, async (req, res, next) => {
    try {
      const event = await repo().findEventBySlug(parseSlug(req.params.slug))
      if (!event) throw new HttpError(404, 'Evento no encontrado.')
      const documents = await repo().listForEvent(event.id)
      res.set('Cache-Control', 'no-store')
      res.json({
        event: { slug: event.slug, title: event.title },
        documents: documents.map((document) => ({
          ...ownerDocumentView(document, { appUrl }),
          signedToken: undefined,
          holder: document.snapshot?.holder?.fullName ?? null,
          revokedBy: document.revoked_by ?? null,
          issuedBy: document.issued_by,
        })),
      })
    } catch (error) {
      next(error)
    }
  })

  router.post(
    '/admin/:id/revoke',
    ...writeGuard,
    staffLimiter,
    validateBody(revokeSchema),
    async (req, res, next) => {
      try {
        const id = UUID.safeParse(req.params.id)
        if (!id.success) throw new HttpError(400, 'Documento inválido.')
        const current = await repo().findById(id.data)
        if (!current) throw new HttpError(404, 'Documento no encontrado.')
        if (current.revoked_at) {
          throw new HttpError(409, 'El documento ya estaba revocado.', { code: 'DOCUMENT_ALREADY_REVOKED' })
        }
        const revoked = await repo().revoke(id.data, {
          reason: req.validatedBody.reason,
          actor: staffActor(req),
        })
        if (!revoked) {
          throw new HttpError(409, 'El documento ya estaba revocado.', { code: 'DOCUMENT_ALREADY_REVOKED' })
        }
        await repo().audit({
          action: 'official_document.revoked',
          entityId: id.data,
          actorType: 'staff',
          actorId: `${req.auth.user.id}:${req.auth.user.email}`,
          metadata: { kind: revoked.kind, serial: revoked.serial, reason: req.validatedBody.reason },
        })
        res.json({ document: ownerDocumentView(revoked, { appUrl }) })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Registra un listado de contingencia ANTES de imprimirlo: le da número,
   * versión y código de verificación, y deja reemplazado el anterior de la
   * misma partición (una sola copia operativa por partición). El listado en
   * sí se arma en el navegador; acá solo viaja su huella.
   */
  router.post(
    '/admin/events/:slug/contingency-lists',
    ...listGuard,
    staffLimiter,
    validateBody(listSchema),
    async (req, res, next) => {
      try {
        const event = await repo().findEventBySlug(parseSlug(req.params.slug))
        if (!event) throw new HttpError(404, 'Evento no encontrado.')
        const partition = normalizeListPartition(req.validatedBody.partition)
        if (!partition) throw new HttpError(400, 'Rango de iniciales inválido.')
        const kind = 'contingency_list'
        const subjectKey = subjectKeyFor({ kind, eventId: event.id, partitionKey: partition.key })
        const active = await repo().findActive(kind, subjectKey)
        const version = (active?.version ?? 0) + 1
        const snapshot = {
          ...buildContingencyListSnapshot({
            event,
            partition,
            rowCount: req.validatedBody.rowCount,
            digest: req.validatedBody.digest,
            cutoffAt: req.validatedBody.cutoffAt,
          }),
          reference: contingencyListReference({
            eventSlug: event.slug,
            partitionKey: partition.key,
            version,
          }),
        }
        const row = prepareOfficialDocument({
          signer: signer(),
          kind,
          subjectKey,
          version,
          eventId: event.id,
          snapshot,
          issuedBy: staffActor(req),
        })
        const { document } = await repo().issue(row, 'supersede')
        await repo().audit({
          action: 'official_document.contingency_list_issued',
          entityId: document.id,
          actorType: 'staff',
          actorId: `${req.auth.user.id}:${req.auth.user.email}`,
          metadata: {
            reference: snapshot.reference,
            partition: partition.key,
            rowCount: snapshot.rowCount,
            replaced: active?.id ?? null,
          },
        })
        res.status(201).json({
          reference: snapshot.reference,
          version,
          replacedVersion: active?.version ?? null,
          document: ownerDocumentView(document, { appUrl }),
        })
      } catch (error) {
        next(error)
      }
    },
  )

  return router
}
