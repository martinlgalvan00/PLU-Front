import BuyerTicketsWallet from '../components/ui/BuyerTicketsWallet.jsx'
import SecurityGatePage from './SecurityGatePage.jsx'
import SecurityStationPage from './SecurityStationPage.jsx'

/**
 * Puesto de Seguridad para grabar el tutorial (`scripts/record-station-tutorial.mjs`).
 * No trae API: el script la simula con `page.route`, así que fuera de la
 * grabación el puesto queda en "No se pudo conectar". No corre en los tests.
 */
export default {
  title: 'Demo/PuestoSeguridad',
  component: SecurityStationPage,
  parameters: { layout: 'fullscreen' },
  tags: ['!test', '!autodocs'],
}

export const Puesto = {
  args: {
    eventSlug: 'pitbull-classic-2026',
    zoneName: 'Entrada en calor',
    onExit: () => {},
  },
}

/** El mismo puesto en la puerta general (capítulos que pasan por las dos zonas). */
export const PuestoPuertaGeneral = {
  args: { ...Puesto.args, zoneName: 'Puerta general' },
}

const DEMO_EVENT = {
  title: 'Pitbull Classic 2026',
  slug: 'pitbull-classic-2026',
  date: '12 de diciembre',
  venue: 'Maximal Strength Club',
}

/** Una credencial lista para escanear, como la ve quien la muestra en la fila. Persona ficticia. */
function demoTicket(overrides) {
  return {
    attendeeDni: '30000000',
    credentialState: 'live',
    status: 'pagada',
    eventSlug: DEMO_EVENT.slug,
    eventTitle: DEMO_EVENT.title,
    accessDays: [{ label: 'Día 1', date: '2026-12-12', dayIndex: 0 }],
    isPrimaryCredential: true,
    ...overrides,
  }
}

function DemoWallet({ tickets }) {
  return (
    <div style={{ width: '100%', maxWidth: 420, margin: '0 auto', padding: 16, boxSizing: 'border-box' }}>
      <BuyerTicketsWallet orderStatus="aprobado" event={DEMO_EVENT} tickets={tickets} />
    </div>
  )
}

/** La entrada general, como la muestra el público en la fila (captura del tutorial). */
export const CredencialEspectador = {
  render: () => (
    <DemoWallet
      tickets={[
        demoTicket({
          id: 'demo-entrada-1',
          attendeeName: 'Lucía Ferraro',
          ticketCode: 'TCK-00012',
          gateCode: 'R8T-2WX',
          qrToken: 'e7777777-7777-4777-8777-777777777777',
          bundleId: 'demo-entrada-1',
          ticketTypeName: 'PÚBLICO GENERAL 1 DÍA',
          credentialScopes: ['gate_tickets'],
        }),
      ]}
    />
  ),
}

/**
 * La entrada de entrenador: dos QR de la misma compra. Queda elegido el
 * ENTRENADOR, que es el que abre la entrada en calor (captura del tutorial).
 */
export const CredencialEntrenador = {
  render: () => (
    <DemoWallet
      tickets={[
        demoTicket({
          id: 'demo-coach-2',
          attendeeName: 'Tomás Gómez',
          ticketCode: 'TCK-00031',
          gateCode: 'K4M-7QP',
          qrToken: 'c6666666-6666-4666-8666-666666666666',
          bundleId: 'demo-coach',
          ticketTypeName: 'ENTRENADOR 1 DÍA',
          credentialLabel: 'ENTRENADOR',
          credentialScopes: ['athletes_coaches'],
        }),
        demoTicket({
          id: 'demo-coach-1',
          attendeeName: 'Tomás Gómez',
          ticketCode: 'TCK-00030',
          gateCode: 'P9R-3XT',
          qrToken: 'c5555555-5555-4555-8555-555555555555',
          bundleId: 'demo-coach',
          isPrimaryCredential: false,
          ticketTypeName: 'ENTRENADOR 1 DÍA',
          credentialLabel: 'Espectador',
          credentialScopes: ['gate_tickets'],
        }),
      ]}
    />
  ),
}

/**
 * El ingreso al puesto con el código de puerta del mail (capítulo "Tu turno"
 * del tutorial). Completar el código queda "Ingresando…": no hay API.
 */
