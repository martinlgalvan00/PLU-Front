import { expect, within } from 'storybook/test'
import '../../styles/pages/admin.css'
import DoorQueueButton from './DoorQueueButton.jsx'

const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString()

const order = (id, kind, minutes) => ({
  id,
  kind,
  reference: `TORD-${id}`,
  buyerName: `Persona ${id}`,
  amount: 20000,
  currency: 'ARS',
  proofUploadedAt: kind === 'proof' ? minutesAgo(minutes) : null,
  createdAt: minutesAgo(minutes),
  attendees: [{ name: `Persona ${id}`, dniTail: '•••222', ticketType: 'PÚBLICO GENERAL 1 DÍA' }],
})

const queueOf = (orders) => async () => ({ orders, dniStatus: null })

export default {
  title: 'Admin/Puerta/DoorQueueButton',
  component: DoorQueueButton,
  args: {
    eventSlug: 'pitbull-classic-2026',
    eventTitle: 'Pitbull Classic',
    enabled: true,
    variant: 'top',
  },
  parameters: { layout: 'centered' },
}

/** Esperan compras, ninguna foto vieja: el botón de siempre con su número. */
export const Esperando = {
  args: { loadQueue: queueOf([order('a', 'proof', 3), order('b', 'cash', 200)]) },
}

/** Una foto lleva más de 10 min sin revisar: ámbar y hace cuánto. */
export const FotoSinRevisar = {
  args: {
    loadQueue: queueOf([
      order('a', 'proof', 75),
      order('b', 'cash', 200),
      order('c', 'no_proof', 30),
    ]),
  },
  play: async ({ canvasElement }) => {
    const button = await within(canvasElement).findByRole('button', { name: /hace 1 h 15 min/ })
    await expect(button.className).toContain('door-queue-trigger--stale')
  },
}

/** La barra del puesto (toolbar) con el mismo aviso. */
export const FotoSinRevisarToolbar = {
  args: { ...FotoSinRevisar.args, variant: 'toolbar' },
}
