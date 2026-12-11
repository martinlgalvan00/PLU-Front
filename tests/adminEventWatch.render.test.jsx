import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import AdminEventWatch from '../src/components/admin/AdminEventWatch.jsx'
import AdminEventSecurityChapters from '../src/components/admin/AdminEventSecurityChapters.jsx'

afterEach(cleanup)

const MIN = 60_000
const ago = (ms) => new Date(Date.now() - ms).toISOString()

function commandCenter() {
  return {
    serverNow: new Date().toISOString(),
    people: { spectatorsInToday: 140, competitorsInToday: 38, ticketsIssued: 250 },
    rate: {
      minutes: 60,
      series: [
        { minute: ago(3 * MIN), count: 5 },
        { minute: ago(2 * MIN), count: 7 },
        { minute: ago(MIN), count: 2 },
      ],
    },
    attempts: { rejectedOffline: 0, paperRejected: 0, offline: 4 },
    stations: [
      { station: 'santi', label: 'Santi Gómez · santi@plu.test', gate: 'Puerta norte', lastScanAt: ago(MIN), scansLast15: 9 },
      { station: 'lucia', label: 'Lucía Paz · lucia@plu.test', gate: 'Puerta sur', lastScanAt: ago(22 * MIN), scansLast15: 0 },
    ],
  }
}

function scanReport() {
  return {
    summary: {
      total: 80,
      previewed: 0,
      rejected: 6,
      byOutcome: [
        { outcome: 'checked_in', count: 74 },
        { outcome: 'already_used', count: 4 },
        { outcome: 'wrong_zone', count: 2 },
      ],
    },
    recent: [
      { id: 's1', outcome: 'already_used', scannedAt: ago(2 * MIN), gate: 'Puerta norte', credentialLabel: 'Entrada general' },
      { id: 's2', outcome: 'checked_in', scannedAt: ago(2 * MIN), gate: 'Puerta norte' },
    ],
  }
}

function sales() {
  return {
    capacity: { totals: { sold: 236, reserved: 244, pending: 8, eventLimit: 260, remaining: 16 }, byType: [] },
    revenue: { byCurrency: [{ currency: 'ARS', amount: 4_720_000, orders: 180 }] },
    daily: [],
    rangeDays: 90,
  }
}

function pending() {
  return {
    orders: [
      { id: 'o1', eventSlug: 'pitbull-classic-2026', ticketCount: 2, createdAt: ago(25 * MIN), reference: 'PLU-7F2K' },
      { id: 'o2', eventSlug: 'otro', ticketCount: 1, createdAt: ago(5 * MIN) },
    ],
  }
}

function mount(props = {}, loaderOverrides = {}) {
  const loaders = {
    commandCenter: vi.fn(async () => commandCenter()),
    scanReport: vi.fn(async () => scanReport()),
    sales: vi.fn(async () => sales()),
    pending: vi.fn(async () => pending()),
    incidents: vi.fn(async () => ({ incidents: [] })),
    ...loaderOverrides,
  }
  const view = render(
    <I18nProvider>
      <AdminEventWatch
        eventSlug="pitbull-classic-2026"
        canViewDoor
        canViewSales
        canViewIncidents
        availableSections={['payments', 'cupo']}
        loaders={loaders}
        {...props}
      />
    </I18nProvider>,
  )
  return { ...view, loaders }
}

