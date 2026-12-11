import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { ADMIN_TOAST_EVENT } from '../src/lib/adminToast.js'
import TicketOrdersSection from '../src/pages/admin/TicketOrdersSection.jsx'
import { listTicketOrders } from '../src/services/ticketApi.js'

const EMPTY_TICKET_ORDERS = {
  orders: [],
  counts: {
    pending: 0,
    aprobado: 0,
    rechazado: 0,
    cancelado: 0,
    all: 0,
    openAmount: 0,
  },
}

vi.mock('../src/services/ticketApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  listTicketOrders: vi.fn().mockResolvedValue({
    orders: [],
    counts: {
      pending: 0,
      aprobado: 0,
      rechazado: 0,
      cancelado: 0,
      all: 0,
      openAmount: 0,
    },
  }),
}))

// notifySuccess/notifyError disparan un CustomEvent que consume un host de
// toasts que no está montado en este render test -- se escucha el evento
// directamente en vez de buscar texto de toast en el DOM.
function captureToasts() {
  const toasts = []
  const handler = (event) => toasts.push(event.detail)
  window.addEventListener(ADMIN_TOAST_EVENT, handler)
  return { toasts, stop: () => window.removeEventListener(ADMIN_TOAST_EVENT, handler) }
}

/**
 * Cobertura del alta manual de ventas de entradas: el botón sólo aparece con
 * permiso de edición, el diálogo arma el payload correcto según el evento y
 * el tipo elegidos, y una venta en efectivo dispara el refresh + el aviso de
 * éxito distinto al de una transferencia (que queda pendiente).
 */

beforeAll(() => {
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })
  }
  if (typeof window.requestAnimationFrame !== 'function') {
    window.requestAnimationFrame = (cb) => setTimeout(cb, 0)
    window.cancelAnimationFrame = (id) => clearTimeout(id)
  }
})

afterEach(() => {
  cleanup()
  listTicketOrders.mockReset()
  listTicketOrders.mockResolvedValue(EMPTY_TICKET_ORDERS)
})

function renderSection(props = {}) {
  return render(
    <I18nProvider>
      <TicketOrdersSection
        canEdit
        pendingTicketOrders={[]}
        events={[
          {
            slug: 'pitbull-classic-2026',
            title: 'Pitbull Classic 2026',
            ticketTypes: [
              { id: 'tt-general', name: 'General', active: true },
              { id: 'tt-inactivo', name: 'Descontinuada', active: false },
            ],
          },
        ]}
        {...props}
      />
    </I18nProvider>,
  )
}

function openDialog() {
  fireEvent.click(screen.getByRole('button', { name: /^venta manual$/i }))
  return within(screen.getByRole('dialog'))
}

