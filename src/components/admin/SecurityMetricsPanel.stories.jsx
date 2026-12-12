import '../../styles/pages/admin.css'
import '../../styles/pages/checkin-app.css'
import AdminEventCommandCenter from './AdminEventCommandCenter.jsx'
import SecurityPulseBoard from './SecurityPulseBoard.jsx'
import '../../styles/components/security-pulse-board.css'

/**
 * Pestaña Métricas tal como la ve la página de Seguridad (/puerta): carga
 * solo los estilos que carga esa página (admin.css + checkin-app.css), NO
 * los del panel de administración. Si un componente depende de una hoja que
 * solo importa AdminPage, acá se ve roto igual que en la puerta.
 */
const MIN = 60_000
const ago = (minutes) => new Date(Date.now() - minutes * MIN).toISOString()

function pulseBoard() {
  return {
    serverNow: new Date().toISOString(),
    intervalMinutes: 40,
    graceMinutes: 10,
    bucketMinutes: 20,
    windowHours: 8,
    totals: {
      answersLastHour: 1,
      okLastHour: 1,
      issuesLastHour: 0,
      okRateLastHour: 100,
      openIssues: 0,
      activePeople: 1,
      okPeople: 1,
      latePeople: 0,
      issuePeople: 0,
      pendingOffline: 0,
      silentAreas: 3,
    },
    people: [
      {
        accountId: 'u1',
        name: 'Agustín Di Santo',
        role: 'Administrador',
        gate: null,
        lastAnsweredAt: ago(4),
        lastOk: true,
        lastStatus: null,
        pendingOffline: 0,
        online: true,
        answers: 1,
        issues: 0,
        state: 'ok',
      },
    ],
    series: [{ start: ago(20), ok: 1, issues: 0 }],
    openIssues: [],
    issues: [],
    areas: [
      { name: 'Puerta principal', zone: true, onShift: true, state: 'silent', assigned: 3, active: 0, ok: 0, late: 0, issue: 0, openIssues: 0, silentMembers: ['Adrián Galván', 'Emiliano Osso', 'Santino Céspedes'], lastAnsweredAt: null },
      { name: 'Entrada en calor', zone: true, onShift: true, state: 'silent', assigned: 1, active: 0, ok: 0, late: 0, issue: 0, openIssues: 0, silentMembers: ['Alejandro Gusmerotti'], lastAnsweredAt: null },
      { name: 'Plataforma', zone: true, onShift: true, state: 'silent', assigned: 1, active: 0, ok: 0, late: 0, issue: 0, openIssues: 0, silentMembers: ['Agustín Agustín'], lastAnsweredAt: null },
      { name: null, zone: false, onShift: true, state: 'ok', assigned: 0, active: 1, ok: 1, late: 0, issue: 0, openIssues: 0, silentMembers: [], lastAnsweredAt: ago(4) },
    ],
  }
}

function commandCenter() {
  const series = Array.from({ length: 60 }, (_, index) => ({
    minute: new Date(Math.floor((Date.now() - (59 - index) * MIN) / MIN) * MIN).toISOString(),
    count: index > 54 ? 1 : 0,
  }))
  return {
    event: { slug: 'pitbull-classic-2026', title: 'Pitbull Classic' },
    serverNow: new Date().toISOString(),
    people: {
      ticketsIssued: 385,
      ticketsPending: 0,
      competitorsConfirmed: 250,
      spectatorsInToday: 2,
      spectatorsInTotal: 2,
      competitorsInToday: 1,
      competitorsInTotal: 1,
    },
    rate: { minutes: 60, series },
    attempts: {
      total: 5,
      admitted: 3,
      alreadyUsed: 1,
      invalid: 0,
      notEligible: 1,
      deniedByStaff: 0,
      offline: 0,
      rejectedOffline: 0,
      paperAdmitted: 0,
      paperRejected: 0,
    },
    stations: [
      ['Agustín Di Santo', 'Puerta principal', 3, 3],
    ].map(([name, gate, minutesAgo, admitted]) => ({
      station: name,
      label: name,
      gate,
      lastScanAt: ago(minutesAgo),
      lastRecordedAt: ago(minutesAgo),
      scansToday: admitted + 2,
      scansLast15: admitted,
      admittedToday: admitted,
      offlineToday: 0,
    })),
  }
}

function MetricsTab({ onLoadPulse, onLoadCenter }) {
  return (
    <div className="checkin-app" style={{ minHeight: 'auto' }}>
      <main className="checkin-app__main">
        <section className="checkin-app__metrics-tab">
          <div className="checkin-app__metrics">
            <SecurityPulseBoard
              eventSlug="pitbull-classic-2026"
              onLoad={onLoadPulse}
              onRequest={async () => ({ request: { id: 'r1', requestedAt: new Date().toISOString() } })}
              onResolve={async () => ({})}
            />
            <AdminEventCommandCenter eventSlug="pitbull-classic-2026" onLoad={onLoadCenter} />
          </div>
        </section>
      </main>
    </div>
  )
}

export default {
  title: 'Seguridad/Métricas',
  component: MetricsTab,
  parameters: { layout: 'fullscreen' },
  args: {
    onLoadPulse: async () => pulseBoard(),
    onLoadCenter: async () => commandCenter(),
  },
}

/** Como la captura del 11/12 a la noche: tres áreas en turno sin respuestas. */
export const AreasSinRespuestas = {}
