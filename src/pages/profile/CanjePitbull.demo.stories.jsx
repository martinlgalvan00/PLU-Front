import '../../styles/pages/account.css'
import BuyerTicketsWallet from '../../components/ui/BuyerTicketsWallet.jsx'
import QrCredentialSection from './QrCredentialSection.jsx'

/**
 * Pantallas para grabar el video "Cómo entrar al Pitbull Classic"
 * (`scripts/record-canje-pitbull.mjs`): la entrada del público y la credencial
 * del competidor, con la fecha y la sede reales del evento y personas
 * ficticias. No corre en los tests.
 */
export default {
  title: 'Demo/CanjePitbull',
  parameters: { layout: 'fullscreen' },
  tags: ['!test', '!autodocs'],
}

const PITBULL = {
  title: 'Pitbull Classic 2026',
  slug: 'pitbull-classic-2026',
  date: '12 y 13 de diciembre',
  venue: 'La Troupe Multiespacio',
}

function demoTicket(overrides) {
  return {
    attendeeDni: '30000000',
    credentialState: 'live',
    status: 'pagada',
    eventSlug: PITBULL.slug,
    eventTitle: PITBULL.title,
    accessDays: [{ label: 'Día 1', date: '2026-12-12', dayIndex: 0 }],
    isPrimaryCredential: true,
    ticketTypeName: 'PÚBLICO GENERAL 1 DÍA',
    credentialScopes: ['gate_tickets'],
    ...overrides,
  }
}

/** Una compra de dos entradas: cada persona con su QR y su código de puerta. */
export const EntradaPublico = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 420, margin: '0 auto', padding: 16, boxSizing: 'border-box' }}>
      <BuyerTicketsWallet
        orderStatus="aprobado"
        event={PITBULL}
        tickets={[
          demoTicket({
            id: 'canje-1',
            attendeeName: 'Lucía Ferraro',
            ticketCode: 'TCK-00012',
            gateCode: 'R8T-2WX',
            qrToken: 'e7777777-7777-4777-8777-777777777777',
            bundleId: 'canje-1',
          }),
          demoTicket({
            id: 'canje-2',
            attendeeName: 'Martín Ferraro',
            attendeeDni: '30000001',
            ticketCode: 'TCK-00013',
            gateCode: 'H6N-4KV',
            qrToken: 'e8888888-8888-4888-8888-888888888888',
            bundleId: 'canje-2',
          }),
        ]}
      />
    </div>
  ),
}

/**
 * El competidor inscripto: el QR de su cuenta, con el día y la tanda "a
 * confirmar" (no se inventa un cronograma).
 */
export const CredencialCompetidor = {
  render: () => (
    <main className="page page--design account-page--design">
      <div className="account-main">
        <div className="account-sections">
          <div className="account-tab-panel">
            <QrCredentialSection
              athlete={{
                id: 'ath-canje',
                fullName: 'Valentina Ríos',
                credentialToken: 'PLU-ARG-2026-042',
                photoUrl: null,
              }}
              membership={{
                id: 'mem-canje',
                memberCode: 'PLU-ARG-2026-042',
                status: 'activa',
                year: 2026,
                startDate: '2026-02-01',
                expirationDate: '2027-01-31',
                qrToken: 'PLU-ARG-2026-042',
              }}
              latestMembership={null}
              events={[
                {
                  slug: PITBULL.slug,
                  venue: PITBULL.venue,
                  location: 'Banfield, Buenos Aires',
                },
              ]}
              registrations={[
                {
                  id: 'reg-canje',
                  event: PITBULL.title,
                  eventSlug: PITBULL.slug,
                  eventStartsAt: '2026-12-12T09:00:00-03:00',
                  status: 'confirmada',
                  requiresMembership: true,
                  division: 'Open',
                  category: 'Raw',
                  categories: ['Raw'],
                  declaredWeightClass: '63',
                  modalities: ['full_power'],
                },
              ]}
              onNavigateSection={() => {}}
              onNavigate={() => {}}
            />
          </div>
        </div>
      </div>
    </main>
  ),
}