describe('TicketOrdersSection · venta manual', () => {
  it('no muestra el botón de alta manual sin permiso de edición', () => {
    renderSection({ canEdit: false })
    expect(screen.queryByRole('button', { name: /^venta manual$/i })).toBeNull()
  })

  it('sólo ofrece los tipos de entrada activos del evento elegido', () => {
    renderSection()
    const dialog = openDialog()
    fireEvent.change(dialog.getByLabelText(/^Evento$/), {
      target: { value: 'pitbull-classic-2026' },
    })
    const typeOptions = dialog.getAllByRole('option', { name: /general|descontinuada/i })
    expect(typeOptions).toHaveLength(1)
    expect(typeOptions[0].textContent).toBe('General')
  })

  it('efectivo: arma el payload con el canal elegido y avisa que ya se emitió', async () => {
    const onCreateManualTicketOrder = vi
      .fn()
      .mockResolvedValue({
        order: { status: 'aprobado', amount: 17000, currency: 'ARS' },
        tickets: [
          {
            id: 't-1',
            attendeeName: 'Camila Rearte',
            ticketTypeId: 'tt-general',
            ticketCode: 'TCK-0001',
            gateCode: 'ABC-123',
          },
        ],
        approved: true,
      })
    const onRefresh = vi.fn().mockResolvedValue()

    renderSection({ onCreateManualTicketOrder, onRefresh })
    const dialog = openDialog()
    const { toasts, stop } = captureToasts()

    fireEvent.change(dialog.getByLabelText(/^Evento$/), {
      target: { value: 'pitbull-classic-2026' },
    })
    fireEvent.change(dialog.getByLabelText(/^DNI$/), { target: { value: '30111222' } })
    fireEvent.change(dialog.getByLabelText(/tipo de entrada/i), {
      target: { value: 'tt-general' },
    })
    fireEvent.change(dialog.getByLabelText(/email/i), {
      target: { value: 'compra@example.com' },
    })
    // "Nombre y apellido" etiqueta tanto al asistente como al comprador: el
    // primer campo es el del asistente, el último el del comprador.
    const nameInputs = dialog.getAllByLabelText(/nombre y apellido/i)
    fireEvent.change(nameInputs[0], { target: { value: 'Camila Rearte' } })
    fireEvent.change(nameInputs[nameInputs.length - 1], { target: { value: 'Juan Operador' } })

    // Efectivo (por defecto): el botón dice lo que pasa, cobrar y emitir.
    fireEvent.click(dialog.getByRole('button', { name: /^cobrar y emitir$/i }))

    await waitFor(() => expect(onCreateManualTicketOrder).toHaveBeenCalledTimes(1))
    const [payload] = onCreateManualTicketOrder.mock.calls[0]
    expect(payload.eventSlug).toBe('pitbull-classic-2026')
    expect(payload.manualPaymentChannel).toBe('cash_pitbull')
    expect(payload.attendees).toEqual([
      { fullName: 'Camila Rearte', dni: '30111222', ticketTypeId: 'tt-general' },
    ])
    expect(payload.buyer).toEqual({
      name: 'Juan Operador',
      email: 'compra@example.com',
      phone: undefined,
    })

    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(toasts.some((toast) => /entrada emitida y mail enviado/i.test(toast.message))).toBe(
        true,
      ),
    )
    // No se cierra: entrega la entrada en el acto (código de puerta) y
    // ofrece vender otra.
    const done = within(screen.getByRole('dialog'))
    expect(done.getByRole('heading', { name: /entrada emitida/i })).toBeTruthy()
    expect(done.getByText('ABC-123')).toBeTruthy()
    expect(done.getByText('Camila Rearte')).toBeTruthy()
    expect(done.getByRole('button', { name: /vender otra/i })).toBeTruthy()
    stop()
  })

  it('transferencia: manda el canal correcto y avisa que queda pendiente', async () => {
    const onCreateManualTicketOrder = vi
      .fn()
      .mockResolvedValue({ order: { status: 'pendiente' }, approved: false })
    const onRefresh = vi.fn().mockResolvedValue()

    renderSection({ onCreateManualTicketOrder, onRefresh })
    const dialog = openDialog()
    const { toasts, stop } = captureToasts()

    fireEvent.change(dialog.getByLabelText(/^Evento$/), {
      target: { value: 'pitbull-classic-2026' },
    })
    fireEvent.change(dialog.getByLabelText(/^DNI$/), { target: { value: '30111222' } })
    fireEvent.change(dialog.getByLabelText(/tipo de entrada/i), {
      target: { value: 'tt-general' },
    })
    fireEvent.change(dialog.getByLabelText(/email/i), {
      target: { value: 'compra@example.com' },
    })
    const nameInputs = dialog.getAllByLabelText(/nombre y apellido/i)
    fireEvent.change(nameInputs[0], { target: { value: 'Camila Rearte' } })
    fireEvent.change(nameInputs[nameInputs.length - 1], { target: { value: 'Juan Operador' } })

    fireEvent.click(dialog.getByLabelText(/transferencia/i))
    fireEvent.click(dialog.getByRole('button', { name: /^cargar venta$/i }))

    await waitFor(() => expect(onCreateManualTicketOrder).toHaveBeenCalledTimes(1))
    expect(onCreateManualTicketOrder.mock.calls[0][0].manualPaymentChannel).toBe('bank_transfer')

    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(toasts.some((toast) => /pendiente de comprobante/i.test(toast.message))).toBe(true),
    )
    stop()
  })

  it('sin elegir evento no envía la venta y marca el error', () => {
    const onCreateManualTicketOrder = vi.fn()
    const dialog = (() => {
      renderSection({ onCreateManualTicketOrder })
      return openDialog()
    })()

    fireEvent.click(dialog.getByRole('button', { name: /^cobrar y emitir$/i }))

    expect(onCreateManualTicketOrder).not.toHaveBeenCalled()
    expect(dialog.getByText(/elegí un evento/i)).toBeTruthy()
  })

  it('sin nombre de comprador usa el del asistente 1, y "Vender otra" deja evento y tipo', async () => {
    const onCreateManualTicketOrder = vi.fn().mockResolvedValue({
      order: { status: 'aprobado', amount: 17000 },
      tickets: [{ id: 't-1', attendeeName: 'Camila Rearte', ticketTypeId: 'tt-general' }],
      approved: true,
    })

    renderSection({ onCreateManualTicketOrder })
    let dialog = openDialog()

    fireEvent.change(dialog.getByLabelText(/^Evento$/), {
      target: { value: 'pitbull-classic-2026' },
    })
    // Un solo tipo activo: se elige solo.
    await waitFor(() => expect(dialog.getByLabelText(/tipo de entrada/i).value).toBe('tt-general'))
    fireEvent.change(dialog.getAllByLabelText(/nombre y apellido/i)[0], {
      target: { value: 'Camila Rearte' },
    })
    fireEvent.change(dialog.getByLabelText(/^DNI$/), { target: { value: '30111222' } })
    fireEvent.change(dialog.getByLabelText(/email/i), { target: { value: 'compra@example.com' } })
    fireEvent.click(dialog.getByRole('button', { name: /^cobrar y emitir$/i }))

    await waitFor(() => expect(onCreateManualTicketOrder).toHaveBeenCalledTimes(1))
    expect(onCreateManualTicketOrder.mock.calls[0][0].buyer.name).toBe('Camila Rearte')

    dialog = within(screen.getByRole('dialog'))
    fireEvent.click(await dialog.findByRole('button', { name: /vender otra/i }))

    dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByLabelText(/^Evento$/).value).toBe('pitbull-classic-2026')
    expect(dialog.getByLabelText(/tipo de entrada/i).value).toBe('tt-general')
    expect(dialog.getAllByLabelText(/nombre y apellido/i)[0].value).toBe('')
    expect(dialog.getByLabelText(/^DNI$/).value).toBe('')
  })
})

