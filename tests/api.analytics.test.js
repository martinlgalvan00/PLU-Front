import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import {
  buildStaffUser,
  createPrismaDouble,
  loginStaff,
} from './integration/helpers/staffSession.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * Contrato de `/api/analytics`.
 *
 * Lo que fijan estos tests no es el informe sino las dos garantias que hacen
 * que el informe sirva: que el visitante y la ruta los decida el servidor (si
 * los pusiera el navegador, las metricas serian falseables) y que el detalle
 * crudo, que tiene identidad vinculada al atleta, solo se lea con permiso.
 */

function createAnalyticsRepositoryDouble() {
  const ingest = vi.fn(async () => ({ sessionId: 'session-1', accepted: 1 }))
  const overview = vi.fn(async () => ({ visitors: 12, sessions: 15, pageviews: 40 }))
  const pages = vi.fn(async () => [{ path: '/', pageviews: 20, visitors: 10 }])
  const flows = vi.fn(async () => [{ from_path: '/', to_path: '/afiliarse', transitions: 5 }])
  const heatmap = vi.fn(async () => ({ path: '/', total: 3, max: 2, cells: [], elements: [] }))
  const funnel = vi.fn(async () => [{ step_index: 1, step_name: 'landing_view', visitors: 10 }])
  const timeseries = vi.fn(async () => ({
    series: [{ day: '2026-08-30', visitors: 12, sessions: 15, pageviews: 40 }],
    peak: { day: '2026-08-30', visitors: 12, pageviews: 40, sessions: 15 },
    firstDay: '2026-08-30',
  }))
  const membershipSettlements = vi.fn(async () => ({
    approved: 25,
    transfer: 22,
    online: 2,
    cash: 1,
  }))
  const eventReport = vi.fn(async () => ({
    event: { slug: 'pitbull-classic-2026', title: 'Pitbull Classic', status: 'finalizado' },
    registrations: { total: 251, confirmed: 248 },
    tickets: { paid: 376, ordersApproved: 275, collectedArs: 6338001 },
    checkIns: { total: 665, athletes: 298, spectators: 367, byDay: [] },
    pages: { pageviews: 3698, byPath: [] },
  }))
  const dashboardSummary = vi.fn(async () => ({
    today: { visitors: 3, pageviews: 9, sessions: 4 },
    yesterday: { visitors: 5, pageviews: 11, sessions: 6 },
    last7: { visitors: 21, pageviews: 60, sessions: 30 },
    previous7: { visitors: 18, sessions: 25 },
    peak: { day: '2026-08-30', visitors: 12, pageviews: 40 },
    firstDay: '2026-08-01',
  }))
  return {
    repository: {
      ingest,
      overview,
      pages,
      flows,
      heatmap,
      funnel,
      timeseries,
      dashboardSummary,
      membershipSettlements,
      eventReport,
    },
    ingest,
    overview,
    pages,
    heatmap,
    funnel,
    timeseries,
    dashboardSummary,
    membershipSettlements,
    eventReport,
  }
}

async function setup({ role = 'admin_maximal' } = {}) {
  const staff = await buildStaffUser({ role, email: `${role}@analytics.test` })
  const prisma = createPrismaDouble([staff])
  const analytics = createAnalyticsRepositoryDouble()
  const target = listen(createApp({ prisma, analyticsRepository: analytics.repository }))
  const { cookie } = await loginStaff(target.url, { email: staff.email })
  return { target, cookie, analytics }
}

function collect(url, body, headers = {}) {
  return fetch(`${url}/api/analytics/collect`, {
    method: 'POST',
    headers: {
      Origin: 'http://localhost:5173',
      'Content-Type': 'application/json',
      'X-PLU-Request': 'browser',
      ...headers,
    },
    body: JSON.stringify(body),
  })
}

