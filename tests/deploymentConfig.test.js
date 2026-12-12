import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('Vercel deployment contract', () => {
  const config = JSON.parse(readFileSync(join(process.cwd(), 'vercel.json'), 'utf8'))

  it('despliega únicamente las ramas estables y saltea commits que no tocan la app', () => {
    expect(config.git.deploymentEnabled).toEqual({
      main: true,
      dev: true,
      '*': false,
      // "*" no cruza la barra (minimatch): sin esto, cada push a feat/…, fix/…
      // armaba un preview y agotaba los 100 deploys diarios de Vercel.
      '*/**': false,
    })
    expect(config.ignoreCommand).toBe('node scripts/vercel-should-build.mjs')
  })

  it('cachea los estáticos con hash y no revalida el JS en cada visita', () => {
    const cache = config.headers
      .filter((rule) => rule.source === '/assets/:path*')
      .flatMap((rule) => rule.headers)
      .find((header) => header.key === 'Cache-Control')
    expect(cache?.value).toBe('public, max-age=31536000, immutable')
  })

  it('mantiene una sola función Express y enruta /api antes del fallback SPA', () => {
    expect(Object.keys(config.functions)).toEqual(['api/index.js'])
    expect(config.rewrites).toContainEqual({
      source: '/map-tiles/:path*',
      destination: 'https://tiles.openfreemap.org/:path*',
    })
    expect(config.rewrites).toContainEqual({
      source: '/api/:path*',
      destination: '/api/index',
    })
    const apiIndex = config.rewrites.findIndex((rule) => rule.source === '/api/:path*')
    const spaIndex = config.rewrites.findIndex((rule) => rule.destination === '/index.html')
    expect(apiIndex).toBeGreaterThanOrEqual(0)
    expect(spaIndex).toBeGreaterThan(apiIndex)
    expect(config.rewrites.at(-1)).toEqual({
      source: '/((?!api(?:/|$)|map-tiles(?:/|$)|assets/).*)',
      destination: '/index.html',
    })
  })

  // Un chunk de un deploy anterior no puede volver como el HTML del sitio:
  // el navegador lo rechaza por MIME y el service worker lo guardaba como JS.
  it('no reescribe /assets inexistentes al index (responden 404)', () => {
    const spa = new RegExp(`^${config.rewrites.at(-1).source}$`)
    expect(spa.test('/assets/api-D_I5xw1z.js')).toBe(false)
    expect(spa.test('/checkin/pitbull-classic-2026')).toBe(true)
    expect(spa.test('/assetsx')).toBe(true)
  })

  // La función corría en iad1 (default de Vercel) contra una base en
  // sa-east-1: cada consulta cruzaba el continente dos veces y el handshake de
  // una instancia nueva llegaba a pasarse del connect_timeout de Prisma.
  it('deja enmarcar los PDF de /docs y el comprobante desde el mismo origen', () => {
    // Vercel aplica todas las reglas que coinciden y, para una misma cabecera,
    // gana la ÚLTIMA. La regla genérica `/(.*)` pone `X-Frame-Options: DENY`:
    // si queda después de las específicas las pisa, y el visor embebido del
    // reglamento muestra "refused to connect" (pasó en producción).
    const matches = (source, pathname) =>
      new RegExp(`^${source.replace(/:\w+\*/g, '.*').replace(/:\w+/g, '[^/]+')}$`).test(pathname)
    const effective = (pathname, key) =>
      config.headers
        .filter((rule) => matches(rule.source, pathname))
        .flatMap((rule) => rule.headers)
        .filter((header) => header.key.toLowerCase() === key.toLowerCase())
        .at(-1)?.value

    for (const pathname of [
      '/docs/reglamento-plu-v26.1-es.pdf',
      '/docs/reglamento-plu-v26.1-en.pdf',
      '/api/athletes/admin/payment-orders/abc123/proof',
    ]) {
      expect(effective(pathname, 'X-Frame-Options'), pathname).toBe('SAMEORIGIN')
      expect(effective(pathname, 'Content-Security-Policy'), pathname).toContain(
        "frame-ancestors 'self'",
      )
    }
    // El resto del sitio sigue sin poder ser enmarcado.
    expect(effective('/calendario', 'X-Frame-Options')).toBe('DENY')
    expect(effective('/calendario', 'Content-Security-Policy')).toContain("frame-ancestors 'none'")
  })

  it('ejecuta la función en la región de la base', () => {
    expect(config.regions).toEqual(['gru1'])
  })

  it('programa como máximo una ejecución diaria por job para Vercel Hobby', () => {
    expect(config.crons).toEqual([
      { path: '/api/internal/jobs/email-dispatch', schedule: '0 2 * * *' },
      { path: '/api/internal/jobs/payment-recovery', schedule: '15 2 * * *' },
      { path: '/api/internal/jobs/membership-renewal', schedule: '30 2 * * *' },
      { path: '/api/internal/jobs/security-user-lifecycle', schedule: '15 3 * * *' },
      { path: '/api/internal/jobs/payment-revalidation', schedule: '0 3 * * *' },
      { path: '/api/internal/jobs/payment-order-expiry', schedule: '15 3 * * *' },
      { path: '/api/internal/jobs/payment-proof-retention', schedule: '30 3 * * *' },
      { path: '/api/internal/jobs/shop-order-expiry', schedule: '45 3 * * *' },
      // Renovación de tokens OAuth de MP: duran 180 días, una vez por día sobra.
      { path: '/api/internal/jobs/mercado-pago-oauth-refresh', schedule: '0 4 * * *' },
      { path: '/api/internal/jobs/ticket-reveal', schedule: '15 4 * * *' },
      // Sella y firma el libro de auditoría encadenado.
      { path: '/api/internal/jobs/audit-ledger-seal', schedule: '45 4 * * *' },
      // Recordatorios al comprador de entradas sin terminar: 19:00 de Argentina,
      // la víspera del torneo. El tick del panel lo corre cada 30 min.
      { path: '/api/internal/jobs/ticket-order-reminder', schedule: '0 22 * * *' },
    ])
  })

  it('deshabilita las cuentas demo salvo opt-in explícito', () => {
    const source = readFileSync(join(process.cwd(), 'src/config/env.js'), 'utf8')
    expect(source).toContain("VITE_DEMO_MODE === 'true'")
    expect(source).toContain("const apiUrl = import.meta.env.PROD ? ''")
  })
})
