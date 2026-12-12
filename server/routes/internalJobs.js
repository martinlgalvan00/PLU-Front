import { timingSafeEqual } from 'node:crypto'
import { Router } from 'express'
import { runDomainMaintenanceJob } from '../jobs/domainMaintenanceJob.js'
import { runTicketOrderReminderJob } from '../jobs/ticketOrderReminderJob.js'
import { runEmailDispatchJob } from '../jobs/emailDispatchJob.js'
import { runTicketRevealMailJob } from '../jobs/ticketRevealMailJob.js'
import { runMembershipRenewalJob } from '../jobs/membershipRenewalJob.js'
import { runMercadoPagoOAuthRefreshJob } from '../jobs/mercadoPagoOAuthRefreshJob.js'
import { runPaymentOrderExpiryJob } from '../jobs/paymentOrderExpiryJob.js'
import { runPaymentRecoveryJob } from '../jobs/paymentRecoveryJob.js'
import { runPaymentRevalidationJob } from '../jobs/paymentRevalidationJob.js'
import { runPaymentProofRetentionJob } from '../jobs/paymentProofRetentionJob.js'
import { runSecurityUserLifecycleJob } from '../jobs/securityUserLifecycleJob.js'
import { runShopOrderExpiryJob } from '../jobs/shopOrderExpiryJob.js'
import { HttpError } from '../lib/errors.js'
import { getDocumentSigner } from '../lib/documentSigning.js'
import { logger } from '../lib/logger.js'
import { requirePermission } from '../middleware/auth.js'
import { staffLimiter } from '../middleware/rateLimit.js'
import { sealAuditLedger } from '../modules/audit/auditLedger.js'
import { isPaymentProofRetentionJobEnabled } from '../modules/payments/paymentProofRetention.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/**
 * Las tareas programadas, definidas una vez para las dos vías que las disparan:
 *
 *  - el cron de Vercel (`GET /api/internal/jobs/<key>`), que sólo funciona con
 *    `CRON_SECRET`: sin él Vercel llama sin credencial, la ruta quedaría
 *    pública, y por eso responde 503;
 *  - el panel abierto (`POST /api/admin-maintenance/run`), con la sesión del
 *    staff como credencial. No necesita ninguna variable.
 *
 * `enabled(env)` es el flag de cada tarea, `everyMs` cada cuánto puede correr
 * desde el panel y `run(ctx)` lo que el cron devuelve en `result`.
 * El orden importa: primero lo que destraba plata o entradas, por si la
 * corrida del panel se queda sin tiempo.
 */
