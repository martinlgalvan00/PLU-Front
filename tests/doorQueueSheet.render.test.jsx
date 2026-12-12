import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { ThemeProvider } from '../src/providers/ThemeProvider.jsx'
import DoorQueueButton from '../src/components/admin/DoorQueueButton.jsx'
import DoorQueueSheet from '../src/components/admin/DoorQueueSheet.jsx'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const ORDER = {
  id: 'o-1',
  reference: 'TORD-AB12CD',
  buyerName: 'Camila Rearte',
  amount: 20000,
  currency: 'ARS',
  proofUploadedAt: new Date().toISOString(),
  attendees: [{ name: 'Camila Rearte', dniTail: '•••222', ticketType: 'PÚBLICO GENERAL 2 DÍAS' }],
}

function queue(orders, dniStatus = null) {
  return { orders, dniStatus }
}

function renderSheet(props = {}) {
  const handlers = {
    loadQueue: vi.fn(async () => queue([ORDER])),
    enableOrder: vi.fn(async () => ({ approved: true })),
    proofUrl: (id) => `/proof/${id}`,
    onClose: vi.fn(),
    ...props,
  }
  render(
    <ThemeProvider>
      <I18nProvider>
        <DoorQueueSheet eventSlug="pitbull-classic-2026" eventTitle="Pitbull" {...handlers} />
      </I18nProvider>
    </ThemeProvider>,
  )
  return handlers
}

