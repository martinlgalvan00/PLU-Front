import BuyerTicketsWallet from './BuyerTicketsWallet.jsx'
import { ticketDoorCode } from '../../lib/ticketDoorCode.js'

const ticket = {
  id: 'tk-story-1',
  attendeeName: 'Agustin Di santo',
  attendeeDni: '30111222',
  ticketCode: 'TCK-1',
  ticketTypeName: 'PÚBLICO GENERAL 2 DÍAS (Incluye el ingreso los dos días del evento)',
  accessDays: [
    { label: 'Día 1', date: '2026-12-12', dayIndex: 0 },
    { label: 'Día 2', date: '2026-12-13', dayIndex: 1 },
  ],
}

export default {
  title: 'Cuenta/BuyerTicketsWallet',
  component: BuyerTicketsWallet,
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 666 }}>
        <Story />
      </div>
    ),
  ],
}

/** Compra todavía sin acreditar: la fila es el objeto, el QR no está. */
export const Pendiente = {
  args: {
    orderStatus: 'pendiente',
    event: { title: 'Pitbull Classic', slug: 'pitbull-classic' },
    tickets: [ticket],
  },
}

/** Sin pagar, en efectivo en el lugar: arriba, el código para seguridad. */
export const PendienteEfectivoEnLaPuerta = {
  args: {
    ...Pendiente.args,
    doorCode: ticketDoorCode({
      status: 'pendiente',
      reference: 'TORD-2d32bc7e3c09e1ee',
      manualPaymentChannel: 'cash_pitbull',
      amount: 25000,
      currency: 'ARS',
    }),
  },
}

const pitbull = {
  title: 'Pitbull Classic 2026',
  slug: 'pitbull-classic-2026',
  date: '12 de diciembre',
  venue: 'Maximal Strength Club',
}

const day1 = [{ label: 'Día 1', date: '2026-12-12', dayIndex: 0 }]

function live(id, overrides = {}) {
  return {
    id,
    attendeeName: 'Agustin Di Santo',
    attendeeDni: '30111222',
    ticketCode: `TCK-${id}`,
    gateCode: 'K7M-2QD',
    qrToken: `00000000-0000-4000-8000-00000000000${id.length}`,
    credentialState: 'live',
    status: 'pagada',
    eventSlug: pitbull.slug,
    eventTitle: pitbull.title,
    accessDays: day1,
    bundleId: id,
    isPrimaryCredential: true,
    ticketTypeName: 'PÚBLICO GENERAL 1 DÍA',
    credentialScopes: ['gate_tickets'],
    ...overrides,
  }
}

const coachPair = [
  live('coach-1', {
    ticketTypeName: 'ENTRENADOR 1 DÍA',
    credentialLabel: 'ENTRENADOR',
    credentialScopes: ['athletes_coaches'],
    bundleId: 'bundle-coach',
  }),
  live('coach-2', {
    ticketTypeName: 'ENTRENADOR 1 DÍA',
    credentialLabel: 'Espectador',
    credentialScopes: ['gate_tickets'],
    bundleId: 'bundle-coach',
    isPrimaryCredential: false,
    qrToken: '00000000-0000-4000-8000-000000000099',
    gateCode: 'P4R-9XT',
  }),
]

/** Entrenador: una compra, dos credenciales de la misma persona. */
export const EntrenadorDosCredenciales = {
  args: { orderStatus: 'aprobado', event: pitbull, tickets: coachPair },
}

/** Entrenador y, en la misma cuenta, el espectador de otra persona. */
export const EntrenadorMasEspectador = {
  args: {
    orderStatus: 'aprobado',
    event: pitbull,
    tickets: [...coachPair, live('spec-1', { attendeeName: 'Camila Rearte', attendeeDni: '33444555' })],
  },
}

/** Compra para la familia: tres personas, cada una con su PDF. La tercera
 *  todavía no se habilita. Datos ficticios. */
export const CompraFamiliar = {
  args: {
    orderStatus: 'aprobado',
    event: pitbull,
    tickets: [
      live('fam-1', { attendeeName: 'Camila Rearte', ticketCode: 'TCK-00021' }),
      live('fam-2', {
        attendeeName: 'Juan Rearte',
        ticketCode: 'TCK-00022',
        qrToken: '00000000-0000-4000-8000-000000000022',
        gateCode: 'K7W-3PN',
      }),
      {
        ...live('fam-3', { attendeeName: 'Sofía Rearte', ticketCode: 'TCK-00023' }),
        qrToken: null,
        gateCode: null,
        passSealed: true,
        revealAt: '2026-12-11T12:00:00.000Z',
      },
    ],
  },
}

/** Compra sin acreditar con el par del entrenador y un espectador. */
export const PendienteEntrenadorMasEspectador = {
  args: {
    orderStatus: 'pendiente',
    event: pitbull,
    tickets: [
      ...coachPair.map((item) => ({ ...item, qrToken: null, gateCode: null, credentialState: null })),
      { ...live('spec-1', { attendeeName: 'Camila Rearte', attendeeDni: '33444555' }), qrToken: null, gateCode: null, credentialState: null },
    ],
  },
}

