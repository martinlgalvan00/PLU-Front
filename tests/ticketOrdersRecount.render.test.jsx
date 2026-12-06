import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

/**
 * Recuento de Entradas: el período viaja a la consulta, los totales son los
 * del filtro entero y la planilla exporta ese mismo filtro sin el tope.
 */

const listTicketOrders = vi.fn()
vi.mock('../src/services/ticketApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  listTicketOrders: (...args) => listTicketOrders(...args),
  getTicketPaymentProofUrl: vi.fn(async () => null),
}))
vi.mock('../src/services/exportService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  createSpreadsheet: vi.fn(),
}))

const { createSpreadsheet } = await import('../src/services/exportService.js')
const TicketOrdersSection = (await import('../src/pages/admin/TicketOrdersSection.jsx')).default

beforeAll(() => {
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })
  }
  if (typeof window.ResizeObserver === 'undefined') {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

afterEach(() => {
  cleanup()
  listTicketOrders.mockReset()
  vi.clearAllMocks()
})

const ORDER = {
  orderId: 'ord-1',
  reference: 'TORD-1',
  amount: 15000,
  currency: 'ARS',
  status: 'aprobado',
  provider: 'manual',
  manualPaymentChannel: 'bank_transfer',
  paymentProofPath: 'ord-1/c.jpg',
  createdAt: '2026-11-02T12:00:00.000Z',
  eventSlug: 'pitbull',
  eventTitle: 'Pitbull Classic',
  ticketCount: 2,
  attendees: [{ name: 'Camila', dni: '30111222' }],
  buyerName: 'Camila Rearte',
  buyerEmail: 'compra@example.com',
}

const COUNTS = { pending: 0, aprobado: 1, rechazado: 0, cancelado: 0, all: 1 }
const TOTALS = {
  count: 321,
  amounts: { ARS: 450000 },
  byStatus: {
    aprobado: { count: 300, amounts: { ARS: 400000 } },
    pendiente: { count: 21, amounts: { ARS: 50000 } },
  },
}

function renderSection() {
  listTicketOrders.mockResolvedValue({ orders: [ORDER], counts: COUNTS, totals: TOTALS })
  return render(
    <I18nProvider>
      <TicketOrdersSection canEdit events={[]} pendingTicketOrders={[]} />
    </I18nProvider>,
  )
}

describe('Entradas: recuento', () => {
  it('pide los totales y los muestra separados por estado', async () => {
    renderSection()
    const totals = await screen.findByLabelText('Totales del filtro')
    expect(totals.textContent).toContain('321 órdenes')
    expect(totals.textContent).toMatch(/Acreditado \$\s?400\.000/)
    expect(totals.textContent).toMatch(/Por acreditar \$\s?50\.000/)
    expect(listTicketOrders.mock.calls[0][0]).toMatchObject({ withTotals: true, limit: 200 })
  })

  it('el período viaja a la consulta', async () => {
    renderSection()
    await screen.findByLabelText('Totales del filtro')
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-11-30' } })
    await waitFor(() =>
      expect(listTicketOrders).toHaveBeenLastCalledWith(
        expect.objectContaining({ to: '2026-11-30' }),
      ),
    )
  })

  it('exporta el filtro completo a una planilla', async () => {
    renderSection()
    await screen.findByLabelText('Totales del filtro')
    // La cola vacía se ensancha sola a "Todas" y recarga (sort 'recent'). El
    // botón se desactiva durante esa carga: si se clickea antes de que arranque,
    // el clic puede caer con el botón ya desactivado y no exportar nada.
    await waitFor(() =>
      expect(listTicketOrders).toHaveBeenCalledWith(expect.objectContaining({ sort: 'recent' })),
    )
    const button = screen.getByRole('button', { name: 'Exportar Excel' })
    await waitFor(() => expect(button.disabled).toBe(false))
    fireEvent.click(button)
    await waitFor(() => expect(createSpreadsheet).toHaveBeenCalledTimes(1))
    // La cola vacía se ensancha sola a "Todas": la exportación es la llamada con `all`.
    const exportCall = listTicketOrders.mock.calls.map(([params]) => params).find((p) => p.all)
    expect(exportCall).toBeTruthy()
    expect(exportCall).not.toHaveProperty('limit')
    const [filename, rows] = createSpreadsheet.mock.calls[0]
    expect(filename).toBe('entradas-todo.xls')
    expect(rows[0]).toMatchObject({
      Comprador: 'Camila Rearte',
      Evento: 'Pitbull Classic',
      Entradas: 2,
      Canal: 'Transferencia',
      Monto: 15000,
      Referencia: 'TORD-1',
    })
  })
})
