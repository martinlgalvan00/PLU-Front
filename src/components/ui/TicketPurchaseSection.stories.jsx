import TicketPurchaseSection from './TicketPurchaseSection.jsx'

const event = {
  title: 'Apertura Nacional 2026',
  slug: 'apertura-nacional-2026',
  eventDays: [
    { dayIndex: 0, label: 'Día 1', date: '2026-12-11' },
    { dayIndex: 1, label: 'Día 2', date: '2026-12-12' },
  ],
}

const pricing = {
  ticketTypes: [
    {
      id: 'day1',
      name: 'Jornada inaugural',
      description: 'Acceso general válido únicamente durante el primer día del torneo.',
      price: 15000,
      quota: null,
      includedAddonIds: [],
      accessDays: [event.eventDays[0]],
    },
    {
      id: 'both',
      name: 'Experiencia completa',
      description: 'Viví las dos jornadas y todas las finales desde la tribuna general.',
      price: 25000,
      quota: null,
      includedAddonIds: [],
      accessDays: event.eventDays,
    },
  ],
  addons: [
    {
      id: 'meet-greet',
      label: 'Meet & Greet',
      price: 5000,
      description: 'Encuentro con atletas destacados.',
    },
  ],
}

export default {
  title: 'UI/TicketPurchaseSection',
  component: TicketPurchaseSection,
  tags: ['autodocs'],
  args: {
    event,
    pricing,
    tickets: [],
    createdOrder: null,
    onSubmit: async () => ({}),
    onApprovePayment: () => {},
    onUploadPaymentProof: async () => ({}),
  },
}

export const Standard = {}

/**
 * Compra rechazada por el servidor: el error trae «Cómo resolverlo», el código
 * para soporte y cómo mandárnoslo. Cargá nombre, DNI y mail y tocá comprar.
 */
export const ErrorWithSupportCode = {
  args: {
    onShowHelp: () => {},
    onSubmit: async () => ({
      error: 'La venta de entradas ya cerro.',
      errorInfo: { requestId: '3f9a1c2e-77aa-4b1b-9c1d-0a1b2c3d4e5f', status: 409 },
    }),
  },
}

export const Editorial = {
  args: {
    editorial: true,
    manualPaymentEnabled: true,
    mercadoPagoEnabled: true,
    cashEnabled: false,
    wiseEnabled: false,
  },
}

/**
 * Con la sesión abierta. Pasá al paso de datos y cambiá el mail: si no es el
 * de la cuenta, avisa a dónde van las entradas y ofrece volver al de la cuenta.
 */
export const EditorialWithAccount = {
  args: {
    ...Editorial.args,
    account: {
      name: 'Martín Lucas',
      email: 'martin.lucas@hotmail.com',
      dni: '30111222',
      emailVerified: true,
    },
  },
}

export const Confirmation = {
  args: {
    createdOrder: {
      type: 'tickets',
      orderId: 'order-1',
      eventTitle: event.title,
      quantity: 1,
      amount: 15000,
      status: 'aprobado',
      paymentMethod: 'mercado_pago',
    },
    tickets: [
      {
        id: 'ticket-1',
        orderId: 'order-1',
        attendeeName: 'Juan Pérez',
        attendeeDni: '30111222',
        ticketCode: 'TCK-0001',
        gateCode: 'K4M-7QP',
        qrToken: 'qr-story-1',
        ticketTypeId: 'both',
        ticketTypeName: 'Ambos días',
        status: 'pagada',
        eventTitle: event.title,
      },
    ],
  },
}

/** Confirmación en el checkout público: acá vive "Compartir por WhatsApp". */
export const ConfirmationEditorial = {
  args: {
    ...Confirmation.args,
    editorial: true,
  },
}

/**
 * Compra en efectivo creada y sin pagar: la persona puede volver a elegir el
 * medio de pago sin cargar todo de nuevo.
 */
export const PendingCashSwitchMethod = {
  args: {
    editorial: true,
    cashEnabled: true,
    manualPaymentEnabled: true,
    cashPayment: { venue: 'Club Atlético, Buenos Aires' },
    onSwitchPaymentMethod: async () => ({ ok: true }),
    createdOrder: {
      type: 'tickets',
      orderId: 'order-2',
      orderAccessToken: 'token-de-la-historia-0123456789abcdef',
      eventTitle: event.title,
      eventSlug: event.slug,
      quantity: 1,
      amount: 15000,
      currency: 'ARS',
      reference: 'TORD-AB12CD34',
      status: 'pendiente',
      paymentMethod: 'manual',
      manualPaymentChannel: 'cash_pitbull',
      paymentProofUploadedAt: null,
    },
  },
}

/** Compra acreditada en el checkout público: se puede arrancar otra. */
export const ConfirmationStartNewPurchase = {
  args: {
    ...ConfirmationEditorial.args,
    onStartNewPurchase: () => {},
  },
}
