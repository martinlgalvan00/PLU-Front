import { Router } from 'express'
import { z } from 'zod'
import { HttpError } from '../lib/errors.js'
import { assertSupabaseResult, requireSupabaseClient } from '../lib/supabaseRpc.js'
import { validateBody } from '../lib/validate.js'
import { requirePermission } from '../middleware/auth.js'
import { staffLimiter } from '../middleware/rateLimit.js'
import { getTicketSigningKeys } from '../modules/ticketCredentials/ticketSigningKeys.js'

/**
 * Rutas de credenciales firmadas de entradas.
 *
 *   GET  /api/ticket-credentials/keys
 *        Registro de claves PÚBLICAS para verificar sin señal. Sólo cuentas
 *        de puerta: no es secreto, pero el canal autenticado es lo que le da
 *        confianza al puesto (el QR nunca elige de dónde bajar la clave).
 *
 *   POST /api/ticket-credentials/tickets/:ticketId/reissue
 *        Reemisión: sube la generación (revoca los QR firmados anteriores) y,
 *        por defecto, rota también el QR viejo. Para una captura filtrada.
 *
 * Ninguna de las dos está habilitada para cuentas por evento (organizador):
 * nacen cerradas por `requireAuth` (deny-by-default).
 */
export function createTicketCredentialRoutes({ getPrisma, getSupabaseAdmin, keys: injectedKeys } = {}) {
  const router = Router()
  const prisma = getPrisma?.()
  const keys = () => injectedKeys ?? getTicketSigningKeys()
  const keysGuard = requirePermission('admin.checkin.execute', { prisma, allowSecurityStation: true })
  const reissueGuard = requirePermission('admin.events.write', { prisma })

  router.get('/keys', ...keysGuard, staffLimiter, (_req, res) => {
    const provider = keys()
    if (!provider.available) {
      throw new HttpError(503, 'La verificación de entradas firmadas no está configurada.', {
        code: 'TICKET_CREDENTIAL_UNAVAILABLE',
      })
    }
    // Pública y chica: el puesto la guarda y la reusa sin señal.
    res.set('Cache-Control', 'private, max-age=300')
    res.json({
      issuer: provider.issuer,
      environment: provider.environment,
      activeKid: provider.activeKid,
      issuing: provider.canIssue,
      keys: provider.publicEntries(),
    })
  })

  const reissueSchema = z.object({
    rotateLegacy: z.boolean().optional().default(true),
    reason: z.string().trim().max(300).optional(),
  })

  router.post(
    '/tickets/:ticketId/reissue',
    ...reissueGuard,
    staffLimiter,
    validateBody(reissueSchema),
    async (req, res, next) => {
      try {
        const parsedId = z.string().uuid().safeParse(req.params.ticketId)
        if (!parsedId.success) throw new HttpError(400, 'Entrada inválida.')
        const client = requireSupabaseClient(getSupabaseAdmin?.())
        const { user } = req.auth
        const result = assertSupabaseResult(
          await client.rpc('staff_reissue_ticket_credential', {
            p_ticket_id: parsedId.data,
            p_actor: `${user.id}:${user.email}`,
            p_rotate_legacy: req.validatedBody.rotateLegacy,
            p_reason: req.validatedBody.reason ?? null,
          }),
          'No se pudo reemitir la credencial.',
        )
        res.json({ reissued: result })
      } catch (error) {
        next(error)
      }
    },
  )

  return router
}
