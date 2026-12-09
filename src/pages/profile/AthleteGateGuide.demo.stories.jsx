import '../../styles/pages/account.css'
import QrCredentialSection from './QrCredentialSection.jsx'

/**
 * Pantallas para grabar "Cómo entrar a competir"
 * (`scripts/record-athlete-tutorial.mjs`): la credencial del atleta en su
 * cuenta. Persona, torneos y códigos ficticios. El código de puerta lo pide la
 * sección a la API: el grabador lo simula. No corre en los tests.
 */
export default {
  title: 'Demo/TutorialAtleta',
  component: QrCredentialSection,
  parameters: { layout: 'fullscreen' },
  tags: ['!test', '!autodocs'],
  args: {
    athlete: {
      id: 'ath-guide-1',
      fullName: 'Martina Rivas',
      credentialToken: 'd4444444-4444-4444-8444-444444444444',
      photoUrl: null,
    },
    membership: {
      id: 'mem-guide-1',
      memberCode: 'PLU-00421',
      status: 'activa',
      year: 2026,
      startDate: '2026-01-15',
      expirationDate: '2027-01-31',
      qrToken: 'd4444444-4444-4444-8444-444444444444',
    },
    latestMembership: null,
    onNavigateSection: () => {},
    onNavigate: () => {},
  },
  decorators: [
    // La misma cadena de ancestros que AthleteProfilePage.
    (Story) => (
      <main className="page page--design account-page--design">
        <div className="account-main">
          <div className="account-sections">
            <div className="account-tab-panel">
              <Story />
            </div>
          </div>
        </div>
      </main>
    ),
  ],
}

const inDays = (days) => new Date(Date.now() + days * 86_400_000).toISOString()
const EVENTS = [
  { slug: 'pitbull-classic-2026', venue: 'La Troupé multieventos', location: 'Banfield, Buenos Aires' },
  { slug: 'barbell-submission-2027', venue: 'Virtus Fitness', location: 'Berazategui' },
]
const day = inDays(7).slice(0, 10)

const CONFIRMED = {
  id: 'reg-guide-1',
  event: 'Pitbull Classic 2026',
  eventSlug: 'pitbull-classic-2026',
  eventStartsAt: inDays(7),
  status: 'confirmada',
  requiresMembership: true,
  division: 'Open',
  category: 'Raw',
  categories: ['Raw'],
  declaredWeightClass: '63',
  modalities: ['full_power'],
  schedule: {
    dayId: 'day-1',
    dayLabel: 'Día 1',
    dayDate: day,
    sessionId: 'session-1a',
    sessionName: 'Ronda 1.A',
    weighInAt: `${day}T10:00:00.000Z`,
    startsAt: `${day}T12:00:00.000Z`,
    platform: 'Plataforma 1',
  },
}

/** Inscripción confirmada y ubicada en la grilla: QR, código y descargas. */
export const Credencial = {
  args: { events: EVENTS, registrations: [CONFIRMED] },
}

/** Dos torneos: uno listo para entrar y otro con el pago pendiente. */
export const Accesos = {
  args: {
    events: EVENTS,
    registrations: [
      CONFIRMED,
      {
        id: 'reg-guide-2',
        event: 'Barbell Submission',
        eventSlug: 'barbell-submission-2027',
        eventStartsAt: inDays(120),
        status: 'pendiente_pago',
        requiresMembership: false,
      },
    ],
  },
}