/** Entrada ya usada en la puerta. */
export const EntradaUsada = {
  args: {
    orderStatus: 'aprobado',
    event: pitbull,
    tickets: [live('used-1', { credentialState: 'used', qrToken: null, gateCode: null })],
  },
}

// Beneficios de ejemplo: uno ya entregado en la mesa y otro por retirar.
const perks = [
  {
    id: 'addon-remera',
    label: 'Remera oficial',
    price: 25000,
    redeemLabel: 'Retirala en el stand de merch, al lado de la mesa.',
    redeemedAt: '2026-12-12T13:42:00.000Z',
  },
  {
    id: 'addon-cafe',
    label: 'Café + medialunas',
    price: 6000,
    redeemLabel: 'En el buffet, cualquier momento del día.',
    redeemedAt: null,
  },
]

/** Entrada con beneficios: uno canjeado y otro por canjear. */
export const ConBeneficios = {
  args: {
    orderStatus: 'aprobado',
    event: pitbull,
    tickets: [live('perk-1', { addons: perks })],
  },
}

/** Ya entró y le queda un beneficio: se canjea en la mesa con el DNI. */
export const UsadaConBeneficioPendiente = {
  args: {
    orderStatus: 'aprobado',
    event: pitbull,
    tickets: [
      live('perk-used', { credentialState: 'used', qrToken: null, gateCode: null, addons: perks }),
    ],
  },
}

/** Pase todavía sellado: se habilita antes del evento. */
export const PaseSellado = {
  args: {
    orderStatus: 'aprobado',
    event: pitbull,
    tickets: [
      live('sealed-1', {
        credentialState: null,
        qrToken: null,
        gateCode: null,
        passSealed: true,
        // 24 h antes del día 1 del Pitbull (12/12, 9 h en Argentina).
        revealAt: '2026-12-11T12:00:00.000Z',
        validFrom: '2026-12-12T12:00:00.000Z',
      }),
    ],
  },
}

/* ── Pase de 1 día con 2 QRs (Espectador + ENTRENADOR) ─────────────────────
   Una compra, dos QRs, UNA entrada: el primer ingreso con cualquiera fija el
   día de los dos (20271203100000). */

const twoDays = [
  { id: 'day-1', label: 'Día 1', date: '2026-12-12', dayIndex: 0 },
  { id: 'day-2', label: 'Día 2', date: '2026-12-13', dayIndex: 1 },
]

function coachDayPass(overrides = {}) {
  const shared = {
    ticketTypeName: 'ENTRENADOR 1 DÍA',
    bundleId: 'bundle-coach-day',
    validityMode: 'first_entry_day',
    accessDays: twoDays,
    ...overrides.shared,
  }
  return [
    live('coach-day-1', {
      ...shared,
      credentialLabel: 'Espectador',
      credentialScopes: ['gate_tickets'],
      ...overrides.spectator,
    }),
    live('coach-day-2', {
      ...shared,
      credentialLabel: 'ENTRENADOR',
      credentialScopes: ['athletes_coaches'],
      isPrimaryCredential: false,
      qrToken: '00000000-0000-4000-8000-000000000098',
      gateCode: 'P4R-9XT',
      ...overrides.coach,
    }),
  ]
}

/** Sin elegir ni usar: un solo día, el primer ingreso lo fija para los dos. */
export const EntrenadorUnDiaAElegir = {
  args: {
    orderStatus: 'aprobado',
    event: pitbull,
    onChangeDay: async () => {},
    tickets: coachDayPass({
      shared: {
        dayChange: {
          state: 'open',
          deadline: '2026-12-05',
          options: twoDays.map(({ id, label, date, dayIndex }) => ({ id, label, date, dayIndex })),
        },
      },
    }),
  },
}

// "Hoy" de verdad: el estado depende del reloj, como en la billetera real.
const enteredToday = new Date(Date.now() - 60 * 60_000).toISOString()

/**
 * Entró con el de espectador hace una hora: el de ENTRENADOR sigue vivo hoy
 * (todavía tiene que mostrarlo en la entrada en calor).
 */
export const EntrenadorDiaFijadoHoy = {
  args: {
    orderStatus: 'aprobado',
    event: pitbull,
    tickets: coachDayPass({
      shared: { accessActivatedAt: enteredToday },
      spectator: { credentialState: 'used', checkedInAt: enteredToday, qrToken: null },
      coach: { credentialState: 'live' },
    }),
  },
}

/** El día fijado ya pasó: los dos vencidos, aunque el de ENTRENADOR nunca entró. */
export const EntrenadorDiaPasado = {
  args: {
    orderStatus: 'aprobado',
    event: pitbull,
    tickets: coachDayPass({
      shared: { accessActivatedAt: '2026-11-28T18:02:00.000Z', credentialState: 'expired', qrToken: null },
      spectator: { checkedInAt: '2026-11-28T18:02:00.000Z' },
    }),
  },
}