export const IngresoPuerta = {
  render: () => (
    <SecurityGatePage
      adminEvents={[{ ...DEMO_EVENT, location: 'Buenos Aires' }]}
      eventSlug={DEMO_EVENT.slug}
      session={null}
      onLogin={() => new Promise(() => {})}
      onLoginWithToken={() => new Promise(() => {})}
      onExit={() => {}}
    />
  ),
}

/* Lo que cada persona ficticia del tutorial muestra en su teléfono. La cámara
 * simulada de `scripts/record-station-tutorial.mjs` filma esta pantalla: el
 * puesto lee el mismo QR que en la puerta. Los tokens son los del grabador. */
const GENERAL = { ticketTypeName: 'PÚBLICO GENERAL 1 DÍA', credentialScopes: ['gate_tickets'] }
const coachTickets = (primary) => [
  demoTicket({
    id: 'demo-coach-2',
    attendeeName: 'Tomás Gómez',
    ticketCode: 'TCK-00031',
    gateCode: 'K4M-7QP',
    qrToken: 'c6666666-6666-4666-8666-666666666666',
    bundleId: 'demo-coach',
    isPrimaryCredential: primary === 'coach',
    ticketTypeName: 'ENTRENADOR 1 DÍA',
    credentialLabel: 'ENTRENADOR',
    credentialScopes: ['athletes_coaches'],
  }),
  demoTicket({
    id: 'demo-coach-1',
    attendeeName: 'Tomás Gómez',
    ticketCode: 'TCK-00030',
    gateCode: 'P9R-3XT',
    qrToken: 'c5555555-5555-4555-8555-555555555555',
    bundleId: 'demo-coach',
    isPrimaryCredential: primary === 'coachGate',
    ticketTypeName: 'ENTRENADOR 1 DÍA',
    credentialLabel: 'Espectador',
    credentialScopes: ['gate_tickets'],
  }),
]
const generalTicket = (id, name, qrToken, gateCode) =>
  demoTicket({ id, bundleId: id, attendeeName: name, ticketCode: id.toUpperCase(), gateCode, qrToken, ...GENERAL })
const PHONE_SCREENS = {
  spectator: { tickets: [generalTicket('tck-00012', 'Lucía Ferraro', 'e7777777-7777-4777-8777-777777777777', 'R8T-2WX')] },
  coach: { tickets: coachTickets('coach') },
  coachGate: { tickets: coachTickets('coachGate') },
  used: { tickets: [generalTicket('tck-00044', 'Paula Méndez', 'e8888888-8888-4888-8888-888888888888', 'M7K-3TP')] },
  unpaid: { tickets: [generalTicket('tck-00051', 'Nicolás Paz', 'e9999999-9999-4999-8999-999999999999', 'W4N-8RX')] },
  expired: { tickets: [generalTicket('tck-00058', 'Julieta Sosa', 'eaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Q2V-6HJ')] },
  // Una entrada de otro torneo.
  otherEvent: {
    event: { ...DEMO_EVENT, title: 'Barbell Submission 2025', slug: 'barbell-submission-2025', date: '15 de marzo' },
    tickets: [{ ...generalTicket('tck-00063', 'Martín Ruiz', 'ebbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'T6P-9KD'), eventSlug: 'barbell-submission-2025', eventTitle: 'Barbell Submission 2025' }],
  },
  // Un QR que el puesto no conoce.
  unknown: { tickets: [generalTicket('tck-00077', 'Sofía Herrera', 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0', 'H3N-6VB')] },
}

/** La pantalla del teléfono de una persona del tutorial (`?args=who:used`). */
export const CredencialPersona = {
  args: { who: 'spectator' },
  argTypes: { who: { control: 'select', options: Object.keys(PHONE_SCREENS) } },
  render: ({ who }) => {
    const screen = PHONE_SCREENS[who] ?? PHONE_SCREENS.spectator
    return (
      <div style={{ width: '100%', maxWidth: 420, margin: '0 auto', padding: 16, boxSizing: 'border-box' }}>
        <BuyerTicketsWallet orderStatus="aprobado" event={screen.event ?? DEMO_EVENT} tickets={screen.tickets} />
      </div>
    )
  },
}
