import '../../styles/pages/admin.css'
import ManualTicketSaleDialog from './ManualTicketSaleDialog.jsx'

/**
 * Venta en la puerta para filmar el reel "Así funciona tu QR"
 * (`video/reel-qr/scripts/capture.mjs`, toma `mostrador`). Tipos y precios son
 * los del Pitbull Classic 2026 publicados en /entradas (10/12/2026), los mismos
 * que usa Demo/ReelVenta; la persona (Martín Sosa) es ficticia. La venta no
 * sale a ninguna API: el cobro en efectivo se aprueba en memoria y devuelve la
 * entrada con su QR y su código de puerta. No corre en los tests.
 */
export default {
  title: 'Demo/ReelMostrador',
  component: ManualTicketSaleDialog,
  parameters: { layout: 'fullscreen' },
  tags: ['!test', '!autodocs'],
}

const EVENTS = [
  {
    slug: 'pitbull-classic-2026',
    title: 'Pitbull Classic',
    currency: 'ARS',
    ticketTypes: [
      { id: 'pg1', name: 'Público General 1 Día', active: true, price: 17000 },
      { id: 'pg2', name: 'Público General 2 Días', active: true, price: 24000 },
      { id: 'en1', name: 'Entrenador 1 Día', active: true, price: 27000 },
      { id: 'en2', name: 'Entrenador 2 Días', active: true, price: 37000 },
    ],
  },
]

const PRICES = new Map(EVENTS[0].ticketTypes.map((type) => [type.id, type.price]))
const NAMES = new Map(EVENTS[0].ticketTypes.map((type) => [type.id, type.name]))
const GATE_CODES = ['H3P-8WN', 'R6T-2KD', 'M9C-4QV']

async function sellInMemory(payload) {
  await new Promise((done) => setTimeout(done, 700))
  return {
    approved: payload.manualPaymentChannel === 'cash_pitbull',
    order: {
      amount: payload.attendees.reduce((sum, attendee) => sum + (PRICES.get(attendee.ticketTypeId) ?? 0), 0),
      currency: 'ARS',
    },
    tickets: payload.attendees.map((attendee, index) => ({
      id: `reel-door-${index + 1}`,
      attendeeName: attendee.fullName,
      ticketTypeId: attendee.ticketTypeId,
      credentialLabel: NAMES.get(attendee.ticketTypeId),
      ticketCode: `TCK-PUERTA-${index + 1}`,
      gateCode: GATE_CODES[index % GATE_CODES.length],
      qrToken: `reel-door-token-${index + 1}`,
    })),
  }
}

export const Mostrador = {
  args: {
    events: EVENTS,
    initialEventSlug: 'pitbull-classic-2026',
    onCancel: () => {},
    onConfirm: sellInMemory,
  },
}
