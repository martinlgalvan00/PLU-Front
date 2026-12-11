import { useState } from 'react'
import TicketsPage from './TicketsPage.jsx'

/**
 * Pantallas para filmar el reel de venta (`video/reel-venta/scripts/capture.mjs`).
 * Tipos, precios y sede son los del Pitbull Classic 2026 publicados en /entradas
 * (10/12/2026); la compradora (Lucía Ferraro) es ficticia. La compra no sale a
 * ninguna API: el envío arma la orden en memoria y el comprobante sólo la
 * marca como enviada. Los medios de pago los simula la captura con
 * `page.route` sobre /api/tickets/availability. No corre en los tests.
 */
export default {
  title: 'Demo/ReelVenta',
  component: TicketsPage,
  parameters: { layout: 'fullscreen' },
  tags: ['!test', '!autodocs'],
}

const eventDays = [
  { dayIndex: 0, label: 'Día 1', date: '2026-12-12' },
  { dayIndex: 1, label: 'Día 2', date: '2026-12-13' },
]

const GATE = { label: 'Puerta general', zoneScopes: ['gate_tickets'] }
const COACH = [
  { label: 'Espectador', zoneScopes: ['gate_tickets'] },
  { label: 'Entrenador', zoneScopes: ['athletes_coaches'] },
]
const ONE_DAY = 'Incluye el ingreso solamente para un día del evento, sea día 1 o día 2'
const TWO_DAYS = 'Incluye el ingreso los dos días del evento'

const event = {
  id: 'pitbull-classic-2026',
  slug: 'pitbull-classic-2026',
  title: 'Pitbull Classic',
  date: '12-13 Dic',
  venue: 'La Troupé multieventos - Banfield',
  status: 'abierto',
  pricing: { ticketsEnabled: true, ticketAddons: [] },
  eventDays,
  ticketTypes: [
    { id: 'pg1', name: 'Público General 1 Día', description: ONE_DAY, price: 17000, sortOrder: 0, dayIndexes: [0, 1], credentials: [GATE] },
    { id: 'pg2', name: 'Público General 2 Días', description: TWO_DAYS, price: 24000, sortOrder: 1, dayIndexes: [0, 1], credentials: [GATE] },
    { id: 'en1', name: 'Entrenador 1 Día', description: ONE_DAY, price: 27000, sortOrder: 2, dayIndexes: [0, 1], credentials: COACH },
    { id: 'en2', name: 'Entrenador 2 Días', description: TWO_DAYS, price: 37000, sortOrder: 3, dayIndexes: [0, 1], credentials: COACH },
  ],
}

const account = {
  name: 'Lucía Ferraro',
  email: 'lucia.ferraro@example.com',
  dni: '30000000',
  emailVerified: true,
}

function ReelCheckout(args) {
  const [createdOrder, setCreatedOrder] = useState(null)

  async function onSubmitTicketPurchase(_domEvent, purchaseEvent, attendees, paymentMethod) {
    const channel = paymentMethod === 'cash_pitbull' ? 'cash_pitbull' : 'bank_transfer'
    const order = {
      type: 'tickets',
      orderId: 'order-reel-1',
      orderAccessToken: 'reel-token',
      eventSlug: purchaseEvent?.slug ?? event.slug,
      eventTitle: purchaseEvent?.title ?? event.title,
      quantity: attendees?.length ?? 1,
      amount: (attendees ?? []).reduce(
        (sum, attendee) => sum + (event.ticketTypes.find((type) => type.id === attendee.ticketTypeId)?.price ?? 0),
        0,
      ),
      currency: 'ARS',
      reference: 'TORD-7K2M',
      paymentMethod: 'manual',
      manualPaymentChannel: channel,
      status: 'pendiente',
      paymentMode: 'payment',
      payerEmail: account.email,
      createdAt: new Date().toISOString(),
      tickets: [],
    }
    setCreatedOrder(order)
    return { tickets: [], createdOrder: order }
  }

  async function onUploadPaymentProof() {
    setCreatedOrder((current) => current && { ...current, paymentProofUploadedAt: new Date().toISOString() })
    return { ok: true }
  }

  return (
    <TicketsPage
      {...args}
      createdOrder={createdOrder}
      onSubmitTicketPurchase={onSubmitTicketPurchase}
      onUploadPaymentProof={onUploadPaymentProof}
    />
  )
}

export const Compra = {
  render: (args) => <ReelCheckout {...args} />,
  args: {
    event,
    events: [event],
    tickets: [],
    account,
    onNavigate: () => {},
    onLookupTicketOrder: async () => ({}),
  },
}
