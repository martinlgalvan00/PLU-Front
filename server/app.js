import express from 'express'
import cors from 'cors'
import compression from 'compression'
import helmet from 'helmet'
import cookieParser from 'cookie-parser'
import { createHealthRoutes } from './routes/health.js'
import { createClientErrorRoutes } from './routes/clientErrors.js'
import { createPaymentRoutes } from './routes/payments.js'
import { createEmailRoutes } from './routes/emails.js'
import { createAuthRoutes } from './routes/auth.js'
import { createUserRoutes } from './routes/users.js'
import { createAccessControlRoutes } from './routes/accessControl.js'
import { createSecurityZoneRoutes } from './routes/securityZones.js'
import { createTicketRoutes } from './routes/tickets.js'
import { createAthleteRoutes } from './routes/athletes.js'
import { createAnalyticsRoutes } from './routes/analytics.js'
import { createAuditRoutes } from './routes/audit.js'
import { createEventRoutes } from './routes/events.js'
import { createRecordRoutes } from './routes/records.js'
import { createPaymentProfileRoutes } from './routes/paymentProfiles.js'
import { createPricingRoutes } from './routes/pricing.js'
import { createRegistrationAccessRoutes } from './routes/registrationAccess.js'
import { createAdminQueueRoutes } from './routes/adminQueue.js'
import { createPlatformSettingsRoutes } from './routes/platformSettings.js'
import { createFinanceRoutes } from './routes/finance.js'
import { createPaymentProofRoutes } from './routes/paymentProofs.js'
import { createCommunityRoutes } from './routes/community.js'
import { createLaunchInterestRoutes } from './routes/launchInterest.js'
import { createUiFlagsRoutes } from './routes/uiFlags.js'
import { createDocumentRoutes } from './routes/documents.js'
import { createExportRoutes } from './routes/exports.js'
import { createDashboardRoutes } from './routes/dashboard.js'
import { createTicketCredentialRoutes } from './routes/ticketCredentials.js'
import { createContactRoutes } from './routes/contact.js'
import { createShopRoutes } from './routes/shop.js'
import { createShopOrderRoutes } from './routes/shopOrders.js'
import { createAdminMaintenanceRoutes, createInternalJobRoutes } from './routes/internalJobs.js'
import { createEventShareRoutes } from './routes/eventShare.js'
import { errorHandler, notFoundHandler } from './lib/errors.js'
import { getPrisma } from './lib/prisma.js'
import { corsOrigin, requireTrustedMutation } from './lib/security.js'
import { requestContext } from './middleware/requestContext.js'
import { createOptionalAuth0JwtCheck } from './modules/auth/auth0.js'
import { getSupabaseAdmin } from './lib/supabaseAdmin.js'

