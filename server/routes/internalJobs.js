import { timingSafeEqual } from 'node:crypto'
import { Router } from 'express'
import { runDomainMaintenanceJob } from '../jobs/domainMaintenanceJob.js'
import { runTicketOrderReminderJob } from '../jobs/ticketOrderReminderJob.js'
import { runTicketProofReminderJob } from '../jobs/ticketProofReminderJob.js'
import { runEmailDispatchJob } from '../jobs/emailDispatchJob.js'
import { runTicketRevealMailJob } from '../jobs/ticketRevealMailJob.js'
import { runMembershipRenewalJob } from '../jobs/membershipRenewalJob.js'
import { runMembershipShirtNoticeJob } from '../jobs/membershipShirtNoticeJob.js'
import { runOpsWatchdogJob } from '../jobs/opsWatchdogJob.js'
import { opsAlerts, readOpsHealth } from '../modules/ops/opsHealth.js'
import { runMercadoPagoOAuthRefreshJob } from '../jobs/mercadoPagoOAuthRefreshJob.js'
import { runPaymentOrderExpiryJob } from '../jobs/paymentOrderExpiryJob.js'
import { runPaymentRecoveryJob } from '../jobs/paymentRecoveryJob.js'
import { runPaymentRevalidationJob } from '../jobs/paymentRevalidationJob.js'
import { runPaymentProofRetentionJob } from '../jobs/paymentProofRetentionJob.js'
import { runSecurityUserLifecycleJob } from '../jobs/securityUserLifecycleJob.js'
import { runShopOrderExpiryJob } from '../jobs/shopOrderExpiryJob.js'
import { HttpError } from '../lib/errors.js'
import { claimJob, finishJob } from '../lib/jobRuns.js'
import { getDocumentSigner } from '../lib/documentSigning.js'
import { logger } from '../lib/logger.js'
import { requirePermission } from '../middleware/auth.js'
import { staffLimiter } from '../middleware/rateLimit.js'
import { sealAuditLedger } from '../modules/audit/auditLedger.js'
import { isPaymentProofRetentionJobEnabled } from '../modules/payments/paymentProofRetention.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** Tope de una corrida (panel o reloj de la base): la función de Vercel corta a los 60 s. */
export const PANEL_RUN_BUDGET_MS = 40_000

/**
 * Las tareas programadas, definidas una vez para las dos vías que las disparan:
 *
 *  - el cron de Vercel (`GET /api/internal/jobs/<key>`), que sólo funciona con
 *    `CRON_SECRET`: sin él Vercel llama sin credencial, la ruta quedaría
 *    pública, y por eso responde 503;
 *  - el panel abierto (`POST /api/admin-maintenance/run`), con la sesión del
 *    staff como credencial. No necesita ninguna variable;
 *  - el reloj de la base (pg_cron + pg_net, `GET /api/internal/jobs/due`):
 *    cada 5 minutos corre las que ya tocan, con o sin panel abierto. Usa
 *    `CRON_SECRET`, que la base guarda en Vault.
 *
 * Cada corrida queda en `public.job_runs` (server/lib/jobRuns.js): de ahí sale
 * si a una tarea le toca, aunque la última corrida haya sido en otra instancia.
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
    // Recordatorio a quien aprueba: foto de transferencia de entradas con 30
    // min sin aprobar. Uno por compra y por persona (idempotencia del outbox).
    {
      key: 'ticket-proof-reminder',
      everyMs: 5 * MINUTE,
      enabled: (env) => env.TICKET_PROOF_REMINDER_JOB_ENABLED !== 'false',
      run: (ctx) => run.ticketProofReminder({ client: ctx.client, prisma: ctx.prisma, env: ctx.env }),
    },
    // Alarmas por mail a los administradores (comprobantes sin revisar, pagos
    // trabados, mails con QR rebotados, tareas paradas, conexiones de la base).
    {
      key: 'ops-watchdog',
      everyMs: 5 * MINUTE,
      enabled: (env) => env.OPS_WATCHDOG_JOB_ENABLED !== 'false',
      run: (ctx) =>
        run.opsWatchdog({ client: ctx.client, prisma: ctx.prisma, env: ctx.env, schedule: jobSchedule(ctx.env) }),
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
    // Mail a los afiliados que no eligieron el talle de su remera. Opt-in: la
    // primera corrida le escribe a todo el padrón, de a tandas.
    {
      key: 'membership-shirt-notice',
      everyMs: HOUR,
      enabled: (env) => env.MEMBERSHIP_SHIRT_NOTICE_JOB_ENABLED === 'true',
      run: (ctx) => run.membershipShirtNotice({ client: ctx.client, env: ctx.env }),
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
    ticketProofReminder: runners.ticketProofReminder ?? runTicketProofReminderJob,
    membershipRenewal: runners.membershipRenewal ?? runMembershipRenewalJob,
    membershipShirtNotice: runners.membershipShirtNotice ?? runMembershipShirtNoticeJob,
    opsWatchdog: runners.opsWatchdog ?? runOpsWatchdogJob,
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

/**
 * Cada tarea con su intervalo y si está prendida, sin correr nada: es lo que
 * el estado del sistema y las alarmas comparan con `job_runs`.
 */
