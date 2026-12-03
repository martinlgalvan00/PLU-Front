import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

/**
 * Columna "Entrada" de Cobros: qué tipo compró la orden y qué día cubre.
 * Finanzas la necesita para validar el comprobante contra un precio y una jornada.
 */

const listTicketOrders = vi.fn()

vi.mock('../src/services/ticketApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  listTicketOrders: (...args) => listTicketOrders(...args),
  getTicketPaymentProofUrl: vi.fn(async () => '/api/tickets/orders/ord-1/proof'),
}))

const TicketOrdersSection = (await import('../src/pages/admin/TicketOrdersSection.jsx')).default

beforeAll(() => {
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })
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
})

function order(overrides = {}) {
  return {
    orderId: 'ord-1',
    reference: 'TORD-efd6cc7d469138f3',
    amount: 25000,
    currency: 'ARS',
    status: 'pendiente',
    provider: 'manual',
    manualPaymentChannel: 'bank_transfer',
    paymentProofPath: null,
    createdAt: '2026-12-02T21:23:00.000Z',
    eventSlug: 'pitbull-classic-2026',
    eventTitle: 'Pitbull Classic',
    ticketCount: 2,
    attendees: [
      { name: 'Ximena Abril Maidana', dni: '40111222' },
      { name: 'Ximena Abril Maidana', dni: '40111222' },
    ],
    buyerEmail: 'compra@example.com',
    ...overrides,
  }
}

const counts = { pending: 1, aprobado: 0, rechazado: 0, cancelado: 0, all: 1 }

function renderSection() {
  return render(
    <I18nProvider>
      <TicketOrdersSection canEdit events={[]} pendingTicketOrders={[]} />
    </I18nProvider>,
  )
}

describe('TicketOrdersSection · columna Entrada', () => {
  it('muestra el tipo y el día a elegir de un pase de 1 día', async () => {
    listTicketOrders.mockResolvedValue({
      orders: [
        order({
          ticketTypes: [
            {
              name: 'Entrenador 1 Día',
              count: 1,
              days: ['Día 1', 'Día 2'],
              pickOne: true,
              chosenDays: [],
              entered: false,
            },
          ],
        }),
      ],
      counts,
    })
    renderSection()

    await waitFor(() => expect(screen.getAllByText('Entrenador 1 Día').length).toBeGreaterThan(0))
    expect(screen.getAllByText('Día a elegir (Día 1 / Día 2)').length).toBeGreaterThan(0)
    expect(screen.getAllByText('1 entrada · 2 QR').length).toBeGreaterThan(0)
  })

  it('muestra el día elegido y los dos días de un pase de 2 días', async () => {
    listTicketOrders.mockResolvedValue({
      orders: [
        order({
          ticketCount: 1,
          attendees: [{ name: 'Camila Rearte', dni: '30111222' }],
          ticketTypes: [
            { name: 'Público General 1 Día', count: 1, days: ['Día 1', 'Día 2'], pickOne: true, chosenDays: ['Día 2'], entered: false },
          ],
        }),
        order({
          orderId: 'ord-2',
          reference: 'TORD-2',
          ticketCount: 1,
          attendees: [{ name: 'Juan Pérez', dni: '28999888' }],
          ticketTypes: [
            { name: 'Público General 2 Días', count: 1, days: ['Día 1', 'Día 2'], pickOne: false, chosenDays: [], entered: false },
          ],
        }),
      ],
      counts: { ...counts, all: 2 },
    })
    renderSection()

    await waitFor(() => expect(screen.getAllByText('Día 2 · elegido').length).toBeGreaterThan(0))
    expect(screen.getAllByText('Día 1 + Día 2').length).toBeGreaterThan(0)
  })

  it('si la orden no trae tipo lo dice, en vez de dejar la celda vacía', async () => {
    listTicketOrders.mockResolvedValue({ orders: [order({ ticketTypes: [] })], counts })
    renderSection()

    await waitFor(() => expect(screen.getAllByText('Sin tipo registrado').length).toBeGreaterThan(0))
  })
})
