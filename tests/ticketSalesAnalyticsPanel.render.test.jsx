import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import MotionProvider from '../src/motion/MotionProvider.tsx'
import { resetResourceCache } from '../src/lib/resourceCache.js'

/**
 * Las claves de i18n de este panel viven en `admin.ticketSalesAnalysis.*`
 * (`admin.es.js`/`admin.en.js`). El render por defecto de `I18nProvider` es
 * español (`src/i18n/I18nProvider.jsx`), así que estos tests verifican
 * contra el texto real en español.
 */

const fetchSummary = vi.fn()

vi.mock('../src/services/ticketSalesAnalyticsService.js', () => ({
  fetchTicketSalesSummary: (...args) => fetchSummary(...args),
}))

const TicketSalesAnalyticsPanel = (
  await import('../src/components/admin/TicketSalesAnalyticsPanel.jsx')
).default

beforeAll(() => {
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })
  }
})

afterEach(() => {
  cleanup()
  fetchSummary.mockReset()
  // El panel guarda lo leído por evento: cada caso arranca sin caché.
  resetResourceCache()
})

const EVENTS = [
  {
    slug: 'pitbull-classic-2026',
    title: 'Pitbull Classic 2026',
    ticketTypes: [{ id: 'tt-general', name: 'General', active: true }],
  },
]

