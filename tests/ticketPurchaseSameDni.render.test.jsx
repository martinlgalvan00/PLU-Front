import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

/**
 * Comprar con la sesión abierta es comprar "como uno mismo": los datos de la
 * cuenta precargan el checkout y la compra termina en Mis entradas. El backend
 * la asocia por DNI del asistente o por mail de compra verificado
 * (`athlete_list_my_tickets`), y la pantalla tiene que decir cuál aplica.
 */

vi.mock('../src/components/ui/TicketPassPreview.jsx', () => ({
  default: () => <div data-testid="ticket-pass-preview" />,
}))
vi.mock('../src/components/ui/MercadoPagoEmbeddedCheckout.jsx', () => ({
  default: () => <div data-testid="mp-embedded" />,
}))
vi.mock('../src/components/ui/CardPreviewModal.jsx', () => ({ default: () => null }))
vi.mock('../src/motion/MotionContentSwap.tsx', () => ({
  default: ({ children }) => <div>{children}</div>,
}))

const TicketPurchaseSection = (await import('../src/components/ui/TicketPurchaseSection.jsx'))
  .default

/**
 * Compra online (hotfix 11/12): un entrenador que va los dos días carga dos
 * entradas de 1 día con su DNI. El formulario tiene que dejarlo pasar y, si
 * suma otra a una de 2 días, explicar cómo resolverlo en vez de cobrar.
 * Cubre el cableado: los tipos llegan a la validación con su modo de validez.
 */
const event = { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' }
const pricing = {
  eventDays: [],
  ticketTypes: [
    { id: 'coach-1', name: 'ENTRENADOR 1 DÍA', price: 27000, validityMode: 'first_entry_day' },
    { id: 'coach-2', name: 'ENTRENADOR 2 DÍAS', price: 37000, validityMode: 'event_days' },
  ],
  addons: [],
}

function renderForm(onSubmit, formPricing = pricing) {
  return render(
    <I18nProvider>
      <TicketPurchaseSection
        event={event}
        pricing={formPricing}
        tickets={[]}
        createdOrder={null}
        onSubmit={onSubmit}
        onUploadPaymentProof={() => {}}
      />
    </I18nProvider>,
  )
}

function fillTwo(container, typeId, secondTypeId = typeId) {
  fireEvent.click(screen.getByRole('button', { name: /^sumar entrada$/i }))
  for (const index of [0, 1]) {
    const rowTypeId = index === 0 ? typeId : secondTypeId
    fireEvent.change(container.querySelector(`[name="attendee-${index}-fullName"]`), {
      target: { value: 'Entrenador Dos Días' },
    })
    fireEvent.change(container.querySelector(`[name="attendee-${index}-dni"]`), {
      target: { value: '27444555' },
    })
    fireEvent.change(container.querySelector(`[name="attendee-${index}-ticketTypeId"]`), {
      target: { value: rowTypeId },
    })
  }
  fireEvent.change(container.querySelector('[name="buyer-name"]'), {
    target: { value: 'Entrenador Dos Días' },
  })
  fireEvent.change(container.querySelector('[name="buyer-email"]'), {
    target: { value: 'coach@example.com' },
  })
}

afterEach(cleanup)

describe('compra online con el mismo DNI', () => {
  it('dos entradas de 1 día con el mismo DNI llegan a la compra', async () => {
    const onSubmit = vi.fn().mockResolvedValue({})
    const { container } = renderForm(onSubmit)
    fillTwo(container, 'coach-1')
    fireEvent.submit(container.querySelector('form.ticket-purchase'))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    const attendees = onSubmit.mock.calls[0][2]
    expect(attendees.map((attendee) => attendee.dni)).toEqual(['27444555', '27444555'])
  })

  it('con una de 2 días, la segunda con el mismo DNI se frena y explica qué hacer', async () => {
    const onSubmit = vi.fn()
    const { container } = renderForm(onSubmit)
    fillTwo(container, 'coach-2')
    fireEvent.submit(container.querySelector('form.ticket-purchase'))

    expect(await screen.findByText(/alcanza con una sola entrada de 2 días/i)).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()
  })
})

describe('público + Entrenador con el mismo DNI (11/12)', () => {
  it('dice que la de Entrenador ya trae el público y cuál sacar', async () => {
    const onSubmit = vi.fn()
    const pitbull = {
      ...pricing,
      ticketTypes: [
        { id: 'pub-2', name: 'Público General 2 Días', price: 20000, validityMode: 'event_days', zoneScopes: ['gate_tickets'] },
        {
          id: 'coach-2',
          name: 'Entrenador 2 Días',
          price: 35000,
          validityMode: 'event_days',
          zoneScopes: ['gate_tickets', 'athletes_coaches'],
        },
      ],
    }
    const { container } = renderForm(onSubmit, pitbull)
    fillTwo(container, 'pub-2', 'coach-2')
    fireEvent.submit(container.querySelector('form.ticket-purchase'))

    expect(
      await screen.findByText('La de Entrenador ya trae el ingreso de público (2 QR). Sacá la entrada 1.'),
    ).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('Público 2 Días + Entrenador 1 Día con el mismo DNI llega a la compra', async () => {
    const onSubmit = vi.fn().mockResolvedValue({})
    const pitbull = {
      ...pricing,
      ticketTypes: [
        { id: 'pub-2', name: 'Público General 2 Días', price: 20000, validityMode: 'event_days', zoneScopes: ['gate_tickets'] },
        {
          id: 'coach-1',
          name: 'Entrenador 1 Día',
          price: 27000,
          validityMode: 'first_entry_day',
          zoneScopes: ['gate_tickets', 'athletes_coaches'],
        },
      ],
    }
    const { container } = renderForm(onSubmit, pitbull)
    fillTwo(container, 'pub-2', 'coach-1')
    fireEvent.submit(container.querySelector('form.ticket-purchase'))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][2].map((attendee) => attendee.ticketTypeId)).toEqual([
      'pub-2',
      'coach-1',
    ])
  })
})

describe('orden cerrada (auditoría 11/12)', () => {
  it('una orden rechazada no traba la pestaña: vuelve el formulario con el aviso', () => {
    const { container } = render(
      <I18nProvider>
        <TicketPurchaseSection
          event={event}
          pricing={pricing}
          tickets={[]}
          createdOrder={{
            type: 'tickets',
            orderId: 'ord-1',
            reference: 'TCK-ABC123',
            status: 'rechazado',
            quantity: 1,
            eventTitle: event.title,
          }}
          onSubmit={() => {}}
          onUploadPaymentProof={() => {}}
        />
      </I18nProvider>,
    )
    expect(screen.getByRole('status').textContent).toMatch(/TCK-ABC123 fue rechazada/)
    expect(container.querySelector('[name="buyer-email"]')).toBeTruthy()
  })
})

describe('sin medios de pago confirmados (auditoría 11/12)', () => {
  it('el botón espera los medios y no manda una compra que va a rebotar', () => {
    const onSubmit = vi.fn()
    const { container } = render(
      <I18nProvider>
        <TicketPurchaseSection
          event={event}
          pricing={pricing}
          tickets={[]}
          createdOrder={null}
          mercadoPagoEnabled={false}
          manualPaymentEnabled={false}
          onSubmit={onSubmit}
          onUploadPaymentProof={() => {}}
        />
      </I18nProvider>,
    )
    fillTwo(container, 'coach-1')
    const button = screen.getByRole('button', { name: 'Cargando medios de pago…' })
    expect(button.disabled).toBe(true)
    fireEvent.submit(container.querySelector('form'))
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /mercado pago/i })).toBeNull()
  })
})
