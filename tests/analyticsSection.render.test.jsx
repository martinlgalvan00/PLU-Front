import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import MotionProvider from '../src/motion/MotionProvider.tsx'

/**
 * Lo que este render protege es la geometría del mapa de calor y el límite del
 * dato identificado.
 *
 * El mapa dibujaba una grilla cuadrada con `preserveAspectRatio="none"` sobre
 * coordenadas normalizadas de un documento cuatro veces más alto que ancho: los
 * focos no caían donde la gente había clickeado. Un bug así no se ve leyendo el
 * código del SVG, se ve midiendo la caja.
 */

const overview = vi.fn()
const pages = vi.fn()
const flows = vi.fn()
const funnel = vi.fn()
const elements = vi.fn()
const heatmap = vi.fn()
const journey = vi.fn()
const operationalSummary = vi.fn()
const operationalAlerts = vi.fn()
const failureReasons = vi.fn()
const accessMetrics = vi.fn()
const live = vi.fn()
const timeseries = vi.fn()
const eventReport = vi.fn()
const meetCompetition = vi.fn()
const eventResults = vi.fn()

vi.mock('../src/services/analyticsReportService.js', async () => {
  const actual = await vi.importActual('../src/services/analyticsReportService.js')
  return {
    ...actual,
    fetchAnalyticsOverview: (...args) => overview(...args),
    fetchAnalyticsPages: (...args) => pages(...args),
    fetchAnalyticsFlows: (...args) => flows(...args),
    fetchAnalyticsFunnel: (...args) => funnel(...args),
    fetchAnalyticsElements: (...args) => elements(...args),
    fetchAnalyticsHeatmap: (...args) => heatmap(...args),
    fetchAnalyticsOperationalSummary: (...args) => operationalSummary(...args),
    fetchAnalyticsOperationalAlerts: (...args) => operationalAlerts(...args),
    fetchAthleteJourney: (...args) => journey(...args),
    fetchAccessMetrics: (...args) => accessMetrics(...args),
    fetchAnalyticsLive: (...args) => live(...args),
    fetchAnalyticsTimeseries: (...args) => timeseries(...args),
    fetchEventAnalyticsReport: (...args) => eventReport(...args),
    // El informe llega en un solo pedido: se arma con los mismos dobles que
    // antes respondían cada bloque, en el orden del servidor (período actual
    // primero, después el anterior). Los opcionales que fallan vuelven vacíos.
    fetchAnalyticsReport: async (range) => {
      const optional = (promise, fallback) => Promise.resolve(promise).catch(() => fallback)
      const current = await overview(range)
      const [previousOverview, pagesResult, funnelResult, access, operational, alerts, series] =
        await Promise.all([
          optional(overview({ ...range, previous: true }), null),
          optional(pages(range), []),
          optional(funnel(range), []),
          optional(accessMetrics(range), null),
          optional(operationalSummary(range), null),
          optional(operationalAlerts(), []),
          optional(timeseries({ days: range.days }), null),
        ])
      return {
        overview: current,
        previousOverview,
        pages: pagesResult,
        funnel: funnelResult,
        formFunnels: {
          registrationForm: [],
          registrationCheckout: [],
          ticketsForm: [],
          ticketsCheckout: [],
        },
        access,
        operational,
        alerts,
        settledMemberships: { approved: 25, transfer: 22, online: 2, cash: 1 },
        timeseries: series,
        unavailable: [],
      }
    },
  }
})

vi.mock('../src/services/paymentService.js', () => ({
  getPaymentFailureReasons: (...args) => failureReasons(...args),
}))

vi.mock('../src/services/meetResultsService.js', () => ({
  getPublishedMeetCompetition: (...args) => meetCompetition(...args),
  getEventResults: (...args) => eventResults(...args),
}))

const AnalyticsSection = (await import('../src/pages/admin/AnalyticsSection.jsx')).default
const { resetResourceCache } = await import('../src/lib/resourceCache.js')

