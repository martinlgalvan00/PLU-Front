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

/**
 * Esperan compras, ninguna foto vieja: el botón de siempre con su número. La
 * cámara junto al número dice que entre ellas hay fotos para aprobar.
 */
export const Esperando = {
  args: { loadQueue: queueOf([order('a', 'proof', 3), order('b', 'cash', 200)]) },
  play: async ({ canvasElement }) => {
    const button = await within(canvasElement).findByRole('button', {
      name: 'Aprobar QRs: 2 esperando · 1 con foto para aprobar',
    })
    await expect(button.querySelector('.door-queue-trigger__count svg')).not.toBeNull()
  },
}

/** Sólo efectivo: el número sin cámara (no hay foto que aprobar). */
export const SoloEfectivo = {
  args: { loadQueue: queueOf([order('b', 'cash', 200)]) },
  play: async ({ canvasElement }) => {
    const button = await within(canvasElement).findByRole('button', { name: 'Aprobar QRs: 1 esperando' })
    await expect(button.querySelector('.door-queue-trigger__count svg')).toBeNull()
  },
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

/**
 * Llega una foto que el puesto no había visto: borde de acento y «Nueva»
 * durante un minuto. La segunda lectura se dispara volviendo a la pestaña.
 */
export const FotoNueva = {
  args: {
    loadQueue: (() => {
      let calls = 0
      return async () => {
        calls += 1
        const base = [order('a', 'proof', 3), order('b', 'cash', 200)]
        return { orders: calls > 1 ? [...base, order('c', 'proof', 0)] : base, dniStatus: null }
      }
    })(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: 'Aprobar QRs: 2 esperando · 1 con foto para aprobar' })
    document.dispatchEvent(new Event('visibilitychange'))
    const button = await canvas.findByRole('button', { name: /llegó una foto de transferencia/ })
    await expect(button.className).toContain('door-queue-trigger--fresh')
  },
}
