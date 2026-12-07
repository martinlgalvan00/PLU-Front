import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import AdminGlobalSearch from '../src/components/admin/AdminGlobalSearch.jsx'

/**
 * Ctrl K con pagos: los atletas y eventos se filtran en memoria, los pagos
 * los busca el servidor (desde 3 letras, con pausa al tipear) y elegir uno
 * lleva a Pagos con esa orden.
 */

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const PAYMENT = {
  kind: 'ticket',
  concept: 'ticket',
  id: 'tord-1',
  reference: 'TORD-77',
  amount: 15000,
  currency: 'ARS',
  status: 'aprobado',
  personName: 'Camila Rearte',
}

function renderSearch(props = {}) {
  return render(
    <I18nProvider>
      <AdminGlobalSearch
        athletes={[{ id: 'a1', fullName: 'Camila Torres', documentId: '30111222' }]}
        events={[]}
        onSelectAthlete={vi.fn()}
        onSelectEvent={vi.fn()}
        {...props}
      />
    </I18nProvider>,
  )
}

describe('AdminGlobalSearch · pagos', () => {
  it('busca pagos en el servidor y los suma a los resultados', async () => {
    const onSearchPayments = vi.fn(async () => [PAYMENT])
    const onSelectPayment = vi.fn()
    renderSearch({ onSearchPayments, onSelectPayment })

    const input = screen.getByRole('combobox')
    expect(input.getAttribute('placeholder')).toMatch(/pago/)
    fireEvent.change(input, { target: { value: 'cam' } })

    const option = await screen.findByRole('button', { name: /Camila Rearte/ })
    expect(onSearchPayments).toHaveBeenCalledWith('cam')
    expect(option.textContent).toContain('Entrada')
    expect(option.textContent).toContain('TORD-77')
    // El atleta en memoria sigue primero.
    expect(screen.getAllByRole('option')[0].textContent).toContain('Camila Torres')

    fireEvent.click(option)
    expect(onSelectPayment).toHaveBeenCalledWith(PAYMENT)
  })

  it('con menos de 3 letras no pega al servidor', async () => {
    vi.useFakeTimers()
    const onSearchPayments = vi.fn(async () => [PAYMENT])
    renderSearch({ onSearchPayments, onSelectPayment: vi.fn() })
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'ca' } })
    await act(async () => {
      vi.advanceTimersByTime(500)
    })
    expect(onSearchPayments).not.toHaveBeenCalled()
  })

  it('se puede elegir un pago con el teclado', async () => {
    const onSelectPayment = vi.fn()
    renderSearch({ athletes: [], onSearchPayments: async () => [PAYMENT], onSelectPayment })
    const input = screen.getByRole('combobox')
    fireEvent.change(input, { target: { value: 'TORD' } })
    await screen.findByRole('button', { name: /Camila Rearte/ })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(onSelectPayment).toHaveBeenCalledWith(PAYMENT))
  })

  it('encuentra al atleta por código de afiliado y lo muestra', async () => {
    const onSelectAthlete = vi.fn()
    renderSearch({
      athletes: [
        {
          id: 'a2',
          fullName: 'Lucía Paz',
          documentId: '40111222',
          gym: 'Strength',
          memberCodes: ['PLU-ARG-2026-00000792'],
        },
      ],
      onSelectAthlete,
    })
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '00000792' } })
    const option = await screen.findByRole('button', { name: /Lucía Paz/ })
    expect(option.textContent).toContain('PLU-ARG-2026-00000792')
    fireEvent.click(option)
    expect(onSelectAthlete).toHaveBeenCalled()
  })

  it('sin permiso de pagos no busca ni los menciona', () => {
    renderSearch()
    expect(screen.getByRole('combobox').getAttribute('placeholder')).not.toMatch(/pago/)
  })
})
