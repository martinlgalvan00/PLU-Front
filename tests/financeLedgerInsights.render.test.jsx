import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

const fetchFinanceReport = vi.fn()
const fetchEventClosing = vi.fn()

vi.mock('../src/services/financeService.js', () => ({
  fetchFinanceReport: (...args) => fetchFinanceReport(...args),
  fetchEventClosing: (...args) => fetchEventClosing(...args),
  fetchFinanceCategories: async () => [{ kind: 'expense', category: 'Jueces', count: 4 }],
  createEntry: vi.fn(),
  updateEntry: vi.fn(),
  deleteEntry: vi.fn(),
  createEntries: vi.fn(),
}))
vi.mock('../src/services/eventAdminService.js', () => ({
  fetchAdminEvents: async () => [{ id: 'event-1', title: 'Pitbull Classic', startsAt: '2026-11-01' }],
}))

const FinanceSection = (await import('../src/pages/admin/FinanceSection.jsx')).default

afterEach(() => {
  cleanup()
  fetchFinanceReport.mockReset()
  fetchEventClosing.mockReset()
})

const REPORT = {
  rows: [
    {
      id: 'income-1',
      kind: 'income',
      occurredOn: '2026-11-01T01:30:00Z',
      category: 'Inscripción',
      conceptKey: 'registration',
      description: 'Inscripción — Ana',
      amount: 30000,
      currency: 'ARS',
      eventId: 'event-1',
    },
    {
      id: 'refund-2',
      kind: 'expense',
      occurredOn: '2026-10-20T15:00:00Z',
      category: 'Reembolso',
      conceptKey: 'refund',
      description: 'Reembolso — Beto',
      amount: 5000,
      currency: 'ARS',
      eventId: 'event-1',
    },
    {
      id: 'income-3',
      kind: 'income',
      occurredOn: '2026-10-21T15:00:00Z',
      category: 'Entrada',
      conceptKey: 'ticket',
      description: 'Entrada — Carla',
      amount: 40,
      currency: 'USD',
      eventId: 'event-1',
    },
  ],
  totals: { income: 30000, expense: 5000, balance: 25000, count: 2 },
  totalsByCurrency: {
    ARS: { income: 30000, expense: 5000, balance: 25000, count: 2 },
    USD: { income: 40, expense: 0, balance: 40, count: 1 },
  },
  byMonth: [
    { month: '2026-09', income: 1000, expense: 0, balance: 1000, count: 1 },
    { month: '2026-10', income: 30000, expense: 5000, balance: 25000, count: 2 },
  ],
  byEvent: [
    { eventId: 'event-1', title: 'Pitbull Classic', income: 30000, expense: 5000, balance: 25000 },
  ],
  eventTitles: { 'event-1': 'Pitbull Classic' },
  previous: {
    from: '2026-09-30',
    to: '2026-10-30',
    totals: { income: 20000, expense: 0, balance: 20000 },
  },
}

function renderSection() {
  return render(
    <I18nProvider>
      <FinanceSection canEdit />
    </I18nProvider>,
  )
}

describe('Libro de caja: monedas, comparación y desgloses', () => {
  it('pide la comparación, muestra el período anterior y los dólares aparte', async () => {
    fetchFinanceReport.mockResolvedValue(REPORT)
    renderSection()
    await screen.findByText('Resultado por evento')
    expect(fetchFinanceReport.mock.calls[0][0]).toMatchObject({ compare: true })
    expect(screen.getByText(/Período anterior:/)).toBeTruthy()
    expect(screen.getByText(/Ingresos \+50%/)).toBeTruthy()
    expect(screen.getByText(/Aparte, en USD:/)).toBeTruthy()
  })

  it('desglosa por mes y abre el cierre del evento', async () => {
    fetchFinanceReport.mockResolvedValue(REPORT)
    fetchEventClosing.mockResolvedValue({
      event: { id: 'event-1', title: 'Pitbull Classic' },
      registrations: { total: 3, byStatus: { confirmada: 3 } },
      tickets: { total: 10, byStatus: { pagada: 10 } },
      money: {
        ARS: {
          registrations: 30000,
          tickets: 0,
          manualIncome: 0,
          refunds: 5000,
          expenses: 2000,
          income: 30000,
          outflow: 7000,
          result: 23000,
        },
      },
      expensesByCategory: [{ category: 'Sede', currency: 'ARS', amount: 2000, count: 1 }],
      combos: 0,
    })
    renderSection()
    expect(await screen.findByText('Resultado por mes')).toBeTruthy()
    const byEvent = screen.getByText('Resultado por evento').closest('div')
    fireEvent.click(within(byEvent).getByRole('button', { name: 'Pitbull Classic' }))

    const dialog = await screen.findByRole('dialog', { name: 'Pitbull Classic' })
    await waitFor(() => expect(within(dialog).getByText('Resultado')).toBeTruthy())
    expect(fetchEventClosing).toHaveBeenCalledWith('event-1')
    expect(within(dialog).getByText('Gastos por rubro')).toBeTruthy()
    expect(within(dialog).getByText('Sede')).toBeTruthy()
  })

  it('la fila de carga ofrece imputar a un evento y sugiere rubros de otros períodos', async () => {
    fetchFinanceReport.mockResolvedValue(REPORT)
    const { container } = renderSection()
    const composer = await screen.findByRole('form', { name: /carga/i })
    await waitFor(() =>
      expect(within(composer).getByRole('option', { name: 'Pitbull Classic' })).toBeTruthy(),
    )
    await waitFor(() => expect(container.querySelector('option[value="Jueces"]')).toBeTruthy())
  })
})
