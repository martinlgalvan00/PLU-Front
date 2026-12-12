import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { goToPaymentStep } from './helpers/ticketCheckoutSteps.js'

/**
 * Los cuatro medios de la compra de entradas salen de la misma matriz de
 * canales. Lo que importa acá es que cada celda gobierne sólo su opción —
 * ofrecer una cerrada termina en un 409 con el formulario ya completo — y que
 * el monto en USD que se muestra sea el que la API va a cobrar, no una
 * conversión distinta.
 */

vi.mock('../src/components/ui/TicketPassPreview.jsx', () => ({
  default: () => <div data-testid="ticket-pass-preview" />,
}))
vi.mock('../src/components/ui/MercadoPagoEmbeddedCheckout.jsx', () => ({
  default: ({ maxInstallments = null }) => (
    <div data-installments={maxInstallments ?? ''} data-testid="mp-embedded" />
  ),
}))
vi.mock('../src/motion/MotionContentSwap.tsx', () => ({
  default: ({ children }) => <div>{children}</div>,
}))

const TicketPurchaseSection = (await import('../src/components/ui/TicketPurchaseSection.jsx'))
  .default

const event = { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' }

const pricing = {
  eventDays: [],
  ticketTypes: [{ id: 'general', name: 'General', price: 20000, wisePrice: 40 }],
  addons: [],
}

function renderSection(props = {}) {
  const view = mount(props)
  // Los medios de pago viven en el tercer paso: se llega como una persona,
  // eligiendo la entrada y completando los datos.
  if (!props.createdOrder) goToPaymentStep()
  return view
}

function mount(props) {
  return render(
    <I18nProvider>
      <TicketPurchaseSection
        editorial
        event={event}
        pricing={pricing}
        tickets={[]}
        createdOrder={null}
        onSubmit={() => {}}
        onUploadPaymentProof={() => {}}
        {...props}
      />
    </I18nProvider>,
  )
}

const radio = (value) => document.querySelector(`input[name="ticket-payment"][value="${value}"]`)

afterEach(cleanup)

describe('medios de pago de la compra de entradas', () => {
  it('el efectivo sólo aparece con su celda abierta', () => {
    renderSection({ cashEnabled: false })
    expect(radio('cash_pitbull')).toBeNull()
    cleanup()

    renderSection({ cashEnabled: true })
    expect(radio('cash_pitbull')).not.toBeNull()
    expect(screen.getByText('Efectivo en el lugar')).toBeTruthy()
  })

  it('el efectivo indica la sede del evento, no un lugar fijo', () => {
    renderSection({
      event: { ...event, venue: 'Virtus Fitness', location: 'Berazategui' },
      createdOrder: {
        type: 'tickets',
        id: 'order-cash',
        reference: 'TCK-CASH',
        status: 'pendiente',
        paymentMethod: 'manual_link',
        manualPaymentChannel: 'cash_pitbull',
        quantity: 1,
        eventTitle: 'Pitbull Classic 2026',
        tickets: [],
      },
    })
    expect(screen.getByText('Dónde pagar en efectivo')).toBeTruthy()
    expect(screen.getByText('Virtus Fitness · Berazategui')).toBeTruthy()
    expect(screen.queryByText(/Pitbull Gym/)).toBeNull()
    // Sin la demora de una transferencia: el efectivo se acredita en caja.
    expect(screen.queryByText(/puede demorar hasta 48 horas/)).toBeNull()
  })

  it('el lugar cargado en el panel manda sobre la sede, con su indicación', () => {
    renderSection({
      event: { ...event, venue: 'Virtus Fitness', location: 'Berazategui' },
      cashPayment: { place: 'Recepción de Virtus', notes: 'Lunes a viernes de 18 a 21.' },
      createdOrder: {
        type: 'tickets',
        id: 'order-cash',
        reference: 'TCK-CASH',
        status: 'pendiente',
        paymentMethod: 'manual_link',
        manualPaymentChannel: 'cash_pitbull',
        quantity: 1,
        eventTitle: 'Pitbull Classic 2026',
        tickets: [],
      },
    })
    expect(screen.getByText('Recepción de Virtus')).toBeTruthy()
    expect(screen.getByText('Lunes a viernes de 18 a 21.')).toBeTruthy()
    expect(screen.queryByText('Virtus Fitness · Berazategui')).toBeNull()
  })

  it('muestra dirección, horario y Cómo llegar, y no la dirección de otra sede', () => {
    renderSection({
      event: {
        ...event,
        venue: 'Estadio',
        location: 'La Plata',
        venueAddress: 'Av. Siempre Viva 742',
      },
      cashPayment: {
        place: 'Gimnasio Pitbull',
        address: 'Calle Falsa 123',
        hours: 'El día del evento desde las 8',
        contact: 'Agus',
      },
      createdOrder: {
        type: 'tickets',
        id: 'order-cash',
        reference: 'TCK-CASH',
        status: 'pendiente',
        paymentMethod: 'manual_link',
        manualPaymentChannel: 'cash_pitbull',
        quantity: 1,
        eventTitle: 'Pitbull Classic 2026',
        tickets: [],
      },
    })
    expect(screen.getByText('Gimnasio Pitbull')).toBeTruthy()
    expect(screen.getByText('Calle Falsa 123')).toBeTruthy()
    expect(screen.getByText('El día del evento desde las 8')).toBeTruthy()
    expect(screen.getByText('Agus')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Google Maps/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Waze/ })).toBeTruthy()
    expect(screen.queryByText('Av. Siempre Viva 742')).toBeNull()
    expect(document.querySelector('.ticket-purchase__transfer-panel .cash-place')).not.toBeNull()
  })

  it('la transferencia deja copiar alias, CBU y muestra el banco y el CUIT', () => {
    renderSection({
      accountDetails: {
        alias: 'plu.cobros',
        cbu: '0000003100012345678901',
        holder: 'PLU ARG',
        bankName: 'Galicia',
        cuit: '30-71234567-8',
      },
      createdOrder: {
        type: 'tickets',
        id: 'order-transfer',
        reference: 'TCK-TR',
        status: 'pendiente',
        paymentMethod: 'manual_link',
        manualPaymentChannel: 'bank_transfer',
        amount: 20000,
        currency: 'ARS',
        quantity: 1,
        eventTitle: 'Pitbull Classic 2026',
        tickets: [],
      },
    })
    expect(screen.getByText('plu.cobros')).toBeTruthy()
    expect(screen.getByText('Galicia')).toBeTruthy()
    expect(screen.getByText('30-71234567-8')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /Copiar/ }).length).toBeGreaterThan(1)
  })

  it('el checkout de Mercado Pago recibe el tope de cuotas del evento', () => {
    renderSection({
      event: { ...event, paymentPolicy: { ticket: { maxInstallments: 3 } } },
      createdOrder: {
        type: 'tickets',
        id: 'order-mp',
        reference: 'TCK-MP',
        status: 'pendiente',
        paymentMethod: 'mercado_pago',
        amount: 20000,
        currency: 'ARS',
        quantity: 1,
        eventTitle: 'Pitbull Classic 2026',
        tickets: [],
      },
    })
    expect(screen.getByTestId('mp-embedded').getAttribute('data-installments')).toBe('3')
  })

  it('cada celda gobierna sólo su opción', () => {
    renderSection({ mercadoPagoEnabled: true, manualPaymentEnabled: false, cashEnabled: true })
    expect(radio('mercado_pago')).not.toBeNull()
    expect(radio('transferencia')).toBeNull()
    expect(radio('cash_pitbull')).not.toBeNull()
    const wise = radio('wise_transfer')
    expect(wise).not.toBeNull()
    expect(wise.disabled).toBe(true)
    expect(screen.getByText('No disponible para esta compra')).toBeTruthy()
  })

  it('con Mercado Pago cerrado la selección cae al primer medio abierto', () => {
    renderSection({ mercadoPagoEnabled: false, manualPaymentEnabled: false, cashEnabled: true })
    expect(radio('cash_pitbull').checked).toBe(true)
  })

  it('Wise cerrado se anuncia como no disponible y no se puede elegir', () => {
    renderSection({ wiseEnabled: false })
    const wise = radio('wise_transfer')
    expect(wise.disabled).toBe(true)
    expect(wise.checked).toBe(false)
    expect(screen.getByText('No disponible para esta compra')).toBeTruthy()
    expect(screen.queryByText(/US\$|USD/)).toBeNull()
  })

  it('con el canal abierto pero sin USD cargado sigue como no disponible', () => {
    renderSection({
      wiseEnabled: true,
      pricing: {
        eventDays: [],
        ticketTypes: [{ id: 'general', name: 'General', price: 20000 }],
        addons: [],
      },
    })
    const wise = radio('wise_transfer')
    expect(wise.disabled).toBe(true)
    expect(screen.getByText('No disponible para esta compra')).toBeTruthy()
    expect(screen.queryByText(/US\$|USD/)).toBeNull()
  })

  it('Wise muestra el USD cargado en el panel, no la conversión del precio en pesos', () => {
    renderSection({ wiseEnabled: true })
    // 20.000 ARS convertidos darían otra cosa; el panel decidió USD 40.
    expect(radio('wise_transfer').disabled).toBe(false)
    expect(screen.getByText(/40/)).toBeTruthy()
    expect(screen.queryByText('No disponible para esta compra')).toBeNull()
  })
})

