import { Router } from 'express'

export const READY_PROBE_TTL_MS = 10_000

/**
 * Variables sin las cuales producción "anda" pero falla en silencio: sin la
 * clave de Brevo no sale ninguna credencial; sin el secreto del webhook se
 * rechazan las notificaciones firmadas de MP. Nada de esto se ve hasta que pasa.
 * CRON_SECRET no se exige: sin él las tareas programadas las dispara el panel
 * (`POST /api/admin-maintenance/run`), y la firma de documentos deriva su clave
 * de AUTH_SECRET si falta PLU_SIGNING_KEYS.
 * Solo se exige en producción: preview y local corren con mocks.
 */
export function missingProductionConfig(env = process.env) {
  if (env.VERCEL_ENV !== 'production') return []
  const required = ['AUTH_SECRET', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'BREVO_API_KEY']
  if (env.PAYMENTS_MOCK !== 'true') {
    required.push('MERCADO_PAGO_ACCESS_TOKEN', 'MERCADO_PAGO_WEBHOOK_SECRET')
  }
  return required.filter((name) => !String(env[name] ?? '').trim())
}

export function createHealthRoutes({ getPrisma, getSupabaseAdmin, env = process.env } = {}) {
  const router = Router()
  // La API no sirve HTML: si alguien abre el puerto del backend en el browser
  // (o un health checker genérico pega GET /), devolvemos metadata en vez de un
  // 404 ruidoso. El sitio vive en Vite (APP_URL), no acá.
  router.get('/', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({
      service: 'plu-arg-api',
      frontend: process.env.APP_URL ?? process.env.VITE_APP_URL ?? null,
      health: '/health',
      ready: '/ready',
    })
  })
  // Docker Desktop y otros scanners suelen probar /json/version en puertos
  // abiertos buscando el daemon. No somos Docker: 404 vacío y sin ruido en logs.
  router.get('/json/version', (_req, res) => {
    res.status(404).end()
  })
  router.get('/health', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({
      status: 'ok',
      service: 'plu-arg-api',
      environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? 'development',
      timestamp: new Date().toISOString(),
    })
  })
  // El detalle del fallo va al log del servidor, nunca al cuerpo de la
  // respuesta: /ready es publico y sin auth, y los errores de conexion de
  // Prisma suelen traer host, puerto y nombre de base. El cliente solo necesita
  // saber que componente esta caido para decidir si rutea trafico o no.
  // /ready es público y sin auth: sin esto cada pedido abría dos consultas
  // contra la base, y una ráfaga bastaba para ocupar los slots del pooler de
  // toda la API. El resultado se reusa unos segundos; un monitor de uptime ve
  // igual el estado real con, a lo sumo, esa demora.
  let lastProbe = null
  router.get('/ready', async (_req, res) => {
    if (!lastProbe || Date.now() - lastProbe.at >= READY_PROBE_TTL_MS) {
      lastProbe = { at: Date.now(), result: probeReadiness() }
    }
    const { checks, failures } = await lastProbe.result
    const ready = checks.prisma && checks.supabase && checks.config
    res
      .set('Cache-Control', 'no-store')
      .status(ready ? 200 : 503)
      .json({
        status: ready ? 'ready' : 'not_ready',
        checks,
        environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? 'development',
        ...(failures.length ? { failing: failures } : {}),
      })
  })

  async function probeReadiness() {
    const checks = { prisma: false, supabase: false, config: true }
    const failures = []

    // Solo los nombres, y solo al log: el cuerpo dice "config" y nada más.
    const missing = missingProductionConfig(env)
    if (missing.length) {
      checks.config = false
      failures.push('config')
      console.error('[ready] config: faltan variables', missing.join(', '))
    }

    try {
      const prisma = getPrisma?.()
      if (prisma) {
        await prisma.$queryRaw`SELECT 1`
        checks.prisma = true
      } else {
        failures.push('prisma')
        console.warn('[ready] prisma: configuración ausente')
      }
    } catch (error) {
      failures.push('prisma')
      console.error('[ready] prisma:', error?.message ?? error)
    }

    try {
      const supabase = getSupabaseAdmin?.()
      if (supabase) {
        const { error } = await supabase
          .from('events')
          .select('id', { head: true, count: 'exact' })
          .limit(1)
        if (error) throw error
        checks.supabase = true
      } else {
        failures.push('supabase')
        console.warn('[ready] supabase: configuración ausente')
      }
    } catch (error) {
      failures.push('supabase')
      console.error('[ready] supabase:', error?.message ?? error)
    }

    return { checks, failures }
  }
  return router
}

export default createHealthRoutes()
