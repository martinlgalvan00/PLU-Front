import BuyerTicketsWallet from '../components/ui/BuyerTicketsWallet.jsx'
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
