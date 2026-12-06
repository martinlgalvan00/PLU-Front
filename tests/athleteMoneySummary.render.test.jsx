import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

/**
 * Haberes en la ficha del atleta: los suma la base para ese atleta (todas
 * sus órdenes, no las del snapshot del panel), separados por moneda, y si la
 * API falla la ficha no muestra cifras inventadas.
 */

vi.mock('../src/services/athleteApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  listAthletePaymentOrders: vi.fn(),
}))

const { listAthletePaymentOrders } = await import('../src/services/athleteApi.js')
const { default: AthleteMoneySummary } = await import(
  '../src/components/admin/AthleteMoneySummary.jsx'
)

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const ATHLETE_ID = '734ce483-038a-47cb-8016-93a8df5e8597'

function renderSummary(listedCount = 2) {
  return render(
    <I18nProvider>
      <AthleteMoneySummary athleteId={ATHLETE_ID} listedCount={listedCount} />
    </I18nProvider>,
  )
}

describe('AthleteMoneySummary', () => {
  it('pide los totales del atleta y los muestra por estado y moneda', async () => {
    listAthletePaymentOrders.mockResolvedValue({
      orders: [],
      totals: {
        count: 5,
        amounts: { ARS: 200000, USD: 30 },
        byStatus: {
          aprobado: { count: 2, amounts: { ARS: 120000, USD: 30 } },
          validacion_manual: { count: 1, amounts: { ARS: 50000 } },
          reembolsado: { count: 1, amounts: { ARS: 30000 } },
          cancelado: { count: 1, amounts: { ARS: 0 } },
        },
      },
    })
    renderSummary(2)

    const summary = await screen.findByRole('region', { name: 'Resumen de pagos del atleta' })
    expect(listAthletePaymentOrders).toHaveBeenCalledWith({
      athleteId: ATHLETE_ID,
      withTotals: true,
      limit: 1,
    })
    expect(summary.textContent).toMatch(/Acreditado\$\s?120\.000 · US\$\s?30/)
    expect(summary.textContent).toMatch(/Por acreditar\$\s?50\.000/)
    expect(summary.textContent).toMatch(/Reembolsado\$\s?30\.000/)
    expect(summary.textContent).toContain('5 órdenes de pago en total.')
    expect(summary.textContent).toContain('las 2 más recientes')
  })

  it('sin reembolsos ni pendientes muestra solo lo acreditado', async () => {
    listAthletePaymentOrders.mockResolvedValue({
      orders: [],
      totals: {
        count: 1,
        amounts: { ARS: 85000 },
        byStatus: { aprobado: { count: 1, amounts: { ARS: 85000 } } },
      },
    })
    renderSummary(1)
    const summary = await screen.findByRole('region', { name: 'Resumen de pagos del atleta' })
    expect(summary.textContent).not.toContain('Por acreditar')
    expect(summary.textContent).not.toContain('Reembolsado')
    expect(summary.textContent).not.toContain('más recientes')
  })

  it('si la API falla no muestra nada', async () => {
    listAthletePaymentOrders.mockRejectedValue(Object.assign(new Error('forbidden'), { status: 403 }))
    renderSummary()
    await waitFor(() => expect(listAthletePaymentOrders).toHaveBeenCalled())
    expect(screen.queryByRole('region')).toBeNull()
  })
})