describe('AdminEventWatch', () => {
  it('con todas las fuentes: veredicto, alertas con su destino, cifras y registro', async () => {
    const onOpenChapter = vi.fn()
    const onOpenSection = vi.fn()
    const { loaders } = mount({ onOpenChapter, onOpenSection })

    // Puesto quieto, transferencia por validar y cupo (quedan 16 de 260: 6%).
    expect(await screen.findByRole('heading', { level: 3, name: '3 cosas para mirar' })).toBeTruthy()
    const alerts = screen.getByRole('list', { name: 'Para atender' })
    expect(within(alerts).getByText('1 puesto dejó de escanear')).toBeTruthy()
    expect(within(alerts).getByText('Cupo casi agotado')).toBeTruthy()
    expect(within(alerts).getByText('Evento: quedan 16 de 260')).toBeTruthy()
    expect(within(alerts).getByText(/Lucía Paz: sin escaneos desde las/)).toBeTruthy()
    expect(within(alerts).getByText('1 transferencia por validar')).toBeTruthy()

    fireEvent.click(within(alerts).getByRole('button', { name: 'Ver equipo' }))
    expect(onOpenChapter).toHaveBeenCalledWith('team')
    fireEvent.click(within(alerts).getByRole('button', { name: 'Ver pagos' }))
    expect(onOpenSection).toHaveBeenCalledWith('payments')
    fireEvent.click(within(alerts).getByRole('button', { name: 'Ver cupo' }))
    expect(onOpenSection).toHaveBeenCalledWith('cupo')

    expect(screen.getByText('Entradas vendidas')).toBeTruthy()
    expect(screen.getByText('236')).toBeTruthy()
    expect(screen.getByText('178')).toBeTruthy()
    expect(screen.getByText('Ya ingresó 4 · Otra zona 2')).toBeTruthy()
    expect(screen.getByText('de 2 que escanearon hoy')).toBeTruthy()

    const feed = screen.getByRole('region', { name: 'Qué está pasando' })
    expect(within(feed).getByText(/No pasó: Ya ingresó/)).toBeTruthy()
    expect(within(feed).getByText('Lucía Paz dejó de escanear en Puerta sur')).toBeTruthy()
    expect(within(feed).getByText('2 entradas · PLU-7F2K')).toBeTruthy()

    // Un solo pedido por fuente al abrir; el informe va por la última hora.
    expect(loaders.commandCenter).toHaveBeenCalledTimes(1)
    expect(loaders.scanReport).toHaveBeenCalledTimes(1)
    const [, window] = loaders.scanReport.mock.calls[0]
    expect(Date.parse(window.until) - Date.parse(window.from)).toBe(61 * MIN)
    expect(loaders.sales).toHaveBeenCalledWith('pitbull-classic-2026', { days: 90 })
  })

  it('si cae una fuente, su bloque lo dice y el resto sigue', async () => {
    const error = Object.assign(new Error('No se pudo contactar al servidor.'), { status: 0 })
    const scanReportLoader = vi.fn(async () => {
      throw error
    })
    mount({}, { scanReport: scanReportLoader })

    expect(await screen.findByText('No se pudo actualizar los escaneos')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 3, name: /Hay un problema/ })).toBeTruthy()
    expect(screen.getByText('No se pudo leer')).toBeTruthy()
    // Lo demás sigue con sus datos.
    expect(screen.getByText('236')).toBeTruthy()
    expect(screen.getByText('178')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(scanReportLoader).toHaveBeenCalledTimes(2)
  })

  it('sin permiso de cobros no muestra ventas ni las pide al servidor', async () => {
    const { loaders } = mount({ canViewSales: false })

    expect(await screen.findByRole('heading', { level: 3, name: '1 cosa para mirar' })).toBeTruthy()
    expect(loaders.sales).not.toHaveBeenCalled()
    expect(loaders.pending).not.toHaveBeenCalled()
    expect(screen.queryByText('Entradas vendidas')).toBeNull()
    expect(screen.queryByText(/transferencia por validar/)).toBeNull()
    expect(screen.getByText(/tu cuenta no tiene permiso de cobros/)).toBeTruthy()
  })

  it('anuncia una alerta nueva una sola vez, en una región polite', async () => {
    let orders = []
    mount({}, { pending: vi.fn(async () => ({ orders })) })
    await screen.findByText('236')
    const live = document.querySelector('[aria-live="polite"]')
    expect(live.textContent).toBe('')

    orders = pending().orders
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }))
    await screen.findByText('1 transferencia por validar')
    await waitFor(() =>
      expect(live.textContent).toBe('Nueva alerta del evento: 1 transferencia por validar'),
    )
  })

  it('sin un destino disponible la alerta no ofrece un botón que no lleva a nada', async () => {
    mount({ availableSections: [] })
    await screen.findByText('1 transferencia por validar')
    expect(screen.queryByRole('button', { name: 'Ver pagos' })).toBeNull()
  })
})

describe('AdminEventWatch con la pestaña oculta', () => {
  afterEach(() => {
    delete document.visibilityState
  })

  it('no pide nada mientras está oculta y relee todo al volver', async () => {
    let visibility = 'hidden'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
    const { loaders } = mount()
    await act(async () => {})
    expect(loaders.commandCenter).not.toHaveBeenCalled()
    expect(loaders.sales).not.toHaveBeenCalled()

    visibility = 'visible'
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(() => expect(loaders.commandCenter).toHaveBeenCalledTimes(1))
    expect(loaders.sales).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('236')).toBeTruthy()
  })
})

describe('AdminEventSecurityChapters con contenido que pide otro capítulo', () => {
  it('va al capítulo pedido y deja el foco en su pestaña', () => {
    render(
      <AdminEventSecurityChapters
        ariaLabel="Secciones"
        chapters={[
          {
            id: 'overview',
            label: 'Seguimiento',
            content: ({ openChapter }) => (
              <button type="button" onClick={() => openChapter('team')}>
                Ver equipo
              </button>
            ),
          },
          { id: 'team', label: 'Equipo', content: <p>contenido equipo</p> },
        ]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Ver equipo' }))
    const tab = screen.getByRole('tab', { name: /Equipo/ })
    expect(tab.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(tab)
    expect(screen.getByText('contenido equipo')).toBeTruthy()
  })
})