function buildJobDefinitions(run) {
  return [
    {
      key: 'payment-recovery',
      everyMs: 10 * MINUTE,
      enabled: () => true,
      run: (ctx) => run.paymentRecovery({ client: ctx.client, env: ctx.env }),
    },
    // Corrige órdenes de Mercado Pago mal etiquetadas (cancelado/rechazado
    // cuando la plata en realidad entró) releyendo el estado real del proveedor.
    {
      key: 'payment-revalidation',
      everyMs: 10 * MINUTE,
      enabled: () => true,
      run: (ctx) => run.paymentRevalidation({ client: ctx.client, env: ctx.env }),
    },
    // Recordatorio + aviso final de vencimiento de órdenes de pago manual
    // (transferencia/efectivo). Opt-out: es DB + dispatcher idempotente.
    {
      key: 'payment-order-expiry',
      everyMs: HOUR,
      enabled: (env) => env.PAYMENT_ORDER_EXPIRY_JOB_ENABLED !== 'false',
      run: (ctx) => run.paymentOrderExpiry({ client: ctx.client, env: ctx.env }),
    },
    // Manda el mail con QR de las entradas cuya ventana de visualización ya
    // abrió. El sitio las muestra en hora; este envío es el aviso.
    {
      key: 'ticket-reveal',
      everyMs: 10 * MINUTE,
      enabled: (env) => env.TICKET_REVEAL_JOB_ENABLED !== 'false',
      run: (ctx) => run.ticketReveal({ client: ctx.client, env: ctx.env }),
    },
    // Recordatorios al comprador de una compra de entradas sin terminar: foto
    // de la transferencia, efectivo en la sede y reserva vencida. Un mail por
    // hito (idempotencia del outbox), así que correrlo seguido no repite.
    {
      key: 'ticket-order-reminder',
      everyMs: 30 * MINUTE,
      enabled: (env) => env.TICKET_ORDER_REMINDER_JOB_ENABLED !== 'false',
      run: (ctx) => run.ticketOrderReminder({ client: ctx.client, env: ctx.env }),
    },
    // Vacía la cola de emails en 'retrying': sin esto, un fallo transitorio de
    // Brevo deja el email muerto.
    {
      key: 'email-dispatch',
      everyMs: 10 * MINUTE,
      enabled: (env) => env.EMAIL_DISPATCH_JOB_ENABLED !== 'false',
      run: (ctx) => run.emailDispatch({ client: ctx.client, env: ctx.env }),
    },
    // Vence los pedidos de la tienda sin pagar y devuelve su stock al catálogo.
    {
      key: 'shop-order-expiry',
      everyMs: HOUR,
      enabled: (env) => env.SHOP_ORDER_EXPIRY_JOB_ENABLED !== 'false',
      run: (ctx) => run.shopOrderExpiry({ client: ctx.client, env: ctx.env }),
    },
    {
      key: 'security-user-lifecycle',
      everyMs: HOUR,
      enabled: (env) => env.SECURITY_USER_LIFECYCLE_JOB_ENABLED !== 'false',
      run: (ctx) =>
        run.securityUserLifecycle({ prisma: ctx.prisma, client: ctx.client, env: ctx.env }),
    },
    // Encadena y firma lo que la puerta y la auditoría registraron desde la
    // última corrida. La verificación del panel también sella al abrirse.
    {
      key: 'audit-ledger-seal',
      everyMs: HOUR,
      enabled: (env) => env.AUDIT_LEDGER_SEAL_JOB_ENABLED !== 'false',
      run: (ctx) => run.auditLedgerSeal({ client: ctx.client, env: ctx.env, limit: 50_000 }),
    },
    // Papelera de comprobantes según la política que el staff define en Cobros
    // (default: conservar todo). No toca pendientes.
    {
      key: 'payment-proof-retention',
      everyMs: HOUR,
      enabled: (env) => isPaymentProofRetentionJobEnabled(env),
      run: (ctx) => run.paymentProofRetention({ client: ctx.client, env: ctx.env }),
    },
    // Renueva los tokens de las cuentas de Mercado Pago vinculadas por OAuth que
    // vencen en los próximos 30 días. Sin la vinculación configurada, no hace nada.
    {
      key: 'mercado-pago-oauth-refresh',
      everyMs: 12 * HOUR,
      enabled: () => true,
      run: (ctx) => run.mercadoPagoOAuthRefresh({ client: ctx.client, env: ctx.env }),
      status: (result) => (result?.status === 'disabled' ? 'disabled' : 'completed'),
    },
    {
      key: 'membership-renewal',
      everyMs: 6 * HOUR,
      enabled: (env) => env.MEMBERSHIP_RENEWAL_JOB_ENABLED === 'true',
      run: (ctx) => run.membershipRenewal({ client: ctx.client, env: ctx.env }),
    },
    // No está en los crons de vercel.json: sigue siendo sólo una ruta.
    {
      key: 'domain-maintenance',
      cronOnly: true,
      enabled: (env) => env.DOMAIN_MAINTENANCE_JOB_ENABLED !== 'false',
      run: (ctx) => run.domainMaintenance({ client: ctx.client, env: ctx.env }),
    },
  ]
}

function resolveRunners(runners = {}) {
  return {
    domainMaintenance: runners.domainMaintenance ?? runDomainMaintenanceJob,
    emailDispatch: runners.emailDispatch ?? runEmailDispatchJob,
    ticketReveal: runners.ticketReveal ?? runTicketRevealMailJob,
    ticketOrderReminder: runners.ticketOrderReminder ?? runTicketOrderReminderJob,
    membershipRenewal: runners.membershipRenewal ?? runMembershipRenewalJob,
    mercadoPagoOAuthRefresh: runners.mercadoPagoOAuthRefresh ?? runMercadoPagoOAuthRefreshJob,
    paymentOrderExpiry: runners.paymentOrderExpiry ?? runPaymentOrderExpiryJob,
    paymentRecovery: runners.paymentRecovery ?? runPaymentRecoveryJob,
    paymentRevalidation: runners.paymentRevalidation ?? runPaymentRevalidationJob,
    paymentProofRetention: runners.paymentProofRetention ?? runPaymentProofRetentionJob,
    securityUserLifecycle: runners.securityUserLifecycle ?? runSecurityUserLifecycleJob,
    shopOrderExpiry: runners.shopOrderExpiry ?? runShopOrderExpiryJob,
    auditLedgerSeal:
      runners.auditLedgerSeal ??
      ((context) => sealAuditLedger({ ...context, signer: getDocumentSigner() })),
  }
}