describe('ingesta publica (/api/analytics/collect)', () => {
  it('normaliza la ruta en el servidor y no acepta la que manda el navegador', async () => {
    const { target, analytics } = await setup()

    try {
      const response = await collect(target.url, {
        events: [
          { type: 'pageview', path: '/mi-cuenta/orden/6f3b1e7c-1111-4222-8333-444455556666' },
          { type: 'click', path: '/registro?email=alguien%40example.com', x: 0.5, y: 0.25 },
        ],
        context: { path: '/registro?email=alguien%40example.com' },
      })

      expect(response.status).toBe(202)
      const [call] = analytics.ingest.mock.calls
      expect(call[0].events[0].path).toBe('/mi-cuenta/orden/:id')
      // La querystring nunca se persiste: llevaba un email.
      expect(call[0].events[1].path).toBe('/registro')
      expect(JSON.stringify(call[0])).not.toContain('alguien@example.com')
    } finally {
      await target.close()
    }
  })

  it('deriva el visitante en el servidor e ignora cualquier id del cliente', async () => {
    const { target, analytics } = await setup()

    try {
      await collect(target.url, {
        events: [{ type: 'pageview', path: '/' }],
        // Un cliente manipulado mandando su propio identificador no puede
        // elegir a quien se le imputan las visitas.
        visitorId: 'visitante-elegido-por-el-cliente',
      })

      const [call] = analytics.ingest.mock.calls
      expect(call[0].visitorId).toMatch(/^[0-9a-f]{32}$/)
      expect(call[0].visitorId).not.toBe('visitante-elegido-por-el-cliente')
    } finally {
      await target.close()
    }
  })

  it('descarta el trafico de bots antes de tocar la base', async () => {
    const { target, analytics } = await setup()

    try {
      const response = await collect(
        target.url,
        { events: [{ type: 'pageview', path: '/' }] },
        { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
      )

      expect(response.status).toBe(202)
      expect(await response.json()).toMatchObject({ ignored: 'bot' })
      expect(analytics.ingest).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('rechaza un lote vacio o mas grande que el techo', async () => {
    const { target } = await setup()

    try {
      expect((await collect(target.url, { events: [] })).status).toBe(400)

      const oversized = Array.from({ length: 51 }, () => ({ type: 'pageview', path: '/' }))
      expect((await collect(target.url, { events: oversized })).status).toBe(400)
    } finally {
      await target.close()
    }
  })

  it('acepta un lote solo con tiempo activo', async () => {
    const { target, analytics } = await setup()

    try {
      const response = await collect(target.url, {
        events: [],
        context: { path: '/mi-cuenta', activeMs: 15_000 },
      })

      expect(response.status).toBe(202)
      const [call] = analytics.ingest.mock.calls
      expect(call[0].events).toEqual([])
      expect(call[0].context.activeMs).toBe(15_000)
    } finally {
      await target.close()
    }
  })

  it('responde 202 aunque la escritura falle: la analitica no degrada la navegacion', async () => {
    const { target, analytics } = await setup()
    analytics.ingest.mockRejectedValueOnce(
      Object.assign(new Error('PLU91 · lote de eventos vacio'), { status: 503 }),
    )

    try {
      const response = await collect(target.url, {
        events: [{ type: 'pageview', path: '/' }],
      })

      expect(response.status).toBe(202)
      expect(await response.json()).toMatchObject({ accepted: 0, deferred: true })
    } finally {
      await target.close()
    }
  })

  it('rechaza coordenadas fuera del rango normalizado', async () => {
    // El heatmap agrupa sobre 0..1: un valor en pixeles rompe la grilla.
    const { target } = await setup()

    try {
      const response = await collect(target.url, {
        events: [{ type: 'click', path: '/', x: 840, y: 1200 }],
      })
      expect(response.status).toBe(400)
    } finally {
      await target.close()
    }
  })
})

describe('lectura del informe', () => {
  it('devuelve el resumen a un rol con admin.analytics.read', async () => {
    const { target, cookie } = await setup()

    try {
      const response = await fetch(`${target.url}/api/analytics/overview?days=7`, {
        headers: { Cookie: cookie },
      })

      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ visitors: 12 })
    } finally {
      await target.close()
    }
  })

  it('bloquea a un rol operativo sin el permiso', async () => {
    const { target, cookie } = await setup({ role: 'viewer_plu_usa' })

    try {
      for (const path of [
        'overview',
        'report',
        'pages',
        'flows',
        'funnel',
        'timeseries',
        'dashboard-summary',
        'events/pitbull-classic-2026/report',
      ]) {
        const response = await fetch(`${target.url}/api/analytics/${path}`, {
          headers: { Cookie: cookie },
        })
        expect(response.status).toBe(403)
      }
    } finally {
      await target.close()
    }
  })

  it('devuelve la serie diaria perpetua con el rango resuelto', async () => {
    const { target, cookie, analytics } = await setup()

    try {
      const response = await fetch(`${target.url}/api/analytics/timeseries?days=90`, {
        headers: { Cookie: cookie },
      })

      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.series).toHaveLength(1)
      expect(body.peak).toMatchObject({ visitors: 12 })
      // La ventana viaja resuelta al repositorio, no como atajo de dias.
      expect(analytics.timeseries).toHaveBeenCalledWith(
        expect.objectContaining({ from: expect.any(String), to: expect.any(String) }),
      )
    } finally {
      await target.close()
    }
  })

  it('el resumen del tablero no se cachea: "hoy" cambia con la hora', async () => {
    const { target, cookie } = await setup()

    try {
      const response = await fetch(`${target.url}/api/analytics/dashboard-summary`, {
        headers: { Cookie: cookie },
      })

      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await response.json()).toMatchObject({ today: { visitors: 3 } })
    } finally {
      await target.close()
    }
  })

  it('rechaza (401) sin sesion de staff', async () => {
    const { target } = await setup()

    try {
      expect((await fetch(`${target.url}/api/analytics/overview`)).status).toBe(401)
    } finally {
      await target.close()
    }
  })

  it('exige la ruta para el mapa de calor y la normaliza', async () => {
    const { target, cookie, analytics } = await setup()

    try {
      const missing = await fetch(`${target.url}/api/analytics/heatmap?days=7`, {
        headers: { Cookie: cookie },
      })
      expect(missing.status).toBe(400)

      await fetch(`${target.url}/api/analytics/heatmap?days=7&path=/EVENTOS/pitbull-classic`, {
        headers: { Cookie: cookie },
      })
      expect(analytics.heatmap).toHaveBeenCalledWith(
        expect.objectContaining({ path: '/eventos/pitbull-classic' }),
      )
    } finally {
      await target.close()
    }
  })

  it('solo permite el embudo canonico, no pasos arbitrarios del cliente', async () => {
    const { target, cookie, analytics } = await setup()

    try {
      await fetch(`${target.url}/api/analytics/funnel?days=30&steps=lo_que_sea`, {
        headers: { Cookie: cookie },
      })

      expect(analytics.funnel).toHaveBeenCalledWith(
        expect.objectContaining({
          // Los pasos de pago van calificados por flujo: `payment_submitted` a
          // secas lo emiten tambien inscripcion y entradas, y colarlo aca
          // cortaba la cadena del embudo de afiliacion.
          steps: [
            'landing_view',
            'membership_view',
            'membership_checkout_opened',
            'membership_payment_submitted',
            'membership_payment_approved',
          ],
        }),
      )
    } finally {
      await target.close()
    }
  })
  it('el informe sale en un pedido, con el período anterior de igual largo', async () => {
    const { target, cookie, analytics } = await setup()

    try {
      const response = await fetch(`${target.url}/api/analytics/report?days=7`, {
        headers: { Cookie: cookie },
      })
      expect(response.status).toBe(200)
      const report = await response.json()

      expect(report.overview).toMatchObject({ visitors: 12 })
      expect(report.pages).toEqual([{ path: '/', pageviews: 20, visitors: 10 }])
      expect(report.timeseries.series).toHaveLength(1)
      expect(report.settledMemberships).toEqual({
        approved: 25,
        transfer: 22,
        online: 2,
        cash: 1,
      })
      expect(report.formFunnels.registrationCheckout).toHaveLength(1)
      expect(analytics.funnel).toHaveBeenCalledWith(
        expect.objectContaining({
          steps: ['registration_checkout_opened', 'registration_payment_submitted'],
        }),
      )
      expect(analytics.funnel).toHaveBeenCalledWith(
        expect.objectContaining({
          steps: ['tickets_view', 'tickets_checkout_opened'],
        }),
      )

      // El resumen se pide dos veces: el período y el inmediatamente anterior.
      expect(analytics.overview).toHaveBeenCalledTimes(2)
      const [[current], [previous]] = analytics.overview.mock.calls
      expect(previous.to).toBe(current.from)
      expect(Date.parse(previous.to) - Date.parse(previous.from)).toBe(
        Date.parse(current.to) - Date.parse(current.from),
      )
      expect(Date.parse(current.to) - Date.parse(current.from)).toBe(7 * 24 * 60 * 60 * 1000)
    } finally {
      await target.close()
    }
  })

  it('un bloque opcional caído vuelve vacío y se lista, sin tumbar el informe', async () => {
    const { target, cookie, analytics } = await setup()
    analytics.pages.mockRejectedValueOnce(new Error('timeout'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      const response = await fetch(`${target.url}/api/analytics/report?days=30`, {
        headers: { Cookie: cookie },
      })
      expect(response.status).toBe(200)
      const report = await response.json()

      expect(report.overview).toMatchObject({ visitors: 12 })
      expect(report.pages).toEqual([])
      expect(report.unavailable).toContain('pages')
      expect(report.funnel).toHaveLength(1)
    } finally {
      warn.mockRestore()
      await target.close()
    }
  })

  it('el informe del evento llega agregado y con lo cobrado para quien ve cobros', async () => {
    const { target, cookie, analytics } = await setup()

    try {
      const response = await fetch(
        `${target.url}/api/analytics/events/pitbull-classic-2026/report`,
        { headers: { Cookie: cookie } },
      )
      expect(response.status).toBe(200)
      const report = await response.json()
      expect(report.registrations.confirmed).toBe(248)
      expect(report.tickets.paid).toBe(376)
      expect(report.tickets.collectedArs).toBe(6338001)
      expect(analytics.eventReport).toHaveBeenCalledWith('pitbull-classic-2026')
    } finally {
      await target.close()
    }
  })

  it('sin permiso de cobros el informe del evento no baja lo cobrado', async () => {
    const staff = await buildStaffUser({
      role: 'operador_plu_arg',
      email: 'analytics-sin-cobros@analytics.test',
    })
    staff.accessRole = {
      key: 'plu_arg',
      name: 'PLU',
      active: true,
      permissions: [{ permission: { key: 'admin.analytics.read' } }],
    }
    const prisma = createPrismaDouble([staff])
    const analytics = createAnalyticsRepositoryDouble()
    const target = listen(createApp({ prisma, analyticsRepository: analytics.repository }))

    try {
      const { cookie } = await loginStaff(target.url, { email: staff.email })
      const response = await fetch(
        `${target.url}/api/analytics/events/pitbull-classic-2026/report`,
        { headers: { Cookie: cookie } },
      )
      expect(response.status).toBe(200)
      const report = await response.json()
      expect(report.tickets.paid).toBe(376)
      expect(report.tickets.collectedArs).toBeUndefined()
    } finally {
      await target.close()
    }
  })

  it('un slug de evento inválido no llega al informe', async () => {
    const { target, cookie, analytics } = await setup()

    try {
      const response = await fetch(`${target.url}/api/analytics/events/Pitbull!/report`, {
        headers: { Cookie: cookie },
      })
      expect(response.status).toBe(400)
      expect(analytics.eventReport).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('sin el resumen del período no hay informe', async () => {
    const { target, cookie, analytics } = await setup()
    analytics.overview.mockRejectedValue(new Error('base caída'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      const response = await fetch(`${target.url}/api/analytics/report?days=30`, {
        headers: { Cookie: cookie },
      })
      expect(response.status).toBeGreaterThanOrEqual(500)
    } finally {
      error.mockRestore()
      warn.mockRestore()
      await target.close()
    }
  })
})