describe('TicketOrdersSection · filtros', () => {
  it('si no hay cola, abre Todas y deja el selector de canal a la vista', async () => {
    listTicketOrders.mockResolvedValue({
      orders: [],
      counts: {
        pending: 0,
        aprobado: 3,
        rechazado: 1,
        cancelado: 1,
        all: 5,
        openAmount: 0,
      },
    })

    renderSection()

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^todas$/i }).getAttribute('aria-pressed')).toBe(
        'true',
      )
    })
    expect(screen.queryByRole('button', { name: /por validar/i })).toBeNull()
    const channel = screen.getByRole('combobox', { name: /^canal$/i })
    expect(channel).toBeTruthy()
    expect(within(channel).getByRole('option', { name: /^transferencia$/i })).toBeTruthy()
  })

  it('si hay órdenes por validar, se queda en esa cola', async () => {
    listTicketOrders.mockResolvedValue({
      orders: [],
      counts: {
        pending: 2,
        aprobado: 3,
        rechazado: 0,
        cancelado: 0,
        all: 5,
        openAmount: 0,
      },
    })

    renderSection()

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /por validar/i }).getAttribute('aria-pressed'),
      ).toBe('true')
    })
    expect(screen.queryByRole('button', { name: /^rechazadas$/i })).toBeNull()
  })
})

/**
 * Hotfix 11/12: un entrenador que va los dos días saca dos de 1 día con su
 * DNI. Antes el diálogo lo frenaba como «DNI repetido».
 */
describe('TicketOrdersSection · venta manual con el mismo DNI', () => {
  const coachEvent = {
    slug: 'pitbull-classic-2026',
    title: 'Pitbull Classic 2026',
    ticketTypes: [
      { id: 'tt-coach-1', name: 'ENTRENADOR 1 DÍA', active: true, validityMode: 'first_entry_day' },
      { id: 'tt-coach-2', name: 'ENTRENADOR 2 DÍAS', active: true, validityMode: 'event_days' },
    ],
  }

  function fillTwoCoachTickets(dialog, typeId) {
    fireEvent.change(dialog.getByLabelText(/^Evento$/), { target: { value: coachEvent.slug } })
    fireEvent.change(dialog.getAllByLabelText(/tipo de entrada/i)[0], { target: { value: typeId } })
    fireEvent.click(dialog.getByRole('button', { name: /agregar|sumar/i }))
    const dnis = dialog.getAllByLabelText(/^DNI$/)
    expect(dnis).toHaveLength(2)
    dnis.forEach((input) => fireEvent.change(input, { target: { value: '27444555' } }))
    const types = dialog.getAllByLabelText(/tipo de entrada/i)
    types.forEach((select) => fireEvent.change(select, { target: { value: typeId } }))
    const names = dialog.getAllByLabelText(/nombre y apellido/i)
    fireEvent.change(names[0], { target: { value: 'Entrenador Dos Días' } })
    fireEvent.change(names[1], { target: { value: 'Entrenador Dos Días' } })
    fireEvent.change(names[names.length - 1], { target: { value: 'Entrenador Dos Días' } })
    fireEvent.change(dialog.getByLabelText(/email/i), { target: { value: 'coach@example.com' } })
  }

  it('dos de 1 día con el mismo DNI: se venden (una por día)', async () => {
    const onCreateManualTicketOrder = vi
      .fn()
      .mockResolvedValue({ order: { status: 'pendiente' }, approved: false })
    renderSection({ events: [coachEvent], onCreateManualTicketOrder, onRefresh: vi.fn().mockResolvedValue() })
    const dialog = openDialog()
    fillTwoCoachTickets(dialog, 'tt-coach-1')
    fireEvent.click(dialog.getByRole('button', { name: /^cobrar y emitir$/i }))

    await waitFor(() => expect(onCreateManualTicketOrder).toHaveBeenCalledTimes(1))
    const [payload] = onCreateManualTicketOrder.mock.calls[0]
    expect(payload.attendees.map((attendee) => attendee.dni)).toEqual(['27444555', '27444555'])
  })

  it('a una de 2 días no deja sumarle otra con el mismo DNI y dice cómo resolverlo', async () => {
    const onCreateManualTicketOrder = vi.fn()
    renderSection({ events: [coachEvent], onCreateManualTicketOrder })
    const dialog = openDialog()
    fillTwoCoachTickets(dialog, 'tt-coach-2')
    fireEvent.click(dialog.getByRole('button', { name: /^cobrar y emitir$/i }))

    expect(await dialog.findByText(/alcanza con una sola entrada de 2 días/i)).toBeTruthy()
    expect(onCreateManualTicketOrder).not.toHaveBeenCalled()
  })
})