function hasValidCronAuthorization(request, secret) {
  const expected = Buffer.from(`Bearer ${secret}`)
  const received = Buffer.from(request.get('authorization') ?? '')
  return expected.length === received.length && timingSafeEqual(expected, received)
}

export function createInternalJobRoutes({
  getPrisma,
  getSupabaseAdmin,
  env = process.env,
  runners = {},
} = {}) {
  const router = Router()
  const jobs = buildJobDefinitions(resolveRunners(runners))

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    const secret = String(env.CRON_SECRET ?? '').trim()
    if (!secret) {
      res.status(503).json({ error: 'Ejecución programada no configurada.' })
      return
    }
    if (!hasValidCronAuthorization(req, secret)) {
      next(new HttpError(401, 'No autorizado.'))
      return
    }
    next()
  })

  for (const job of jobs) {
    router.get(`/jobs/${job.key}`, async (_req, res) => {
      if (!job.enabled(env)) {
        res.json({ status: 'disabled', job: job.key })
        return
      }
      const result = await job.run({ prisma: getPrisma?.(), client: getSupabaseAdmin?.(), env })
      res.json({ status: job.status ? job.status(result) : 'completed', job: job.key, result })
    })
  }

  return router
}

/** Tope de una corrida del panel: la función de Vercel corta a los 60 s. */
export const PANEL_RUN_BUDGET_MS = 40_000

/**
 * `POST /api/admin-maintenance/run`: el panel abierto dispara las tareas que
 * ya les toca correr. Es la vía que no depende de `CRON_SECRET`.
 *
 * El intervalo (`everyMs`) se cuenta por instancia del servidor: con varias
 * instancias una tarea puede correr una vez en cada una, igual que con el loop
 * residente de cada job, y todas lo toleran (son idempotentes). Dentro de una
 * instancia dos pulsos no se pisan: el segundo responde `busy`. La respuesta
 * sólo dice qué corrió; el resultado de cada tarea no sale al navegador.
 */
export function createAdminMaintenanceRoutes({
  getPrisma,
  getSupabaseAdmin,
  env = process.env,
  runners = {},
  now = () => Date.now(),
  budgetMs = PANEL_RUN_BUDGET_MS,
} = {}) {
  const router = Router()
  const jobs = buildJobDefinitions(resolveRunners(runners)).filter((job) => !job.cronOnly)
  const guard = requirePermission('admin.dashboard.read', { prisma: getPrisma() })
  const lastRunAt = new Map()
  let running = false

  router.post('/run', ...guard, staffLimiter, async (_req, res) => {
    res.set('Cache-Control', 'no-store')
    if (running) {
      res.json({ status: 'busy', jobs: [] })
      return
    }
    running = true
    const startedAt = now()
    const report = []
    try {
      const context = { prisma: getPrisma?.(), client: getSupabaseAdmin?.(), env }
      for (const job of jobs) {
        if (!job.enabled(env)) continue
        const last = lastRunAt.get(job.key)
        if (last != null && now() - last < job.everyMs) continue
        if (now() - startedAt >= budgetMs) {
          report.push({ job: job.key, status: 'deferred' })
          continue
        }
        // Se marca antes de correr: una tarea que falla espera su intervalo
        // como las demás, no se reintenta en cada pulso del panel.
        lastRunAt.set(job.key, now())
        try {
          const result = await job.run(context)
          const status = job.status ? job.status(result) : 'completed'
          logger.info('admin_maintenance.job', { job: job.key, status })
          report.push({ job: job.key, status })
        } catch (error) {
          logger.error('admin_maintenance.job_failed', { job: job.key, message: error?.message })
          report.push({ job: job.key, status: 'failed' })
        }
      }
    } finally {
      running = false
    }
    res.json({ status: 'completed', jobs: report })
  })

  return router
}
