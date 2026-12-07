import { timingSafeEqual } from 'node:crypto'
import { Router } from 'express'
import { runDomainMaintenanceJob } from '../jobs/domainMaintenanceJob.js'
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
import { sealAuditLedger } from '../modules/audit/auditLedger.js'
import { isPaymentProofRetentionJobEnabled } from '../modules/payments/paymentProofRetention.js'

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
  const run = {
    domainMaintenance: runners.domainMaintenance ?? runDomainMaintenanceJob,
    emailDispatch: runners.emailDispatch ?? runEmailDispatchJob,
    ticketReveal: runners.ticketReveal ?? runTicketRevealMailJob,
    membershipRenewal: runners.membershipRenewal ?? runMembershipRenewalJob,
    mercadoPagoOAuthRefresh: runners.mercadoPagoOAuthRefresh ?? runMercadoPagoOAuthRefreshJob,
    paymentOrderExpiry: runners.paymentOrderExpiry ?? runPaymentOrderExpiryJob,
    paymentRecovery: runners.paymentRecovery ?? runPaymentRecoveryJob,
    paymentRevalidation: runners.paymentRevalidation ?? runPaymentRevalidationJob,
    paymentProofRetention: runners.paymentProofRetention ?? runPaymentProofRetentionJob,
    securityUserLifecycle: runners.securityUserLifecycle ?? runSecurityUserLifecycleJob,
    shopOrderExpiry: runners.shopOrderExpiry ?? runShopOrderExpiryJob,
    auditLedgerSeal:
      runners.auditLedgerSeal ?? ((context) => sealAuditLedger({ ...context, signer: getDocumentSigner() })),
  }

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

  // Encadena y firma lo que la puerta y la auditoría registraron desde la
  // última corrida. La verificación del panel también sella al abrirse.
  router.get('/jobs/audit-ledger-seal', async (_req, res) => {
    if (env.AUDIT_LEDGER_SEAL_JOB_ENABLED === 'false') {
      res.json({ status: 'disabled', job: 'audit-ledger-seal' })
      return
    }
    const result = await run.auditLedgerSeal({ client: getSupabaseAdmin?.(), env, limit: 50_000 })
    res.json({ status: 'completed', job: 'audit-ledger-seal', result })
  })

  router.get('/jobs/payment-recovery', async (_req, res) => {
    const result = await run.paymentRecovery({ client: getSupabaseAdmin?.(), env })
    res.json({ status: 'completed', job: 'payment-recovery', result })
  })

  // Corrige ordenes de Mercado Pago mal etiquetadas (cancelado/rechazado
  // cuando la plata en realidad entro) releyendo el estado real del
  // proveedor. Sin flag, igual que payment-recovery: la corrida disparada
  // por el cron es unica y no compite con el loop residente opcional.
  router.get('/jobs/payment-revalidation', async (_req, res) => {
    const result = await run.paymentRevalidation({ client: getSupabaseAdmin?.(), env })
    res.json({ status: 'completed', job: 'payment-revalidation', result })
  })

  // Mueve a la papelera los comprobantes de órdenes ya aprobadas/rechazadas
  // según la política que el staff define en Cobros (default: conservar todo),
  // purga de Storage lo que pasó el período de gracia en la papelera y registra
  // los archivos huérfanos. No toca pendientes.
  router.get('/jobs/payment-proof-retention', async (_req, res) => {
    if (!isPaymentProofRetentionJobEnabled(env)) {
      res.json({ status: 'disabled', job: 'payment-proof-retention' })
      return
    }
    const result = await run.paymentProofRetention({ client: getSupabaseAdmin?.(), env })
    res.json({ status: 'completed', job: 'payment-proof-retention', result })
  })

  // Vacía la cola de emails en 'retrying'. Habilitado salvo que sea 'false':
  // sin él, un fallo transitorio de Brevo deja el email muerto.
  router.get('/jobs/email-dispatch', async (_req, res) => {
    if (env.EMAIL_DISPATCH_JOB_ENABLED === 'false') {
      res.json({ status: 'disabled', job: 'email-dispatch' })
      return
    }
    const result = await run.emailDispatch({ client: getSupabaseAdmin?.(), env })
    res.json({ status: 'completed', job: 'email-dispatch', result })
  })

  // Habilita el mail con QR de las entradas cuya ventana de visualización
  // ya abrió. El sitio las muestra en hora; este envío es el aviso.
  router.get('/jobs/ticket-reveal', async (_req, res) => {
    if (env.TICKET_REVEAL_JOB_ENABLED === 'false') {
      res.json({ status: 'disabled', job: 'ticket-reveal' })
      return
    }
    const result = await run.ticketReveal({ client: getSupabaseAdmin?.(), env })
    res.json({ status: 'completed', job: 'ticket-reveal', result })
  })

  router.get('/jobs/membership-renewal', async (_req, res) => {
    if (env.MEMBERSHIP_RENEWAL_JOB_ENABLED !== 'true') {
      res.json({ status: 'disabled', job: 'membership-renewal' })
      return
    }
    const result = await run.membershipRenewal({ client: getSupabaseAdmin?.(), env })
    res.json({ status: 'completed', job: 'membership-renewal', result })
  })

  // Recordatorio + aviso final de vencimiento de órdenes de pago manual
  // (transferencia/efectivo, 5 días). Opt-out, no opt-in como
  // membership-renewal: es puramente DB + dispatcher idempotente, sin riesgo
  // de doble-cobro contra un proveedor externo.
  router.get('/jobs/payment-order-expiry', async (_req, res) => {
    if (env.PAYMENT_ORDER_EXPIRY_JOB_ENABLED === 'false') {
      res.json({ status: 'disabled', job: 'payment-order-expiry' })
      return
    }
    const result = await run.paymentOrderExpiry({ client: getSupabaseAdmin?.(), env })
    res.json({ status: 'completed', job: 'payment-order-expiry', result })
  })

  // Vence los pedidos de la tienda sin pagar y devuelve su stock al catálogo.
  // Además, cada pedido nuevo vence los atrasados antes de reservar, así que el
  // cron diario es la red de seguridad y no la única vía.
  router.get('/jobs/shop-order-expiry', async (_req, res) => {
    if (env.SHOP_ORDER_EXPIRY_JOB_ENABLED === 'false') {
      res.json({ status: 'disabled', job: 'shop-order-expiry' })
      return
    }
    const result = await run.shopOrderExpiry({ client: getSupabaseAdmin?.(), env })
    res.json({ status: 'completed', job: 'shop-order-expiry', result })
  })

  router.get('/jobs/security-user-lifecycle', async (_req, res) => {
    if (env.SECURITY_USER_LIFECYCLE_JOB_ENABLED === 'false') {
      res.json({ status: 'disabled', job: 'security-user-lifecycle' })
      return
    }
    const result = await run.securityUserLifecycle({
      prisma: getPrisma?.(),
      client: getSupabaseAdmin?.(),
      env,
    })
    res.json({ status: 'completed', job: 'security-user-lifecycle', result })
  })

  router.get('/jobs/domain-maintenance', async (_req, res) => {
    if (env.DOMAIN_MAINTENANCE_JOB_ENABLED === 'false') {
      res.json({ status: 'disabled', job: 'domain-maintenance' })
      return
    }
    const result = await run.domainMaintenance({ client: getSupabaseAdmin?.(), env })
    res.json({ status: 'completed', job: 'domain-maintenance', result })
  })

  // Renueva los tokens de las cuentas de Mercado Pago vinculadas por OAuth que
  // vencen en los próximos 30 días. Sin la vinculación configurada, no hace nada.
  router.get('/jobs/mercado-pago-oauth-refresh', async (_req, res) => {
    const result = await run.mercadoPagoOAuthRefresh({ client: getSupabaseAdmin?.(), env })
    res.json({
      status: result?.status === 'disabled' ? 'disabled' : 'completed',
      job: 'mercado-pago-oauth-refresh',
      result,
    })
  })

  return router
}