function summaryFixture(overrides = {}) {
  return {
    event: { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' },
    capacity: {
      byType: [{ ticketTypeId: 'tt-general', name: 'General', quota: 100, sold: 40, reserved: 45, pending: 5 }],
      totals: { sold: 40, reserved: 45, pending: 5, eventLimit: 100, remaining: 55 },
    },
    revenue: {
      byCurrency: [{ currency: 'ARS', amount: 400000, orders: 40 }],
      byChannel: [
        { key: 'mercado_pago', currency: 'ARS', amount: 300000, orders: 30 },
        { key: 'cash_pitbull', currency: 'ARS', amount: 100000, orders: 10 },
      ],
    },
    daily: [
      { date: '2026-03-01', count: 3 },
      { date: '2026-03-02', count: 7 },
    ],
    rangeDays: 30,
    ...overrides,
  }
}

function renderPanel(props = {}) {
  return render(
    <I18nProvider>
      <MotionProvider>
        <TicketSalesAnalyticsPanel events={EVENTS} {...props} />
      </MotionProvider>
    </I18nProvider>,
  )
}

describe('TicketSalesAnalyticsPanel', () => {
  it('sin eventos con entradas configuradas, no pide nada al servicio', () => {
    renderPanel({ events: [] })
    expect(fetchSummary).not.toHaveBeenCalled()
    expect(screen.getByText('Sin eventos con entradas configuradas')).toBeTruthy()
  })

  it('elige el primer evento con entradas por defecto y pide su resumen', async () => {
    fetchSummary.mockResolvedValue(summaryFixture())
    renderPanel()
    await waitFor(() => expect(fetchSummary).toHaveBeenCalledWith('pitbull-classic-2026'))
  })

  it('muestra vendidas, pendientes, cupo restante y recaudado ARS', async () => {
    fetchSummary.mockResolvedValue(summaryFixture())
    renderPanel()

    await waitFor(() => expect(screen.queryByText(/cargando/i)).toBeNull())

    expect(screen.getByText('40')).toBeTruthy() // vendidas
    expect(screen.getByText('5')).toBeTruthy() // pendientes
    expect(screen.getByText('55')).toBeTruthy() // cupo restante
    expect(screen.getByText('$ 400.000')).toBeTruthy() // recaudado ARS (money())
  })

  it('una moneda distinta de ARS (Wise) se muestra aparte, no sumada', async () => {
    fetchSummary.mockResolvedValue(
      summaryFixture({
        revenue: {
          byCurrency: [
            { currency: 'ARS', amount: 400000, orders: 40 },
            { currency: 'USD', amount: 120, orders: 2 },
          ],
          byChannel: [
            { key: 'mercado_pago', currency: 'ARS', amount: 300000, orders: 30 },
            { key: 'cash_pitbull', currency: 'ARS', amount: 100000, orders: 10 },
            { key: 'wise_transfer', currency: 'USD', amount: 120, orders: 2 },
          ],
        },
      }),
    )
    renderPanel()

    await waitFor(() => expect(screen.queryByText(/cargando/i)).toBeNull())

    expect(screen.getByText('$ 400.000')).toBeTruthy()
    expect(screen.getByText('US$ 120,00')).toBeTruthy()
    // El bloque "por canal" (ARS) no incluye la fila de Wise (USD).
    const byChannelBlock = screen.getByText('Por medio de pago').closest('section')
    expect(within(byChannelBlock).queryByText('US$ 120,00')).toBeNull()
  })

  it('acorta el nombre del tipo y cuenta las ventas por medio', async () => {
    fetchSummary.mockResolvedValue(
      summaryFixture({
        capacity: {
          byType: [
            {
              ticketTypeId: 'tt-day',
              name: 'PÚBLICO GENERAL 1 DÍA (Incluye el ingreso solamente para un día del evento)',
              quota: 100,
              sold: 2,
              reserved: 2,
              pending: 0,
            },
          ],
          totals: { sold: 2, reserved: 2, pending: 0, eventLimit: 100, remaining: 98 },
        },
      }),
    )
    renderPanel()

    await waitFor(() => expect(screen.queryByText(/cargando/i)).toBeNull())

    expect(screen.getByText('PÚBLICO GENERAL 1 DÍA')).toBeTruthy()
    expect(screen.getByText('Incluye el ingreso solamente para un día del evento')).toBeTruthy()
    expect(screen.getByText('30 ventas')).toBeTruthy()
    expect(screen.getByText('Pitbull Classic 2026')).toBeTruthy()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('la barra de cada tipo mide cuánto de SU cupo se vendió, no contra el tipo que más vendió', async () => {
    fetchSummary.mockResolvedValue(
      summaryFixture({
        capacity: {
          byType: [
            { ticketTypeId: 'tt-a', name: 'General', quota: 300, sold: 214, reserved: 214, pending: 0 },
            { ticketTypeId: 'tt-b', name: 'Entrenador', quota: 40, sold: 36, reserved: 36, pending: 0 },
            { ticketTypeId: 'tt-c', name: 'Libre', quota: null, sold: 10, reserved: 10, pending: 0 },
          ],
          totals: { sold: 260, reserved: 260, pending: 0, eventLimit: 340, remaining: 80 },
        },
      }),
    )
    const { container } = renderPanel()
    await waitFor(() => expect(screen.queryByText(/cargando/i)).toBeNull())

    const fills = [...container.querySelectorAll('.admin-analytics__bar-list-fill')]
      .slice(0, 3)
      .map((node) => Number(node.style.getPropertyValue('--bar-fill')))

    expect(fills[0]).toBeCloseTo(214 / 300, 3)
    // 36 de 40 es casi agotado: antes se dibujaba al 17% por compararlo con el otro tipo.
    expect(fills[1]).toBeCloseTo(36 / 40, 3)
    // Sin cupo no hay con qué compararlo: queda relativo al grupo, como antes.
    expect(fills[2]).toBeCloseTo(10 / 214, 3)
  })

  it('sin ninguna venta todavía, muestra el estado vacío en vez de tiles en cero', async () => {
    fetchSummary.mockResolvedValue(
      summaryFixture({
        capacity: { byType: [], totals: { sold: 0, reserved: 0, pending: 0, eventLimit: 100, remaining: 100 } },
        daily: [],
      }),
    )
    renderPanel()

    await waitFor(() => expect(screen.getByText('Todavía no hay ventas')).toBeTruthy())
  })

  it('un error de carga ofrece reintentar', async () => {
    fetchSummary.mockRejectedValueOnce(new Error('offline'))
    renderPanel()

    await waitFor(() => expect(screen.getByText('offline')).toBeTruthy())

    fetchSummary.mockResolvedValueOnce(summaryFixture())
    screen.getByRole('button', { name: /reintentar|retry/i }).click()

    await waitFor(() => expect(fetchSummary).toHaveBeenCalledTimes(2))
  })
})
