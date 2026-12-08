import { expect, within } from 'storybook/test'
import '../../styles/pages/account.css'
import CompetitorCredentialTicket from './CompetitorCredentialTicket.jsx'

/**
 * La credencial de competidor en Mis tickets. Persona ficticia; el QR se arma
 * en el navegador con un token inventado.
 */
const athlete = {
  id: 'atleta-demo',
  fullName: 'Lucía Ferraro',
  credentialToken: 'b2222222-2222-4222-8222-222222222222',
}

const registration = {
  id: 'reg-demo',
  status: 'confirmada',
  event: 'Pitbull Classic',
  eventSlug: 'pitbull-classic-2026',
  eventStartsAt: '2099-12-12T09:00:00-03:00',
  eventEndsAt: '2099-12-13T20:00:00-03:00',
  division: 'Junior',
  category: 'Raw With Wraps',
  schedule: {
    dayId: 'dia-1',
    dayIndex: 0,
    dayLabel: 'Día 1',
    dayDate: '2099-12-12',
    sessionId: 'tanda-1',
    sessionName: 'Ronda 4.A',
    platform: 'Plataforma 1',
    weighInAt: null,
    startsAt: '2099-12-12T14:00:00-03:00',
  },
}

export default {
  title: 'Cuenta/Mis tickets/Credencial de competidor',
  component: CompetitorCredentialTicket,
  decorators: [
    (Story) => (
      <main className="page page--design account-page--design">
        <section className="account-section account-section--neutral" style={{ maxWidth: 760 }}>
          <Story />
        </section>
      </main>
    ),
  ],
  args: { athlete, registrations: [registration], onOpenCredential: () => {} },
}

export const ConTanda = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const card = canvas.getByRole('article', { name: 'Pitbull Classic' })
    await expect(within(card).getByText('4.A')).toBeInTheDocument()
    await expect(within(card).getByText('14:00')).toBeInTheDocument()
    await expect(within(card).getByRole('group')).toBeInTheDocument()
  },
}

/** Inscripto sin tanda asignada todavía: lo dice en vez de dejar el hueco. */
export const TandaAConfirmar = {
  args: { registrations: [{ ...registration, schedule: null }] },
}
