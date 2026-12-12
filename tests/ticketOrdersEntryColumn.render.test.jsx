import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

  it('avisa debajo del comprador cuando el mail con las entradas rebotó', async () => {
    listTicketOrders.mockResolvedValue({
      orders: [order({ status: 'aprobado', mailIssue: { status: 'bounced', at: '2026-12-12T10:00:00Z' } })],
      counts,
    })
    renderSection()

    await waitFor(() =>
      expect(screen.getAllByText('El mail con las entradas rebotó').length).toBeGreaterThan(0),
    )
  })

  it('si la orden no trae tipo lo dice, en vez de dejar la celda vacía', async () => {
    listTicketOrders.mockResolvedValue({ orders: [order({ ticketTypes: [] })], counts })
    renderSection()

    await waitFor(() => expect(screen.getAllByText('Sin tipo registrado').length).toBeGreaterThan(0))
  })

  it('separa quién compró de quién lleva cada entrada, con su tipo y día', async () => {
    listTicketOrders.mockResolvedValue({
      orders: [
        order({
          buyerName: 'Lucía Compradora',
          attendees: [
            { name: 'Agustin Di Santo', dni: '1' },
            { name: 'Camila Rearte', dni: '2' },
          ],
          entries: [
            { name: 'Agustin Di Santo', dni: '1', typeName: 'Público General 1 Día', days: ['Día 1', 'Día 2'], pickOne: true, chosenDays: [], entered: false },
            { name: 'Camila Rearte', dni: '2', typeName: 'Entrenador 2 Días', days: ['Día 1', 'Día 2'], pickOne: false, chosenDays: [], entered: false },
          ],
        }),
      ],
      counts,
    })
    renderSection()

    await waitFor(() => expect(screen.getAllByText('Lucía Compradora').length).toBeGreaterThan(0))
    expect(screen.getAllByText('Público General 1 Día').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Agustin Di Santo · Día a elegir (Día 1 / Día 2)').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Entrenador 2 Días').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Camila Rearte · Día 1 + Día 2').length).toBeGreaterThan(0)
  })

  it('con más de tres entradas resume el resto en "+N más"', async () => {
    const entries = ['A', 'B', 'C', 'D', 'E'].map((name, index) => ({
      name,
      dni: String(index),
      typeName: 'Público General 2 Días',
      days: ['Día 1', 'Día 2'],
      pickOne: false,
      chosenDays: [],
      entered: false,
    }))
    listTicketOrders.mockResolvedValue({ orders: [order({ entries, ticketCount: 5 })], counts })
    renderSection()

    await waitFor(() => expect(screen.getAllByText('+2 más').length).toBeGreaterThan(0))
  })
})

describe('TicketOrdersSection · Por validar vs Pendientes', () => {
  const split = (overrides = {}) => ({
    pending: 3,
    pendingWithProof: 1,
    awaitingProof: 2,
    heldProof: 0,
    aprobado: 5,
    rechazado: 0,
    cancelado: 0,
    all: 8,
    ...overrides,
  })

  it('Por validar pide sólo las que tienen comprobante y Pendientes sólo las que no', async () => {
    listTicketOrders.mockResolvedValue({
      orders: [order({ paymentProofPath: 'proofs/a.png', ticketTypes: [] })],
      counts: split(),
    })
    renderSection()
    await waitFor(() => expect(listTicketOrders).toHaveBeenCalledTimes(1))
    const [first] = listTicketOrders.mock.calls[0]
    expect(first).toMatchObject({ proof: 'with', includeHeldProof: true, sort: 'aging' })
    expect(first.statuses).toBeUndefined()

    listTicketOrders.mockResolvedValue({
      orders: [order({ ticketTypes: [] })],
      counts: split(),
    })
    fireEvent.click(screen.getByRole('button', { name: /^pendientes/i }))
    await waitFor(() => expect(listTicketOrders).toHaveBeenCalledTimes(2))
    const [second] = listTicketOrders.mock.calls[1]
    expect(second).toMatchObject({ proof: 'without', sort: 'aging', includeHeldProof: false })
    expect(second.statuses).toEqual(['creado', 'pendiente'])
  })

  it('cada chip muestra su propio contador', async () => {
    listTicketOrders.mockResolvedValue({ orders: [order({ ticketTypes: [] })], counts: split() })
    renderSection()
    await waitFor(() => expect(listTicketOrders).toHaveBeenCalledTimes(1))

    // El contador va aria-hidden: se lee del texto del botón, no del nombre accesible.
    expect(screen.getByRole('button', { name: /^por validar/i }).textContent).toBe('Por validar1')
    expect(screen.getByRole('button', { name: /^pendientes/i }).textContent).toBe('Pendientes2')
  })

  it('una orden abierta con comprobante dice "Por validar"; sin comprobante, "Pendiente"', async () => {
    listTicketOrders.mockResolvedValue({
      orders: [
        order({ orderId: 'a', reference: 'TORD-con', paymentProofPath: 'proofs/a.png', ticketTypes: [] }),
        order({ orderId: 'b', reference: 'TORD-sin', paymentProofPath: null, ticketTypes: [] }),
      ],
      counts: split({ all: 2 }),
    })
    renderSection()
    await waitFor(() => expect(screen.getByText('TORD-con')).toBeTruthy())

    const rowOf = (ref) => screen.getByText(ref).closest('tr') ?? screen.getByText(ref).closest('li')
    expect(rowOf('TORD-con').textContent).toMatch(/Por validar/)
    expect(rowOf('TORD-sin').textContent).toMatch(/Pendiente/)
    expect(rowOf('TORD-sin').textContent).not.toMatch(/Por validar/)
  })

  it('sin nada por validar pero con compras esperando el pago, abre en Pendientes', async () => {
    listTicketOrders.mockResolvedValue({
      orders: [order({ ticketTypes: [] })],
      counts: split({ pending: 2, pendingWithProof: 0, awaitingProof: 2, all: 7 }),
    })
    renderSection()

    await waitFor(() => expect(listTicketOrders).toHaveBeenCalledTimes(2))
    expect(listTicketOrders.mock.calls[1][0]).toMatchObject({ proof: 'without' })
  })

  it('Pendientes vacío explica qué mostraría en vez de un vacío genérico', async () => {
    listTicketOrders.mockResolvedValue({ orders: [order({ paymentProofPath: 'p.png', ticketTypes: [] })], counts: split() })
    renderSection()
    await waitFor(() => expect(listTicketOrders).toHaveBeenCalledTimes(1))

    listTicketOrders.mockResolvedValue({ orders: [], counts: split({ awaitingProof: 0, pending: 1 }) })
    fireEvent.click(screen.getByRole('button', { name: /^pendientes/i }))
    await waitFor(() => expect(screen.getByText('No hay compras pendientes de pago.')).toBeTruthy())
  })
})