export function createApp(deps = {}) {
  const app = express()
  // Los tests unitarios montan la app con dobles parciales. Nunca deben caer
  // por omisión al cliente admin configurado en el .env local, porque un login
  // de fixture terminaría creando usuarios o auditoría en Supabase real.
  const resolveSupabaseAdmin = () => {
    if (Object.prototype.hasOwnProperty.call(deps, 'supabaseAdmin')) {
      return deps.supabaseAdmin
    }
    return process.env.NODE_ENV === 'test' ? null : getSupabaseAdmin()
  }

  app.disable('x-powered-by')
  // Detras del proxy de Vercel, req.ip es la IP interna del edge salvo que se
  // habilite trust proxy: sin esto todos los clientes comparten una sola clave
  // de rate limit y el ipHash que guardamos en sessions/athlete_sessions no
  // identifica a nadie. Se limita al primer hop -- confiar en toda la cadena
  // de X-Forwarded-For la volveria spoofeable por el cliente.
  // En local (sin proxy) queda apagado para que express-rate-limit no rechace
  // un X-Forwarded-For inesperado.
  const trustedProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? (process.env.VERCEL ? 1 : 0))
  if (trustedProxyHops > 0) app.set('trust proxy', trustedProxyHops)
  // CSP del documento lo define vercel.json (incluye OpenFreeMap / MapLibre).
  // Helmet no debe emitir otra política: si se combinan, el browser intersecta
  // y puede bloquear tiles aunque vercel.json los permita.
  app.use(
    helmet({
      contentSecurityPolicy: false,
    }),
  )
  // El CDN de Vercel comprime los estáticos, pero **no** la salida de la
  // función: las respuestas de la API viajaban en texto plano. El panel
  // repregunta el snapshot completo (atletas, membresías, inscripciones y
  // órdenes) cada dos minutos, y ese JSON es la mayor parte del egress del proyecto
  // -- comprimido baja alrededor de un 85 %. El umbral por defecto (1 KB) deja
  // pasar sin tocar las respuestas chicas, donde comprimir costaría más CPU de
  // lo que ahorra en bytes.
  app.use(compression())
  app.use(cors({ origin: corsOrigin, credentials: true }))
  // Primero de la cadena util: todo lo que se loguee de aca en adelante
  // -- incluido el stack de una falla de cobro -- queda atado al mismo
  // requestId, que ademas viaja al cliente en `X-Request-Id`.
  app.use(requestContext)
  // El resto de la API sigue en 100kb. La planilla de un meet, con los tres
  // intentos de cada levantamiento, no entra en ese techo.
  const jsonParser = express.json({ limit: '100kb' })
  const resultsImportParser = express.json({ limit: '1mb' })
  app.use((req, res, next) => {
    const resultsImport =
      req.method === 'POST' &&
      /^\/api\/events\/[a-z0-9]+(?:-[a-z0-9]+)*\/results\/import$/.test(req.path)
    return (resultsImport ? resultsImportParser : jsonParser)(req, res, next)
  })
  app.use(cookieParser())
  app.use(requireTrustedMutation)
  const healthRoutes = () =>
    createHealthRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
    })
  app.use(healthRoutes())
  app.use('/api', healthRoutes())
  // Errores del navegador -> logs y, la primera vez de cada uno, la base
  // (`client.error`). Siempre 204.
  app.use(
    '/api/client-errors',
    createClientErrorRoutes({ getClient: resolveSupabaseAdmin }),
  )
  app.use(
    '/api/internal',
    createInternalJobRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      env: deps.env ?? process.env,
      runners: deps.jobRunners,
    }),
  )
  app.use(
    '/api/auth',
    createAuthRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      auth0JwtCheck: deps.auth0JwtCheck ?? createOptionalAuth0JwtCheck(),
      brevo: deps.brevo,
      notificationRepository: deps.notificationRepository,
      env: deps.env,
    }),
  )
  app.use(
    '/api/users',
    createUserRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      brevo: deps.brevo,
      notificationRepository: deps.notificationRepository,
      env: deps.env,
    }),
  )
  app.use(
    '/api/access-control/roles',
    createAccessControlRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
    }),
  )
  app.use(
    '/api/security-zones',
    createSecurityZoneRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
    }),
  )
  app.use(
    '/api/payments',
    createPaymentRoutes({
      supabaseAdmin: resolveSupabaseAdmin(),
      repository: deps.paymentRepository,
      mercadoPago: deps.mercadoPago,
      notificationRepository: deps.notificationRepository,
      brevo: deps.brevo,
      notifyPaymentApplied: deps.notifyPaymentApplied,
      platformSettingsRepository: deps.platformSettingsRepository,
      getPrisma: () => deps.prisma ?? getPrisma(),
      env: deps.env,
    }),
  )
  app.use(
    '/api/emails',
    createEmailRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      supabaseAdmin: resolveSupabaseAdmin(),
      repository: deps.notificationRepository,
      brevo: deps.brevo,
      env: deps.env,
    }),
  )
  app.use(
    '/api/athletes',
    createAthleteRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      repository: deps.athleteRepository,
      registrationAccessRepository: deps.registrationAccessRepository,
      platformSettingsRepository: deps.platformSettingsRepository,
      env: deps.env,
      brevo: deps.brevo,
    }),
  )
  app.use(
    '/api/registration-access',
    createRegistrationAccessRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      repository: deps.registrationAccessRepository,
    }),
  )
  app.use(
    '/api/admin-maintenance',
    createAdminMaintenanceRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      env: deps.env ?? process.env,
      runners: deps.jobRunners,
    }),
  )
  app.use(
    '/api/admin-queue',
    createAdminQueueRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      repository: deps.adminQueueRepository,
    }),
  )
  app.use(
    '/api/platform-settings',
    createPlatformSettingsRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      repository: deps.platformSettingsRepository,
      env: deps.env ?? process.env,
    }),
  )
  app.use(
    '/api/tickets',
    createTicketRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      repository: deps.ticketRepository,
      incidentRepository: deps.checkinIncidentRepository,
      staffPulseRepository: deps.staffPulseRepository,
      athleteRepository: deps.athleteRepository,
      platformSettingsRepository: deps.platformSettingsRepository,
      notificationRepository: deps.notificationRepository,
      eventCredentialRepository: deps.eventCredentialRepository,
      env: deps.env ?? process.env,
      brevo: deps.brevo,
      ticketSigningKeys: deps.ticketSigningKeys,
    }),
  )
  app.use(
    '/api/audit',
    createAuditRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      repository: deps.auditRepository,
    }),
  )
  app.use(
    '/api/analytics',
    createAnalyticsRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      repository: deps.analyticsRepository,
      env: deps.env ?? process.env,
    }),
  )
  app.use(
    '/api/events',
    createEventRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
    }),
  )
  app.use(
    '/api/records',
    createRecordRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
    }),
  )
  app.use(
    '/api/payment-profiles',
    createPaymentProfileRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      env: deps.env ?? process.env,
      fetchImpl: deps.mercadoPagoOAuthFetch,
    }),
  )
  app.use(
    '/api/pricing',
    createPricingRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      env: deps.env ?? process.env,
    }),
  )
  app.use(
    '/api/payment-proofs',
    createPaymentProofRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
    }),
  )
  app.use(
    '/api/finance',
    createFinanceRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
    }),
  )
  app.use(
    '/api/community',
    createCommunityRoutes({
      getSupabaseAdmin: resolveSupabaseAdmin,
      communityRepository: deps.communityRepository,
    }),
  )
  // Recorridos guiados ya mostrados a cada cuenta (una sola vez por cuenta).
  app.use(
    '/api/ui-flags',
    createUiFlagsRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      uiFlagsRepository: deps.uiFlagsRepository,
      resolveUiFlagsAccount: deps.resolveUiFlagsAccount,
    }),
  )
  // Documentos oficiales verificables: certificados, constancias y listados.
  app.use(
    '/api/documents',
    createDocumentRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      documentRepository: deps.documentRepository,
      signer: deps.documentSigner,
      requireAthlete: deps.requireDocumentAthlete,
      env: deps.env,
    }),
  )
  // Credenciales firmadas de entradas: claves públicas para la puerta y reemisión.
  app.use(
    '/api/ticket-credentials',
    createTicketCredentialRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      keys: deps.ticketSigningKeys,
    }),
  )
  // Exportaciones de participantes: instantánea consistente por descarga.
  app.use(
    '/api/exports',
    createExportRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
    }),
  )
  app.use(
    '/api/admin',
    createDashboardRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
    }),
  )
  app.use(
    '/api/launch-interest',
    createLaunchInterestRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      launchInterestRepository: deps.launchInterestRepository,
      brevo: deps.brevo,
      env: deps.env ?? process.env,
    }),
  )
  app.use(
    '/api/shop',
    createShopRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      repository: deps.shopRepository,
    }),
  )
  app.use(
    '/api/shop',
    createShopOrderRoutes({
      getPrisma: () => deps.prisma ?? getPrisma(),
      getSupabaseAdmin: resolveSupabaseAdmin,
      orderRepository: deps.shopOrderRepository,
      mercadoPago: deps.shopMercadoPago,
      platformSettingsRepository: deps.platformSettingsRepository,
      webhookSecrets: deps.shopWebhookSecrets,
      brevo: deps.brevo,
      env: deps.env ?? process.env,
    }),
  )
  app.use(
    '/api/contact',
    createContactRoutes({
      brevo: deps.brevo,
      env: deps.env ?? process.env,
    }),
  )
  // Tarjeta para compartir /evento/:slug: sólo llegan los bots de vista previa
  // (rewrite por user-agent en vercel.json).
  app.use(
    createEventShareRoutes({
      getSupabaseAdmin: resolveSupabaseAdmin,
      env: deps.env ?? process.env,
    }),
  )
  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}
