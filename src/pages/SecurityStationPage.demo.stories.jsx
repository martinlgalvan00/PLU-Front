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

/** La entrada como la muestra el público en la fila (captura del tutorial). Persona ficticia. */
export const CredencialEntrada = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 420, margin: '0 auto', padding: 16, boxSizing: 'border-box' }}>
      <BuyerTicketsWallet
        orderStatus="aprobado"
        event={{
          title: 'Pitbull Classic 2026',
          slug: 'pitbull-classic-2026',
          date: '12 de diciembre',
          venue: 'Maximal Strength Club',
        }}
        tickets={[
          {
            id: 'demo-entrada-1',
            attendeeName: 'Lucía Ferraro',
            attendeeDni: '30000000',
            ticketCode: 'TCK-00012',
            gateCode: 'R8T-2WX',
            qrToken: 'b2222222-2222-4222-8222-222222222222',
            credentialState: 'live',
            status: 'pagada',
            eventSlug: 'pitbull-classic-2026',
            eventTitle: 'Pitbull Classic 2026',
            accessDays: [{ label: 'Día 1', date: '2026-12-12', dayIndex: 0 }],
            bundleId: 'demo-entrada-1',
            isPrimaryCredential: true,
            ticketTypeName: 'PÚBLICO GENERAL 1 DÍA',
            credentialScopes: ['gate_tickets'],
          },
        ]}
      />
    </div>
  ),
}
