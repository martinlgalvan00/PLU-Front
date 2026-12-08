import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

/**
 * Recuento de Cobros: los filtros de período, concepto y evento viajan a la
 * base igual que estado y canal, los totales son los del filtro entero (no de
 * las 200 filas que se listan) y la planilla exporta ese mismo filtro.
 */

vi.mock('../src/services/athleteApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  listAthletePaymentOrders: vi.fn(),
  getAthletePaymentProofUrls: vi.fn(async () => ({})),
}))
vi.mock('../src/services/eventAdminService.js', () => ({
  fetchAdminEvents: vi.fn(async () => [{ id: 'ev-1', title: 'Pitbull Classic' }]),
}))
vi.mock('../src/services/exportService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  createSpreadsheet: vi.fn(),
}))

const { listAthletePaymentOrders } = await import('../src/services/athleteApi.js')
const { createSpreadsheet } = await import('../src/services/exportService.js')
const { default: AthletePaymentOrdersSection } = await import(
  '../src/pages/admin/AthletePaymentOrdersSection.jsx'
)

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
  vi.clearAllMocks()
})

const ORDER = {
  id: 'ord-1',
  athlete: { fullName: 'Ana Torres', documentId: '30111222', email: 'ana@example.com' },
  concept: 'registration',
  conceptLabel: 'Inscripción',
  amount: 30000,
  currency: 'ARS',
  method: 'mercado_pago',
  manualPaymentChannel: null,
  status: 'aprobado',
  reference: 'MORD-1',
  createdAt: '2026-11-02T12:00:00.000Z',
}

const TOTALS = {
  count: 1234,
  amounts: { ARS: 900000, USD: 40 },
  byStatus: {
    aprobado: { count: 1000, amounts: { ARS: 700000 } },
    pendiente: { count: 234, amounts: { ARS: 200000, USD: 40 } },
  },
}

function renderSection() {
  listAthletePaymentOrders.mockResolvedValue({ orders: [ORDER], counts: null, totals: TOTALS })
  return render(
    <I18nProvider>
      <AthletePaymentOrdersSection canEdit />
    </I18nProvider>,
  )
}

describe('Cobros: recuento', () => {
  it('muestra los totales del filtro entero, separados por moneda y estado', async () => {
    renderSection()
    const totals = await screen.findByLabelText('Totales del filtro')
    expect(totals.textContent).toContain('1234 órdenes')
    expect(totals.textContent).toMatch(/Acreditado \$\s?700\.000/)
    expect(totals.textContent).toMatch(/Por acreditar \$\s?200\.000/)
    expect(totals.textContent).toMatch(/US\$\s?40/)
    expect(listAthletePaymentOrders.mock.calls[0][0]).toMatchObject({ withTotals: true })
  })

  it('el período, el concepto y el evento viajan a la consulta', async () => {
    renderSection()
    await screen.findByLabelText('Totales del filtro')

    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-11-01' } })
    await waitFor(() =>
      expect(listAthletePaymentOrders).toHaveBeenLastCalledWith(
        expect.objectContaining({ from: '2026-11-01' }),
      ),
    )

    fireEvent.change(screen.getByRole('combobox', { name: 'Concepto' }), { target: { value: 'registration' } })
    await waitFor(() =>
      expect(listAthletePaymentOrders).toHaveBeenLastCalledWith(
        expect.objectContaining({ concept: 'registration', from: '2026-11-01' }),
      ),
    )

    const eventSelect = await screen.findByRole('combobox', { name: 'Evento' })
    fireEvent.change(eventSelect, { target: { value: 'ev-1' } })
    await waitFor(() =>
      expect(listAthletePaymentOrders).toHaveBeenLastCalledWith(
        expect.objectContaining({ eventId: 'ev-1', concept: 'registration' }),
      ),
    )
  })

  it('exporta el filtro completo a una planilla', async () => {
    renderSection()
    await screen.findByLabelText('Totales del filtro')
    fireEvent.click(screen.getByRole('button', { name: 'Exportar Excel' }))

    await waitFor(() => expect(createSpreadsheet).toHaveBeenCalledTimes(1))
    const exportCall = listAthletePaymentOrders.mock.calls.at(-1)[0]
    expect(exportCall).toMatchObject({ all: true })
    expect(exportCall).not.toHaveProperty('limit')
    const [filename, rows, sheet] = createSpreadsheet.mock.calls[0]
    expect(filename).toBe('cobros-todo.xls')
    expect(sheet).toBe('Cobros')
    expect(rows[0]).toMatchObject({
      Atleta: 'Ana Torres',
      DNI: '30111222',
      Concepto: 'Inscripción',
      Medio: 'Mercado Pago',
      Monto: 30000,
      Moneda: 'ARS',
      Referencia: 'MORD-1',
    })
  })
})