export function jobSchedule(env = process.env) {
  return buildJobDefinitions(resolveRunners()).map((job) => ({
    key: job.key,
    everyMs: job.everyMs ?? 0,
    cronOnly: Boolean(job.cronOnly),
    enabled: Boolean(job.enabled(env)),
  }))
}

function hasValidCronAuthorization(request, secret) {
  const expected = Buffer.from(`Bearer ${secret}`)
  const received = Buffer.from(request.get('authorization') ?? '')
  return expected.length === received.length && timingSafeEqual(expected, received)
}

/**
 * Corre, en orden, las tareas a las que ya les toca, dentro de `budgetMs`.
 * La reserva de `job_runs` decide entre instancias; si la tabla no responde,
 * decide `memory` (el intervalo por instancia de antes). Una tarea que falla
 * espera su intervalo como las demás: no se reintenta en cada pulso.
 */
export async function runDueJobs({ jobs, context, env, trigger, memory, now = () => Date.now(), budgetMs }) {
  const startedAt = now()
  const report = []
  for (const job of jobs) {
    if (!job.enabled(env)) continue
    const last = memory.get(job.key)
    if (last != null && now() - last < job.everyMs) continue
    if (now() - startedAt >= budgetMs) {
      report.push({ job: job.key, status: 'deferred' })
      continue
    }
    const claimed = await claimJob(context.client, {
      key: job.key,
      everyMs: job.everyMs,
      trigger,
      now: new Date(now()),
    })
    if (claimed === false) {
      // Corrió hace poco en otra instancia (o por otra vía).
      memory.set(job.key, now())
      continue
    }
    memory.set(job.key, now())
    try {
      const result = await job.run(context)
      const status = job.status ? job.status(result) : 'completed'
      logger.info('scheduled_job.run', { job: job.key, status, trigger })
      await finishJob(context.client, { key: job.key, status, now: new Date(now()) })
      report.push({ job: job.key, status })
    } catch (error) {
      logger.error('scheduled_job.failed', { job: job.key, trigger, message: error?.message })
      await finishJob(context.client, { key: job.key, status: 'failed', error, now: new Date(now()) })
      report.push({ job: job.key, status: 'failed' })
    }
  }
  return report
}

export function createInternalJobRoutes({
  getPrisma,
  getSupabaseAdmin,
  env = process.env,
  runners = {},
  now = () => Date.now(),
  budgetMs = PANEL_RUN_BUDGET_MS,
} = {}) {
  const router = Router()
  const jobs = buildJobDefinitions(resolveRunners(runners))
  const dueJobs = jobs.filter((job) => !job.cronOnly)
  const memory = new Map()
  let running = false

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

  // El reloj de la base (pg_cron + pg_net) llama acá cada 5 minutos: corre lo
  // que ya toca aunque nadie tenga el panel abierto.
  router.get('/jobs/due', async (_req, res) => {
    if (running) {
      res.json({ status: 'busy', jobs: [] })
      return
    }
    running = true
    try {
      const report = await runDueJobs({
        jobs: dueJobs,
        context: { prisma: getPrisma?.(), client: getSupabaseAdmin?.(), env },
        env,
        trigger: 'db',
        memory,
        now,
        budgetMs,
      })
      res.json({ status: 'completed', jobs: report })
    } finally {
      running = false
    }
  })

  for (const job of jobs) {
    router.get(`/jobs/${job.key}`, async (_req, res) => {
      if (!job.enabled(env)) {
        res.json({ status: 'disabled', job: job.key })
        return
      }
      const client = getSupabaseAdmin?.()
      // El cron de Vercel corre la tarea aunque haya corrido hace poco (es su
      // horario): la reserva sólo deja el registro.
      await claimJob(client, { key: job.key, everyMs: 0, trigger: 'cron' })
      try {
        const result = await job.run({ prisma: getPrisma?.(), client, env })
        const status = job.status ? job.status(result) : 'completed'
        await finishJob(client, { key: job.key, status })
        res.json({ status, job: job.key, result })
      } catch (error) {
        await finishJob(client, { key: job.key, status: 'failed', error })
        throw error
      }
    })
  }

  return router
}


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
    let report = []
    try {
      report = await runDueJobs({
        jobs,
        context: { prisma: getPrisma?.(), client: getSupabaseAdmin?.(), env },
        env,
        trigger: 'panel',
        memory: lastRunAt,
        now,
        budgetMs,
      })
    } finally {
      running = false
    }
    res.json({ status: 'completed', jobs: report })
  })

  // Estado del sistema del panel: la misma foto que usan las alarmas por mail.
  // Sólo lectura; la lectura de auditoría es el permiso de «Sistema».
  const healthGuard = requirePermission('admin.audit.read', { prisma: getPrisma() })
  router.get('/health', ...healthGuard, staffLimiter, async (_req, res) => {
    res.set('Cache-Control', 'no-store')
    const health = await readOpsHealth({
      client: getSupabaseAdmin?.(),
      prisma: getPrisma?.(),
      schedule: jobSchedule(env),
      now: new Date(now()),
    })
    res.json({
      ...health,
      // Sin el secreto no corren ni los crons de Vercel ni el reloj de la base.
      scheduler: { cronSecretConfigured: Boolean(env.CRON_SECRET) },
      alerts: opsAlerts(health).map(({ key, line }) => ({ key, line })),
    })
  })

  return router
}