const ATHLETES = [{ id: 'a-1', fullName: 'Camila Ruiz', documentId: '30111222' }]

function renderSection(props = {}) {
  return render(
    <I18nProvider>
      <MotionProvider>
        <AnalyticsSection athletes={ATHLETES} {...props} />
      </MotionProvider>
    </I18nProvider>,
  )
}

async function openTab(name) {
  fireEvent.click(await screen.findByRole('tab', { name }))
}

beforeAll(() => {
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })
})

beforeEach(() => {
  // La sección guarda el informe en caché por período: cada caso arranca limpio.
  resetResourceCache()
  overview.mockResolvedValue({ visitors: 40, pageviews: 120, sessions: 55, bounceRate: 0.4 })
  pages.mockResolvedValue([{ path: '/', pageviews: 90, visitors: 30, clicks: 12, exits: 5 }])
  flows.mockResolvedValue([])
  funnel.mockResolvedValue([
    { step_index: 1, step_name: 'landing_view', visitors: 30 },
    { step_index: 2, step_name: 'membership_view', visitors: 12 },
  ])
  elements.mockResolvedValue([
    {
      element_selector: '#cta-afiliarme',
      label: 'Afiliarme',
      clicks: 91,
      visitors: 44,
      paths: 3,
      sample_path: '/',
    },
  ])
  heatmap.mockResolvedValue({
    path: '/',
    grid: 40,
    total: 12,
    max: 4,
    aspectRatio: 4.236,
    aspectSamples: 12,
    cells: [{ cell_x: 12, cell_y: 30, weight: 4 }],
    elements: [],
  })
  journey.mockResolvedValue({
    athleteId: 'a-1',
    summary: { sessions: 2, pageviews: 9, clicks: 4, conversions: 1 },
    pages: [{ path: '/afiliarse', pageviews: 5 }],
    elements: [{ element_selector: '#cta-afiliarme', label: 'Afiliarme', clicks: 3 }],
    timeline: [],
  })
  operationalSummary.mockResolvedValue({
    engagedVisitors: 18,
    access: { total: 7, byGate: [] },
    keyActions: [],
  })
  operationalAlerts.mockResolvedValue([])
  failureReasons.mockResolvedValue([])
  accessMetrics.mockResolvedValue({
    succeeded: { events: 736, people: 303, athletes: 290, staff: 13 },
    failed: { events: 77, people: 15, athletes: 7, staff: 15 },
    accountsCreated: 452,
    failureRate: 0.0947,
    blockedPeople: 15,
    series: [],
    failureReasons: [{ reason: 'invalid_credentials', attempts: 77, people: 15 }],
  })
  live.mockResolvedValue({
    generatedAt: '2026-08-15T13:00:00.000Z',
    windowMinutes: 5,
    visitors: 7,
    sessions: 8,
    identified: 2,
    peakLastHour: 12,
    peakToday: 30,
    visitorsToday: 94,
    series: [{ minute: '2026-08-15T12:59:00.000Z', sessions: 5 }],
    pages: [{ path: '/pitbull', visitors: 4, sessions: 4 }],
    devices: [],
    countries: [],
    referrers: [],
  })
  meetCompetition.mockResolvedValue({
    publishedMeets: 1,
    athletes: 42,
    bestCoefficient: {
      athleteName: 'Lucía Méndez',
      score: 512.4,
      eventSlug: 'pitbull-classic-2026',
      eventTitle: 'Pitbull Classic 2026',
    },
    meets: [
      {
        slug: 'pitbull-classic-2026',
        title: 'Pitbull Classic 2026',
        athletes: 42,
        bestCoefficient: { athleteName: 'Lucía Méndez', score: 512.4 },
      },
    ],
  })
  eventResults.mockResolvedValue({
    sheet: { status: 'published' },
    rows: [{ athleteName: 'Lucía Méndez' }],
    analytics: {
      bestCoefficient: { athleteName: 'Lucía Méndez', score: 512.4 },
      bestTotal: { athleteName: 'Lucía Méndez', markKg: 410 },
      bestSquat: { athleteName: 'Lucía Méndez', markKg: 160 },
      bestBench: { athleteName: 'Martín Ríos', markKg: 120 },
      bestDeadlift: { athleteName: 'Lucía Méndez', markKg: 190 },
      counts: { lifters: 42, bySex: { M: 28, F: 14 } },
      quality: { missingSex: 0, missingBodyweight: 0, mastersMissingAge: 0 },
      standards: { available: false, reason: 'official_table_pending', best: null },
    },
  })
  eventReport.mockResolvedValue({
    event: { slug: 'pitbull-classic-2026', title: 'Pitbull Classic', status: 'finalizado' },
    registrations: { total: 251, confirmed: 248 },
    tickets: { paid: 376, ordersApproved: 275, collectedArs: 6338001 },
    checkIns: {
      total: 665,
      athletes: 298,
      spectators: 367,
      byDay: [{ day: '2026-12-12', entries: 348, athletes: 178, spectators: 170 }],
    },
    pages: { pageviews: 3698, byPath: [{ path: '/pitbull', pageviews: 2812 }] },
  })
  timeseries.mockResolvedValue({
    series: [
      { day: '2026-08-13', visitors: 8, sessions: 9, pageviews: 20 },
      { day: '2026-08-14', visitors: 25, sessions: 30, pageviews: 61 },
      { day: '2026-08-15', visitors: 12, sessions: 14, pageviews: 33 },
    ],
    peak: { day: '2026-08-14', visitors: 25, pageviews: 61, sessions: 30 },
    firstDay: '2026-08-13',
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('carga del informe', () => {
  const pulse = () => document.querySelector('.admin-analytics__pulse')

  it('volver a la sección muestra el informe al instante, sin pedirlo de nuevo', async () => {
    const first = renderSection()
    await waitFor(() => expect(pulse()).toBeTruthy())
    expect(overview).toHaveBeenCalledTimes(2)
    first.unmount()

    renderSection()
    // Sin "Cargando…": el informe está en memoria y es reciente.
    expect(screen.queryByText('Cargando analítica…')).toBeNull()
    expect(pulse()).toBeTruthy()
    await waitFor(() => expect(overview).toHaveBeenCalledTimes(2))
  })

  it('al cambiar de período conserva lo anterior atenuado hasta que llega el nuevo', async () => {
    renderSection()
    await waitFor(() => expect(pulse()).toBeTruthy())

    let release
    overview.mockImplementationOnce(
      () => new Promise((resolve) => {
        release = () => resolve({ visitors: 77, pageviews: 300, sessions: 90, bounceRate: 0.3 })
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Últimos 7 días' }))

    await waitFor(() =>
      expect(document.querySelector('.admin-analytics.is-updating')).toBeTruthy(),
    )
    expect(screen.queryByText('Cargando analítica…')).toBeNull()
    expect(pulse()).toBeTruthy()

    release()
    await waitFor(() =>
      expect(document.querySelector('.admin-analytics.is-updating')).toBeNull(),
    )
  })

  it('si falla la actualización, deja lo que había y lo avisa', async () => {
    renderSection()
    await waitFor(() => expect(pulse()).toBeTruthy())

    overview.mockRejectedValueOnce(new Error('No se pudo leer el resumen.'))
    fireEvent.click(screen.getByRole('button', { name: /actualizar/i }))

    expect(await screen.findByText('No se pudo leer el resumen.')).toBeTruthy()
    expect(pulse()).toBeTruthy()
  })
})

describe('cabecera y cifras', () => {
  it('muestra el período y las cifras en una sola ficha', async () => {
    overview.mockResolvedValue({
      visitors: 40,
      pageviews: 120,
      sessions: 55,
      bounceRate: 0.4,
      avgDurationSeconds: 317,
      interactions: 5011,
    })
    renderSection()

    expect(await screen.findByRole('button', { name: 'Últimos 30 días' })).toBeTruthy()
    const pulse = document.querySelector('.admin-analytics__pulse')
    expect(pulse).toBeTruthy()
    expect(pulse.textContent).toContain('Visitantes únicos')
    expect(pulse.textContent).toContain('40')

    const secondary = pulse.querySelector('.admin-analytics__stat-grid--secondary')
    expect(secondary).toBeTruthy()
    expect(secondary.textContent).toContain('Sesiones')
    expect(secondary.textContent).toContain('55')
    expect(secondary.textContent).toContain('Duración promedio')
    expect(secondary.textContent).toContain('5m 17s')
    expect(secondary.textContent).toContain('Interacciones')
    // Los números siguen el idioma de la app (es-AR agrupa miles con punto), no
    // el del navegador: antes el tile mostraba `5,011`.
    expect(secondary.textContent).toContain('5.011')
  })

  it('muestra las sesiones con atención y el criterio con el que se cuentan', async () => {
    // Un absoluto suelto no dice nada: 34 sesiones con atención sobre 55 es una
    // lectura distinta según el corte, y el corte tiene que estar a la vista.
    overview.mockReset()
    overview.mockResolvedValue({
      visitors: 40,
      pageviews: 120,
      sessions: 55,
      engagedSessions: 34,
      engagementRate: 0.6182,
      avgActiveSeconds: 72,
      avgDurationSeconds: 318,
      interactions: 210,
    })

    renderSection()

    const pulse = await waitFor(() => {
      const node = document.querySelector('.admin-analytics__pulse')
      expect(node.textContent).toContain('Sesiones con atención')
      return node
    })
    expect(pulse.textContent).toContain('34')
    expect(pulse.textContent).toContain('61,8%')
    expect(pulse.textContent).toContain('10s a la vista')
    expect(pulse.textContent).toContain('Atención media')
    expect(pulse.textContent).toContain('1m 12s')
    expect(pulse.textContent).toContain('Tiempo con la pestaña abierta')
  })

  it('sin tiempo activo registrado lo dice, en vez de mostrar cero', async () => {
    // El histórico anterior a la medición tiene `avgActiveSeconds` en 0, y un
    // cero ahí se lee como "nadie prestó atención" y no como "todavía no se
    // medía".
    overview.mockReset()
    overview.mockResolvedValue({
      visitors: 40,
      pageviews: 120,
      sessions: 55,
      engagedSessions: 20,
      engagementRate: 0.3636,
      avgActiveSeconds: 0,
      avgDurationSeconds: 318,
      interactions: 210,
    })

    renderSection()

    const summary = await waitFor(() => {
      const node = document.querySelector('.admin-analytics__summary')
      expect(node).toBeTruthy()
      return node
    })
    expect(summary.textContent).toContain('todavía no lo tiene')
    expect(summary.textContent).not.toContain('Atención media')
  })
})

describe('comparación entre períodos', () => {
  it('muestra la variación de cada métrica contra el período inmediatamente anterior', async () => {
    // El overview se pide dos veces: período actual y el tramo previo de igual
    // largo. `mockResolvedValueOnce` distingue una llamada de la otra por orden.
    overview.mockReset()
    overview
      .mockResolvedValueOnce({ visitors: 60, pageviews: 120, sessions: 55, bounceRate: 0.4 })
      .mockResolvedValueOnce({ visitors: 40, pageviews: 120, sessions: 40, bounceRate: 0.2 })

    renderSection()

    const pulse = await waitFor(() => {
      const node = document.querySelector('.admin-analytics__pulse')
      expect(node.textContent).toContain('60')
      return node
    })
    // (60 - 40) / 40 = +50%; sin cambio en pageviews no debería marcar variación.
    expect(pulse.textContent).toContain('+50%')
  })

  it('no muestra variación cuando no hay período anterior con el que comparar', async () => {
    overview.mockReset()
    overview
      .mockResolvedValueOnce({ visitors: 60, pageviews: 120, sessions: 55, bounceRate: 0.4 })
      .mockResolvedValueOnce({ visitors: 0, pageviews: 0, sessions: 0, bounceRate: 0 })

    renderSection()

    const pulse = await waitFor(() => {
      const node = document.querySelector('.admin-analytics__pulse')
      expect(node.textContent).toContain('60')
      return node
    })
    expect(document.querySelector('.admin-analytics__stat-delta')).toBeNull()
  })
})

describe('motivos de rechazo de pago', () => {
  it('sin permiso de pagos ni siquiera se pide', async () => {
    renderSection({ canViewPaymentFailures: false })
    await waitFor(() => expect(overview).toHaveBeenCalled())

    expect(failureReasons).not.toHaveBeenCalled()
    expect(screen.queryByText('Motivos de rechazo de pago')).toBeNull()
  })

  it('con permiso muestra el ranking de motivos, ordenado como llega del backend', async () => {
    failureReasons.mockResolvedValue([
      { code: 'AMOUNT_MISMATCH', title: 'El monto no coincide con la preferencia', severity: 'blocker', count: 5 },
      { code: 'CARD_DECLINED', title: 'Tarjeta rechazada por el banco', severity: 'expected', count: 2 },
    ])

    renderSection({ canViewPaymentFailures: true })

    expect(await screen.findByText('El monto no coincide con la preferencia')).toBeTruthy()
    expect(screen.getByText('Tarjeta rechazada por el banco')).toBeTruthy()
    expect(screen.getByText('5 casos')).toBeTruthy()
  })

  it('sin fallas en el período muestra el estado vacío', async () => {
    renderSection({ canViewPaymentFailures: true })

    await waitFor(() => expect(failureReasons).toHaveBeenCalled())
    expect(
      await screen.findByText('Sin fallas de pago registradas en este período.'),
    ).toBeTruthy()
  })
})

describe('geometría del mapa de calor', () => {
  it('la caja toma el alto real del documento, no un cuadrado', async () => {
    renderSection()
    await openTab('Páginas')

    const svg = await waitFor(() => {
      const node = document.querySelector('.admin-analytics__heatmap svg')
      expect(node).toBeTruthy()
      return node
    })

    // 40 de ancho × 40 × 4.236 de alto: la proporción de la página medida.
    expect(svg.getAttribute('viewBox')).toBe(`0 0 40 ${40 * 4.236}`)
    // `none` estiraba la grilla hasta llenar la caja, que era justamente el bug.
    expect(svg.getAttribute('preserveAspectRatio')).toBe('xMidYMin meet')

    const rect = svg.querySelector('rect')
    // La celda se escala en Y para cubrir su franja del documento.
    expect(rect.getAttribute('height')).toBe('4.236')
    expect(rect.getAttribute('y')).toBe(String(30 * 4.236))
  })

  it('sin proporción guardada cae a 1:1 y lo avisa en vez de inventar una forma', async () => {
    heatmap.mockResolvedValue({
      path: '/',
      grid: 40,
      total: 3,
      max: 2,
      aspectRatio: null,
      aspectSamples: 0,
      cells: [{ cell_x: 1, cell_y: 2, weight: 2 }],
      elements: [],
    })

    renderSection()
    await openTab('Páginas')

    const svg = await waitFor(() => {
      const node = document.querySelector('.admin-analytics__heatmap svg')
      expect(node).toBeTruthy()
      return node
    })
    expect(svg.getAttribute('viewBox')).toBe('0 0 40 40')
    expect(document.querySelector('.admin-analytics__heatmap figcaption').textContent).toContain(
      'sin proporción de página guardada',
    )
  })

  it('cambiar de dispositivo vuelve a pedir el mapa con ese filtro', async () => {
    renderSection()
    await openTab('Páginas')
    await waitFor(() => expect(heatmap).toHaveBeenCalled())

    const mobileButton = await screen.findByRole('button', { name: 'Móvil' })
    mobileButton.click()

    await waitFor(() =>
      expect(heatmap).toHaveBeenCalledWith(
        expect.objectContaining({ deviceType: 'mobile' }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    )
  })
})

describe('destacados del período', () => {
  it('muestra las afiliaciones acreditadas aparte del embudo online', async () => {
    renderSection()
    expect(await screen.findByText('Afiliaciones acreditadas')).toBeTruthy()
    expect(screen.getByText('22 por transferencia · 2 online · 1 en efectivo.')).toBeTruthy()
    expect(screen.getByText('Embudo online')).toBeTruthy()
  })

  it('separa el formulario que no abrió checkout de la orden pendiente', async () => {
    funnel.mockResolvedValue([
      { step_index: 1, step_name: 'landing_view', visitors: 902 },
      { step_index: 2, step_name: 'membership_view', visitors: 410 },
      { step_index: 3, step_name: 'membership_checkout_opened', visitors: 164 },
      { step_index: 4, step_name: 'membership_payment_submitted', visitors: 97 },
      { step_index: 5, step_name: 'membership_payment_approved', visitors: 81 },
    ])
    renderSection()

    expect(await screen.findByText('Formularios que no llegaron a ser una venta')).toBeTruthy()
    expect(
      screen.getByText('246 personas vieron el formulario y no abrieron el checkout.'),
    ).toBeTruthy()
    expect(
      screen.getByText(
        '67 abrieron el checkout y no enviaron el pago. Esas órdenes se leen como Pendiente.',
      ),
    ).toBeTruthy()
  })
})

describe('informe del evento', () => {
  const events = [
    { slug: 'barbell-classic-2026', title: 'Barbell Classic 2026', status: 'inscripcion_abierta' },
    { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026', status: 'finalizado' },
  ]

  it('no pide el evento hasta abrir la pestaña y muestra las cifras del meet', async () => {
    renderSection({ events, canViewPaymentFailures: true })
    await waitFor(() => expect(overview).toHaveBeenCalled())
    expect(eventReport).not.toHaveBeenCalled()

    await openTab('Evento')

    expect(await screen.findByText('Inscripciones confirmadas')).toBeTruthy()
    expect(screen.getByText('248')).toBeTruthy()
    expect(screen.getByText('376')).toBeTruthy()
    expect(screen.getByText('Cobrado en entradas')).toBeTruthy()
    expect(eventReport).toHaveBeenCalledWith('pitbull-classic-2026')
    expect(screen.queryByText('Visitantes únicos')).toBeNull()
  })

  it('sin permiso de cobros no muestra lo cobrado', async () => {
    renderSection({ events, canViewPaymentFailures: false })
    await openTab('Evento')
    expect(await screen.findByText('Inscripciones confirmadas')).toBeTruthy()
    expect(screen.queryByText('Cobrado en entradas')).toBeNull()
  })

  it('con permiso de resultados abre el evento y no mezcla la planilla en el informe', async () => {
    renderSection({ events, canViewMeetResults: true })
    expect(await screen.findByText('Competencia publicada')).toBeTruthy()
    expect(meetCompetition).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Ver analítica' }))
    expect(await screen.findByText('Inscripciones confirmadas')).toBeTruthy()
    expect(eventReport).toHaveBeenCalledWith('pitbull-classic-2026')
    expect(screen.getByText('Finalizado')).toBeTruthy()
    expect(screen.getByText('Acumulado')).toBeTruthy()
    expect(screen.queryByText('Coeficiente')).toBeNull()
    expect(screen.queryByText('Sentadilla')).toBeNull()
  })
})

describe('lo más usado', () => {
  it('muestra clicks y personas, y agrupa cuando el elemento vive en varias rutas', async () => {
    renderSection()
    await waitFor(() => expect(overview).toHaveBeenCalled())
    expect(elements).not.toHaveBeenCalled()
    expect(flows).not.toHaveBeenCalled()

    await openTab('Uso')

    const ranking = await waitFor(() => {
      const node = document.querySelector('.admin-analytics__ranking')
      expect(node).toBeTruthy()
      return node
    })
    expect(ranking.textContent).toContain('Afiliarme')
    expect(ranking.textContent).toContain('91')
    expect(ranking.textContent).toContain('44 personas')
    expect(ranking.textContent).toContain('en 3 páginas')
    expect(ranking.textContent).toContain('clics')
  })
})

describe('límite del recorrido identificado', () => {
  it('no se ofrece sin el permiso de identidad', async () => {
    renderSection({ canViewIdentity: false })
    await waitFor(() => expect(overview).toHaveBeenCalled())
    expect(screen.queryByRole('tab', { name: 'Atleta' })).toBeNull()
    expect(document.querySelector('.admin-analytics__journey-search')).toBeNull()
    expect(journey).not.toHaveBeenCalled()
  })

  it('con permiso avisa que la consulta queda registrada antes de buscar', async () => {
    renderSection({ canViewIdentity: true })
    await openTab('Atleta')

    const notice = await waitFor(() => {
      const node = document.querySelector('.admin-analytics__notice')
      expect(node).toBeTruthy()
      return node
    })
    expect(notice.textContent).toContain('queda registrada en Auditoría')
    // No carga sola: hay que elegir a alguien.
    expect(journey).not.toHaveBeenCalled()
  })
})

describe('alertas accionables', () => {
  it('no muestra en Analítica el aviso de comprobante pendiente', async () => {
    operationalAlerts.mockResolvedValue([{
      kind: 'transfer_overdue',
      entity_id: 'order-1',
      subject: 'MORD-1',
      detail: 'Comprobante pendiente de validación por más de 48 horas',
    }])
    renderSection()

    expect((await screen.findAllByText('Visitantes únicos')).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /revisar y resolver/i })).toBeNull()
    expect(screen.queryByText(/MORD-1/)).toBeNull()
  })
})

describe('tráfico diario y calendario', () => {
  it('el gráfico llega con la serie y los tiles marcan pico y extremos del período', async () => {
    renderSection()

    const block = await waitFor(() => {
      const node = document.querySelector('#analytics-traffic').closest('section')
      expect(node).toBeTruthy()
      return node
    })

    expect(timeseries).toHaveBeenCalledWith({ days: 30 })
    expect(block.querySelector('.admin-analytics__traffic-chart')).toBeTruthy()
    expect(block.textContent).toContain('Pico histórico')
    expect(block.textContent).toContain('25')
    expect(block.textContent).toContain('Mejor día del período')
    expect(block.textContent).toContain('Día más bajo con tráfico')
    expect(block.textContent).toContain('8')
  })

  it('sin serie el bloque degradan a su vacío sin tumbar el informe', async () => {
    timeseries.mockResolvedValue({ series: [], peak: null, firstDay: null })

    renderSection()

    const block = await waitFor(() => {
      const node = document.querySelector('#analytics-traffic').closest('section')
      expect(node).toBeTruthy()
      return node
    })
    expect(block.textContent).toContain('Sin visitas registradas en este período.')
  })

  it('el calendario muestra el mes del último dato y abre el detalle del día', async () => {
    renderSection()

    const calendar = await waitFor(() => {
      const node = document.querySelector('.admin-analytics__calendar')
      expect(node).toBeTruthy()
      return node
    })

    // El mes inicial es el del último día de la serie (agosto 2026).
    expect(calendar.querySelector('.admin-analytics__calendar-title').textContent).toContain(
      '2026',
    )

    const dayButton = calendar.querySelector(
      '.admin-analytics__calendar-day.is-peak',
    )
    expect(dayButton).toBeTruthy()
    fireEvent.click(dayButton)

    const detail = await waitFor(() => {
      const node = document.querySelector('.admin-analytics__calendar-detail')
      expect(node).toBeTruthy()
      return node
    })
    expect(detail.textContent).toContain('Récord histórico')
    expect(detail.textContent).toContain('25')
  })
})