describe('DoorQueueSheet', () => {
  it('lista las compras que esperan, con DNI enmascarado y monto', async () => {
    const { loadQueue } = renderSheet()
    const row = await screen.findByRole('button', { name: /Camila Rearte/ })
    expect(row.textContent).toContain('•••222')
    expect(row.textContent).toMatch(/20\.000/)
    expect(loadQueue).toHaveBeenCalledWith('pitbull-classic-2026', '', expect.anything())
  })

  it('no busca un DNI a medio tipear y avisa que falta', async () => {
    const { loadQueue } = renderSheet()
    await screen.findByRole('button', { name: /Camila Rearte/ })
    loadQueue.mockClear()
    fireEvent.change(screen.getByLabelText('DNI, nombre o código de la compra'), {
      target: { value: '3011' },
    })
    expect(await screen.findByText('Escribí el DNI completo (6 a 8 números).')).toBeTruthy()
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(loadQueue).not.toHaveBeenCalled()
  })

  it('busca por DNI completo', async () => {
    const { loadQueue } = renderSheet()
    await screen.findByRole('button', { name: /Camila Rearte/ })
    fireEvent.change(screen.getByLabelText('DNI, nombre o código de la compra'), {
      target: { value: '30111222' },
    })
    await waitFor(() =>
      expect(loadQueue).toHaveBeenLastCalledWith(
        'pitbull-classic-2026',
        '30111222',
        expect.anything(),
      ),
    )
  })

  it('al tocarla muestra el comprobante y la habilita', async () => {
    const { enableOrder } = renderSheet()
    fireEvent.click(await screen.findByRole('button', { name: /Camila Rearte/ }))
    expect(
      screen.getByRole('img', { name: 'Comprobante de Camila Rearte' }).getAttribute('src'),
    ).toBe('/proof/o-1')
    fireEvent.click(screen.getByRole('button', { name: 'Habilitar entrada' }))
    await waitFor(() => expect(enableOrder).toHaveBeenCalledWith('o-1'))
    expect(
      await screen.findByText(
        'Camila Rearte: entrada habilitada. El QR le llega por mail; ya puede pasar.',
      ),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Camila Rearte/ })).toBeNull()
  })

  it('un DNI de 6 cifras también se busca', async () => {
    const { loadQueue } = renderSheet()
    await screen.findByRole('button', { name: /Camila Rearte/ })
    fireEvent.change(screen.getByLabelText('DNI, nombre o código de la compra'), {
      target: { value: '611222' },
    })
    await waitFor(() =>
      expect(loadQueue).toHaveBeenLastCalledWith(
        'pitbull-classic-2026',
        '611222',
        expect.anything(),
      ),
    )
  })

  it('habilitada: vacía el buscador y un refresco viejo no la trae de vuelta', async () => {
    const { loadQueue } = renderSheet()
    await screen.findByRole('button', { name: /Camila Rearte/ })
    const search = screen.getByLabelText('DNI, nombre o código de la compra')
    fireEvent.change(search, { target: { value: '30111222' } })
    await waitFor(() =>
      expect(loadQueue).toHaveBeenLastCalledWith(
        'pitbull-classic-2026',
        '30111222',
        expect.anything(),
      ),
    )
    fireEvent.click(await screen.findByRole('button', { name: /Camila Rearte/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Habilitar entrada' }))
    await screen.findByText(
      'Camila Rearte: entrada habilitada. El QR le llega por mail; ya puede pasar.',
    )
    expect(search.value).toBe('')
    // La lista sin filtro vuelve con la orden todavía pendiente (salió antes).
    await waitFor(() =>
      expect(loadQueue).toHaveBeenLastCalledWith('pitbull-classic-2026', '', expect.anything()),
    )
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('button', { name: /Camila Rearte/ })).toBeNull()
  })

  it('si el servidor no la habilita, muestra su motivo y la deja en la lista', async () => {
    renderSheet({
      enableOrder: vi.fn(async () => {
        throw Object.assign(new Error('Esta compra ya no se puede habilitar desde la puerta.'), {
          status: 409,
        })
      }),
    })
    fireEvent.click(await screen.findByRole('button', { name: /Camila Rearte/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Habilitar entrada' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Esta compra ya no se puede habilitar desde la puerta.')
    expect(screen.getByRole('button', { name: /Camila Rearte/ })).toBeTruthy()
  })

  it('«No coincide» la saca de la vista sin rechazarla', async () => {
    const { enableOrder } = renderSheet()
    fireEvent.click(await screen.findByRole('button', { name: /Camila Rearte/ }))
    fireEvent.click(screen.getByRole('button', { name: 'No coincide' }))
    expect(screen.queryByRole('button', { name: /Camila Rearte/ })).toBeNull()
    expect(
      screen.getByText('Las que no coinciden quedan pendientes: las revisa Finanzas.'),
    ).toBeTruthy()
    expect(enableOrder).not.toHaveBeenCalled()
  })

  it('sin compras explica cómo llegan', async () => {
    renderSheet({ loadQueue: vi.fn(async () => queue([])) })
    expect(
      await screen.findByText('Todavía no hay compras cargadas desde el celular.'),
    ).toBeTruthy()
  })

  it('si la lista no carga, ofrece reintentar', async () => {
    const loadQueue = vi.fn().mockRejectedValueOnce(new Error('red')).mockResolvedValue(queue([ORDER]))
    renderSheet({ loadQueue })
    const alert = await screen.findByRole('alert')
    fireEvent.click(within(alert).getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByRole('button', { name: /Camila Rearte/ })).toBeTruthy()
  })

  /**
   * 12/12: la fila sólo tiene transferencias con foto. Quien compró para pagar
   * en efectivo o no subió la foto salía como "no hay una compra".
   */
  async function searchDni(value, dniStatus) {
    const loadQueue = vi.fn(async (_slug, query) =>
      query ? queue([], dniStatus) : queue([ORDER]),
    )
    renderSheet({ loadQueue })
    await screen.findByRole('button', { name: /Camila Rearte/ })
    fireEvent.change(screen.getByLabelText('DNI, nombre o código de la compra'), {
      target: { value },
    })
    return screen.findByRole('group', { name: /DNI/ })
  }

  it('DNI con compra para pagar en efectivo: lo manda a la caja con el monto', async () => {
    const card = await searchDni('40999888', {
      status: 'cash_pending',
      name: 'Lucía Paz',
      amount: 25000,
      currency: 'ARS',
    })
    expect(card.textContent).toContain('Lucía Paz compró para pagar en efectivo')
    expect(card.textContent).toMatch(/25\.000/)
    expect(card.textContent).toContain('caja')
    expect(screen.queryByText(/No hay una compra/)).toBeNull()
  })

  it('DNI con transferencia sin foto: que la suba desde Mis entradas', async () => {
    const card = await searchDni('40999888', {
      status: 'transfer_no_proof',
      name: 'Lucía Paz',
      amount: 25000,
      currency: 'ARS',
    })
    expect(card.textContent).toContain('no subió el comprobante')
    expect(card.textContent).toContain('Mis entradas')
  })

  it('DNI que ya tiene entrada: no hay nada que habilitar', async () => {
    const card = await searchDni('40999888', { status: 'has_ticket', name: 'Lucía Paz' })
    expect(card.textContent).toContain('Lucía Paz ya tiene su entrada')
  })

  it('DNI de un competidor: entra con su credencial de atleta', async () => {
    const card = await searchDni('40999888', { status: 'athlete', name: 'Tomás Gil' })
    expect(card.textContent).toContain('Tomás Gil es competidor')
  })

  it('DNI con compra sin pagar o cerrada: vender desde «Vender»', async () => {
    let card = await searchDni('40999888', { status: 'unpaid', name: 'Lucía Paz' })
    expect(card.textContent).toContain('«Vender»')
    cleanup()
    card = await searchDni('40999888', { status: 'closed', name: 'Lucía Paz' })
    expect(card.textContent).toContain('ya no está vigente')
  })

  it('DNI que nadie usó: lo dice y sugiere buscar por nombre', async () => {
    const card = await searchDni('40999888', { status: 'none' })
    expect(card.textContent).toContain('Nadie compró con el DNI 40999888')
    expect(card.textContent).toContain('por nombre')
  })

  it('sin la explicación del servidor sigue el «no hay una compra» de siempre', async () => {
    renderSheet({
      loadQueue: vi.fn(async (_slug, query) => (query ? queue([]) : queue([ORDER]))),
    })
    await screen.findByRole('button', { name: /Camila Rearte/ })
    fireEvent.change(screen.getByLabelText('DNI, nombre o código de la compra'), {
      target: { value: 'Pérez' },
    })
    expect(await screen.findByText('No hay una compra con «Pérez».')).toBeTruthy()
  })
})

describe('DoorQueueButton', () => {
  function renderButton(props) {
    return render(
      <ThemeProvider>
        <I18nProvider>
          <DoorQueueButton eventSlug="pitbull-classic-2026" variant="top" {...props} />
        </I18nProvider>
      </ThemeProvider>,
    )
  }

  it('sin permiso de venta no aparece ni consulta', () => {
    const loadQueue = vi.fn(async () => queue([]))
    renderButton({ enabled: false, loadQueue })
    expect(screen.queryByRole('button')).toBeNull()
    expect(loadQueue).not.toHaveBeenCalled()
  })

  it('muestra cuántas esperan y abre la hoja', async () => {
    const loadQueue = vi.fn(async () => queue([ORDER, { ...ORDER, id: 'o-2' }]))
    renderButton({ enabled: true, loadQueue })
    const trigger = await screen.findByRole('button', {
      name: 'Cargadas desde el celular: 2 esperando',
    })
    await act(async () => {
      fireEvent.click(trigger)
    })
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })
})
