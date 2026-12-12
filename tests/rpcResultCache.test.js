import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { createRpcResultCache } from '../server/lib/rpcResultCache.js'
import { createSupabaseAnalyticsRepository } from '../server/modules/analytics/supabaseAnalyticsRepository.js'
import { createSupabaseAuditRepository } from '../server/modules/audit/supabaseAuditRepository.js'
import {
  buildStaffUser,
  createPrismaDouble,
  loginStaff,
} from './integration/helpers/staffSession.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * Las RPC del informe de analítica y del estado operativo son las más caras
 * por llamada en producción y compiten por CPU con el check-in de la puerta.
 * Estos tests fijan lo que hace segura a la caché de un minuto: que la clave
 * sea la RPC con sus argumentos exactos (organización incluida), que venza, que
 * un error nunca quede guardado y que la guarda de permisos siga corriendo
 * antes de servir lo cacheado.
 */

function createClock(start = 0) {
  let current = start
  return {
    now: () => current,
    advance(ms) {
      current += ms
    },
  }
}

function createRpcClientDouble(respond = () => ({ data: { visitors: 1 }, error: null })) {
  return { rpc: vi.fn(async (name, args) => respond(name, args)) }
}

const RANGE = { from: '2026-12-01T00:00:00.000Z', to: '2026-12-08T00:00:00.000Z' }