describe('instrucciones posteriores a la compra en efectivo', () => {
  const cashOrder = {
    type: 'tickets',
    orderId: 'tord-1',
    eventTitle: 'Pitbull Classic 2026',
    quantity: 1,
    amount: 20000,
    currency: 'ARS',
    paymentMethod: 'manual',
    manualPaymentChannel: 'cash_pitbull',
    reference: 'TORD-abc',
    status: 'pendiente',
    tickets: [],
  }

  it('no pide comprobante: el cobro fue en caja y no genera archivo', () => {
    renderSection({ cashEnabled: true, createdOrder: cashOrder })
    expect(screen.queryByText('Comprobante de pago')).toBeNull()
    expect(screen.getByText('Dónde pagar en efectivo')).toBeTruthy()
  })

  it('la transferencia sí lo sigue pidiendo', () => {
    renderSection({
      createdOrder: { ...cashOrder, manualPaymentChannel: 'bank_transfer' },
    })
    expect(screen.queryByText('Dónde pagar en efectivo')).toBeNull()
    expect(document.querySelector('.ticket-purchase__proof-upload')).not.toBeNull()
  })

  it('efectivo: muestra el código que le muestra a seguridad en la puerta', () => {
    renderSection({
      cashEnabled: true,
      createdOrder: { ...cashOrder, reference: 'TORD-2d32bc7e3c09e1ee' },
    })
    expect(screen.getByRole('region', { name: 'Mostrale este código a seguridad' })).toBeTruthy()
    expect(screen.getByText('09E1EE')).toBeTruthy()
  })

  it('transferencia con la foto subida: también; sin la foto, primero la foto', () => {
    const transfer = { ...cashOrder, manualPaymentChannel: 'bank_transfer', reference: 'TORD-2d32bc7e3c09e1ee' }
    renderSection({ createdOrder: { ...transfer, paymentProofUploadedAt: '2026-12-12T13:00:00Z' } })
    expect(screen.getByText('09E1EE')).toBeTruthy()
    cleanup()
    renderSection({ createdOrder: transfer })
    expect(screen.queryByText('09E1EE')).toBeNull()
  })
})

