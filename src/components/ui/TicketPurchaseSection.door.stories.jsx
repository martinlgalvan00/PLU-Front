import TicketPurchaseSection from './TicketPurchaseSection.jsx'

// Modo puerta (`/entradas?puerta=1`): lo que ve quien está en la fila cuando
// ya subió el comprobante. El resto del checkout es el de siempre.
const event = { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' }

export default {
  title: 'UI/TicketPurchaseSection/Modo puerta',
  component: TicketPurchaseSection,
  parameters: { layout: 'padded' },
}

export const ComprobanteSubido = {
  args: {
    editorial: true,
    showPassPreview: false,
    doorMode: true,
    event,
    pricing: {
      eventDays: [],
      ticketTypes: [{ id: 'general', name: 'PÚBLICO GENERAL 2 DÍAS', price: 20000 }],
      addons: [],
    },
    tickets: [],
    manualPaymentEnabled: true,
    accountDetails: { alias: 'plu.argentina', holder: 'Powerlifting United Argentina' },
    createdOrder: {
      type: 'tickets',
      orderId: 'order-1',
      eventTitle: event.title,
      eventSlug: event.slug,
      quantity: 1,
      amount: 20000,
      currency: 'ARS',
      reference: 'TORD-AB12CD',
      paymentMethod: 'transferencia',
      manualPaymentChannel: 'bank_transfer',
      status: 'pendiente',
      paymentProofUploadedAt: new Date().toISOString(),
    },
    onSubmit: () => {},
    onUploadPaymentProof: () => {},
  },
}