describe('createRpcResultCache', () => {
  it('una segunda lectura idéntica dentro del TTL no vuelve a la base', async () => {
    const cache = createRpcResultCache()
    const load = vi.fn(async () => ({ visitors: 3 }))

    await cache.read('get_analytics_overview', { p_from: 'a' }, load)
    const second = await cache.read('get_analytics_overview', { p_from: 'a' }, load)

    expect(second).toEqual({ visitors: 3 })
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('otros argumentos u otra RPC son otra entrada', async () => {
    const cache = createRpcResultCache()
    const load = vi.fn(async () => ({ visitors: 3 }))

    await cache.read('get_analytics_overview', { p_from: 'a' }, load)
    await cache.read('get_analytics_overview', { p_from: 'b' }, load)
    await cache.read('get_access_metrics', { p_from: 'a' }, load)

    expect(load).toHaveBeenCalledTimes(3)
  })

  it('vencido el TTL vuelve a consultar', async () => {
    const clock = createClock()
    const cache = createRpcResultCache({ ttlMs: 60_000, now: clock.now })
    const load = vi.fn(async () => ({ visitors: 3 }))

    await cache.read('get_analytics_dashboard_summary', {}, load)
    clock.advance(59_999)
    await cache.read('get_analytics_dashboard_summary', {}, load)
    expect(load).toHaveBeenCalledTimes(1)

    clock.advance(1)
    await cache.read('get_analytics_dashboard_summary', {}, load)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('un error no se guarda: el próximo pedido vuelve a intentar', async () => {
    const cache = createRpcResultCache()
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error('statement timeout'))
      .mockResolvedValueOnce({ visitors: 3 })

    await expect(cache.read('get_access_metrics', {}, load)).rejects.toThrow('statement timeout')
    await expect(cache.read('get_access_metrics', {}, load)).resolves.toEqual({ visitors: 3 })
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('un resultado nulo tampoco se guarda', async () => {
    const cache = createRpcResultCache()
    const load = vi.fn(async () => null)

    await cache.read('get_analytics_pages', {}, load)
    await cache.read('get_analytics_pages', {}, load)

    expect(load).toHaveBeenCalledTimes(2)
  })

  it('no crece sin techo: al llenarse descarta la entrada más vieja', async () => {
    const cache = createRpcResultCache({ maxEntries: 2 })
    const load = vi.fn(async () => ({ visitors: 3 }))

    await cache.read('rpc', { n: 1 }, load)
    await cache.read('rpc', { n: 2 }, load)
    await cache.read('rpc', { n: 3 }, load)
    expect(load).toHaveBeenCalledTimes(3)

    await cache.read('rpc', { n: 3 }, load)
    await cache.read('rpc', { n: 2 }, load)
    expect(load).toHaveBeenCalledTimes(3)

    await cache.read('rpc', { n: 1 }, load)
    expect(load).toHaveBeenCalledTimes(4)
  })
})

describe('repositorios con caché', () => {
  it('las agregadas caras de analítica pasan por la caché', async () => {
    const client = createRpcClientDouble()
    const repository = createSupabaseAnalyticsRepository(client, {
      cache: createRpcResultCache(),
    })

    for (let round = 0; round < 2; round += 1) {
      await repository.overview(RANGE)
      await repository.dashboardSummary()
      await repository.operationalSummary(RANGE)
      await repository.accessMetrics(RANGE)
      await repository.pages({ ...RANGE, limit: 25 })
      await repository.funnel({ ...RANGE, steps: ['landing_view'] })
    }

    expect(client.rpc).toHaveBeenCalledTimes(6)
  })

  it('el rango y el límite forman parte de la clave', async () => {
    const client = createRpcClientDouble()
    const repository = createSupabaseAnalyticsRepository(client, {
      cache: createRpcResultCache(),
    })

    await repository.pages({ ...RANGE, limit: 25 })
    await repository.pages({ ...RANGE, limit: 10 })
    await repository.pages({ ...RANGE, to: '2026-12-09T00:00:00.000Z', limit: 25 })

    expect(client.rpc).toHaveBeenCalledTimes(3)
  })

  it('dos organizaciones nunca comparten resultado', async () => {
    const client = createRpcClientDouble((_name, args) => ({
      data: { organization: args.p_organization_id },
      error: null,
    }))
    const cache = createRpcResultCache()
    const first = createSupabaseAnalyticsRepository(client, { organizationId: 'org-a', cache })
    const second = createSupabaseAnalyticsRepository(client, { organizationId: 'org-b', cache })

    await expect(first.dashboardSummary()).resolves.toEqual({ organization: 'org-a' })
    await expect(second.dashboardSummary()).resolves.toEqual({ organization: 'org-b' })
    expect(client.rpc).toHaveBeenCalledTimes(2)
  })

  it('un error de la RPC no queda cacheado', async () => {
    const client = createRpcClientDouble()
    client.rpc
      .mockResolvedValueOnce({
        data: null,
        error: { message: 'canceling statement due to statement timeout' },
      })
      .mockResolvedValueOnce({ data: { visitors: 4 }, error: null })
    const repository = createSupabaseAnalyticsRepository(client, {
      cache: createRpcResultCache(),
    })

    await expect(repository.accessMetrics(RANGE)).rejects.toThrow()
    await expect(repository.accessMetrics(RANGE)).resolves.toEqual({ visitors: 4 })
    expect(client.rpc).toHaveBeenCalledTimes(2)
  })

  it('la ingesta y la presencia en vivo nunca se cachean', async () => {
    const client = createRpcClientDouble()
    const repository = createSupabaseAnalyticsRepository(client, {
      cache: createRpcResultCache(),
    })

    await repository.live()
    await repository.live()
    await repository.ingest({ visitorId: 'v', events: [] })
    await repository.ingest({ visitorId: 'v', events: [] })

    expect(client.rpc).toHaveBeenCalledTimes(4)
  })

  it('el estado operativo de auditoría pasa por la caché y vence con el reloj', async () => {
    const clock = createClock()
    const client = createRpcClientDouble()
    const repository = createSupabaseAuditRepository(client, {
      cache: createRpcResultCache({ now: clock.now }),
    })

    await repository.overview()
    await repository.overview()
    expect(client.rpc).toHaveBeenCalledTimes(1)
    expect(client.rpc).toHaveBeenCalledWith('get_operational_audit_summary', expect.any(Object))

    clock.advance(60_000)
    await repository.overview()
    expect(client.rpc).toHaveBeenCalledTimes(2)
  })
})

describe('rutas con caché (/api/analytics, /api/audit)', () => {
  async function setup() {
    const admin = await buildStaffUser({ role: 'admin_maximal', email: 'admin@rpc-cache.test' })
    const viewer = await buildStaffUser({ role: 'viewer_plu_usa', email: 'viewer@rpc-cache.test' })
    const prisma = createPrismaDouble([admin, viewer])
    const supabaseAdmin = createRpcClientDouble()
    const target = listen(createApp({ prisma, supabaseAdmin }))
    const { cookie: adminCookie } = await loginStaff(target.url, { email: admin.email })
    const { cookie: viewerCookie } = await loginStaff(target.url, { email: viewer.email })
    return { target, supabaseAdmin, adminCookie, viewerCookie }
  }

  const get = (url, path, cookie) => fetch(`${url}${path}`, { headers: { Cookie: cookie } })
  const callsOf = (client, name) => client.rpc.mock.calls.filter(([rpc]) => rpc === name).length

  it('repetir la lectura no recalcula, y otro rango sí', async () => {
    const { target, supabaseAdmin, adminCookie } = await setup()
    const query = `from=${RANGE.from}&to=${RANGE.to}`

    try {
      for (let round = 0; round < 2; round += 1) {
        expect(
          (await get(target.url, '/api/analytics/dashboard-summary', adminCookie)).status,
        ).toBe(200)
        expect((await get(target.url, `/api/analytics/access?${query}`, adminCookie)).status).toBe(
          200,
        )
        expect((await get(target.url, '/api/audit/overview', adminCookie)).status).toBe(200)
      }
      expect(callsOf(supabaseAdmin, 'get_analytics_dashboard_summary')).toBe(1)
      expect(callsOf(supabaseAdmin, 'get_access_metrics')).toBe(1)
      expect(callsOf(supabaseAdmin, 'get_operational_audit_summary')).toBe(1)

      await get(
        target.url,
        `/api/analytics/access?from=${RANGE.from}&to=2026-12-09T00:00:00.000Z`,
        adminCookie,
      )
      expect(callsOf(supabaseAdmin, 'get_access_metrics')).toBe(2)
    } finally {
      await target.close()
    }
  })

  it('la guarda de permisos corre antes de la caché', async () => {
    const { target, supabaseAdmin, adminCookie, viewerCookie } = await setup()

    try {
      expect((await get(target.url, '/api/analytics/dashboard-summary', adminCookie)).status).toBe(
        200,
      )

      const denied = await get(target.url, '/api/analytics/dashboard-summary', viewerCookie)
      expect(denied.status).toBe(403)
      expect(JSON.stringify(await denied.json())).not.toContain('visitors')
      expect(callsOf(supabaseAdmin, 'get_analytics_dashboard_summary')).toBe(1)
    } finally {
      await target.close()
    }
  })
})