describe('la foto subida es de su compra, no de la siguiente', () => {
  it('con otra compra por transferencia vuelve a pedir la foto y no muestra el código', async () => {
    const first = {
      type: 'tickets',
      orderId: 'tord-a',
      eventTitle: 'Pitbull Classic 2026',
      quantity: 1,
      amount: 20000,
      currency: 'ARS',
      paymentMethod: 'manual',
      manualPaymentChannel: 'bank_transfer',
      reference: 'TORD-aaaaaa111111',
      status: 'pendiente',
      tickets: [],
    }
    const onUploadPaymentProof = vi.fn().mockResolvedValue({ ok: true })
    const view = mount({ createdOrder: first, onUploadPaymentProof })
    const file = new File(['x'], 'comprobante.jpg', { type: 'image/jpeg' })
    fireEvent.change(document.querySelector('.ticket-purchase__proof-upload input[type="file"]'), {
      target: { files: [file] },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar comprobante' }))
    await screen.findByText(/Comprobante enviado/)

    const second = { ...first, orderId: 'tord-b', reference: 'TORD-bbbbbb222222' }
    view.rerender(
      <I18nProvider>
        <TicketPurchaseSection
          editorial
          event={event}
          pricing={pricing}
          tickets={[]}
          createdOrder={second}
          onSubmit={() => {}}
          onUploadPaymentProof={onUploadPaymentProof}
        />
      </I18nProvider>,
    )
    expect(document.querySelector('.ticket-purchase__proof-upload')).not.toBeNull()
    expect(screen.queryByText('222222')).toBeNull()
  })
})

describe('medios de pago acotados por tipo de entrada', () => {
  const palcoPricing = {
    eventDays: [],
    ticketTypes: [
      {
        id: 'palco',
        name: 'Palco',
        price: 80000,
        // El palco sólo se acredita solo: sin comprobante que aprobar a mano.
        paymentChannels: {
          mercado_pago: true,
          bank_transfer: false,
          cash_pitbull: false,
          wise_transfer: false,
        },
      },
    ],
    addons: [],
  }

  it('el tipo cierra un medio que el evento sí ofrece: no se muestra, y avisa por qué', () => {
    renderSection({
      pricing: palcoPricing,
      mercadoPagoEnabled: true,
      manualPaymentEnabled: true,
      cashEnabled: true,
    })
    expect(radio('mercado_pago')).not.toBeNull()
    expect(radio('mercado_pago').checked).toBe(true)
    expect(radio('transferencia')).toBeNull()
    expect(radio('cash_pitbull')).toBeNull()
    expect(
      screen.getByText(/limita los medios de pago disponibles para esta compra/),
    ).toBeTruthy()
  })

  it('sin override de tipo, el aviso no aparece y todo sigue igual que antes', () => {
    renderSection({ mercadoPagoEnabled: true, manualPaymentEnabled: true, cashEnabled: true })
    expect(radio('transferencia')).not.toBeNull()
    expect(radio('cash_pitbull')).not.toBeNull()
    expect(
      screen.queryByText(/limita los medios de pago disponibles para esta compra/),
    ).toBeNull()
  })
})
