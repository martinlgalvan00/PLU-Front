import { Router } from 'express'
import { z } from 'zod'
import { HttpError } from '../lib/errors.js'
import { requirePermission } from '../middleware/auth.js'
import { staffLimiter } from '../middleware/rateLimit.js'
import { createSupabaseAuditRepository } from '../modules/audit/supabaseAuditRepository.js'
import { createRpcResultCache } from '../lib/rpcResultCache.js'
import { AUDIT_CATEGORY_KEYS } from '../modules/audit/auditActionCategories.js'
import { sealAuditLedger, verifyAuditLedger } from '../modules/audit/auditLedger.js'
import { getDocumentSigner } from '../lib/documentSigning.js'

/**
 * audit.js — PLU ARG
 *
 * La sección Auditoría del panel era un placeholder y el timeline del atleta
 * se armaba en el browser sobre localStorage. Acá se expone la bitácora real
 * de `operational_audit_events`, que unifica los efectos transaccionales de
 * dominio con las transiciones append-only de emails, webhooks y pagos.
 *
 * Solo lectura y detrás de `admin.audit.read`: la auditoría no se edita desde
 * ningún lado, ni siquiera con permisos totales.
 */

const listQuerySchema = z.object({
  action: z.string().trim().min(1).max(80).optional(),
  /**
   * Agrupa los nombres que describen el mismo hecho con distinta convención
   * (`payment.webhook_failed` de la app y `payment_webhook.failed` del
   * trigger). Se valida contra el catálogo cerrado y no como texto libre: el
   * valor termina en un `like` de PostgREST, así que aceptar cualquier string
   * sería dejar entrar el patrón a la consulta.
   */
  category: z.enum(AUDIT_CATEGORY_KEYS).optional(),
  entityType: z.string().trim().min(1).max(60).optional(),
  entityId: z.string().trim().min(1).max(120).optional(),
  entityIds: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .transform((value) =>
      value
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
        .slice(0, 50),
    )
    .optional(),
  actorType: z.string().trim().min(1).max(40).optional(),
  source: z.enum(['domain', 'email', 'payment', 'identity']).optional(),
  status: z.string().trim().min(1).max(40).optional(),
  search: z
    .string()
    .trim()
    .min(1)
    .max(120)
    // El término entra en un `or(...ilike...)` de PostgREST, donde la coma y
    // el paréntesis son sintaxis del filtro, no texto.
    .transform((value) => value.replace(/[,()*]/g, ''))
    .refine((value) => value.length > 0)
    .optional(),
  before: z.string().datetime({ offset: true }).optional(),
  // Complemento del cursor: sin él, las filas que empatan `created_at` con el
  // último registro de la página (típico de una transacción que audita varios
  // efectos con el mismo `now()`) quedan fuera de la página siguiente.
  beforeId: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .regex(/^[\w-]+$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(200).optional().default(100),
  // Período en días de hora argentina, como el libro de caja.
  from: z.string().date().optional(),
  to: z.string().date().optional(),
})

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function createAuditRoutes({ getPrisma, getSupabaseAdmin, repository, getSigner = getDocumentSigner }) {
  const router = Router()
  const prisma = getPrisma()
  const auditGuard = requirePermission('admin.audit.read', { prisma })
  // Una por router, no por request: el repositorio se arma en cada pedido.
  const rpcCache = createRpcResultCache()

  function repo() {
    if (repository) return repository
    const client = getSupabaseAdmin?.()
    if (!client) throw new HttpError(503, 'Supabase Admin no está configurado.')
    return createSupabaseAuditRepository(client, { cache: rpcCache })
  }

  router.get('/', ...auditGuard, staffLimiter, async (req, res, next) => {
    try {
      const parsed = listQuerySchema.safeParse(req.query)
      if (!parsed.success) throw new HttpError(400, 'Parámetros de auditoría inválidos.')
      if (parsed.data.from && parsed.data.to && parsed.data.from > parsed.data.to) {
        throw new HttpError(400, 'El período está invertido.')
      }
      const entries = await repo().list(parsed.data)
      const isFullPage = entries.length === parsed.data.limit
      res.json({
        entries,
        // El cursor sale del último registro devuelto: la UI lo reenvía como
        // `before`/`beforeId` para pedir la página siguiente.
        nextCursor: isFullPage ? entries[entries.length - 1].created_at : null,
        nextCursorId: isFullPage ? entries[entries.length - 1].id : null,
      })
    } catch (error) {
      next(error)
    }
  })

  /**
   * Detalle de un evento con su contexto alrededor.
   *
   * La tabla muestra el mensaje del error y nada más. Todo lo que hace falta
   * para diagnosticar —código, status HTTP, archivo y línea de origen, stack
   * completo, cadena de causas, diagnóstico— ya se guarda en `metadata`, pero
   * no había forma de abrirlo. Y la pregunta que más se repite frente a una
   * falla, "¿qué venía haciendo esta persona?", no la contestaba nadie.
   */
  router.get('/:id/context', ...auditGuard, staffLimiter, async (req, res, next) => {
    try {
      const id = String(req.params.id ?? '').trim()
      if (!UUID_PATTERN.test(id)) throw new HttpError(400, 'Identificador de evento inválido.')

      const store = repo()
      const event = await store.getById(id)
      if (!event) throw new HttpError(404, 'El evento de auditoría no existe.')

      res.json({ event, context: await store.context(event) })
    } catch (error) {
      next(error)
    }
  })

  router.get('/facets', ...auditGuard, staffLimiter, async (_req, res, next) => {
    try {
      res.json(await repo().facets())
    } catch (error) {
      next(error)
    }
  })

  // Verifica el libro encadenado de punta a punta: sella lo pendiente, recorre
  // los hashes desde el génesis y comprueba la firma Ed25519 de cada punto de
  // control. No devuelve contenido de filas, solo el veredicto.
  router.get('/ledger/verify', ...auditGuard, staffLimiter, async (_req, res, next) => {
    try {
      const client = getSupabaseAdmin?.()
      if (!client) throw new HttpError(503, 'Supabase Admin no está configurado.')
      const signer = getSigner()
      const seal = await sealAuditLedger({ client, signer })
      const verdict = await verifyAuditLedger({ client, signer })
      res.set('Cache-Control', 'no-store')
      res.json({ ...verdict, seal: seal.status, signingKey: signer?.activeKid ?? null, ephemeralKey: Boolean(signer?.ephemeral) })
    } catch (error) {
      next(error)
    }
  })

  router.get('/overview', ...auditGuard, staffLimiter, async (_req, res, next) => {
    try {
      res.json(await repo().overview())
    } catch (error) {
      next(error)
    }
  })

  return router
}
