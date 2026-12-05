import { expect, userEvent, within } from 'storybook/test'
import CancelledPurchasesNotice from './CancelledPurchasesNotice.jsx'

const SOON = new Date(Date.now() + 20 * 86_400_000).toISOString()

/**
 * El aviso se marca como visto al mostrarse: cada story arranca sin
 * historial para que se vea siempre.
 */
function FreshStorage(Story) {
  window.localStorage.removeItem('plu-cancelled-purchases-seen')
  return (
    <section className="account-section account-section--neutral" style={{ maxWidth: 760 }}>
      <Story />
    </section>
  )
}

export default {
  title: 'UI/CancelledPurchasesNotice',
  component: CancelledPurchasesNotice,
  decorators: [FreshStorage],
}

export const EntradasCanceladas = {
  args: {
    concept: 'ticket',
    items: [
      { key: 'ticket:A', kind: 'cancelled', concept: 'ticket', eventTitle: 'Pitbull Classic 2026', eventStartsAt: SOON },
      { key: 'ticket:B', kind: 'refunded', concept: 'ticket', eventTitle: 'Copa Bonaerense', eventStartsAt: SOON },
    ],
  },
}

/** Cerrarlo lo saca de la vista (y ya quedó marcado como avisado). */
export const SeCierra = {
  args: EntradasCanceladas.args,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('status')).toHaveTextContent(/Se canceló tu compra/)
    await userEvent.click(canvas.getByRole('button', { name: 'Cerrar aviso' }))
    await expect(canvas.queryByRole('status')).toBeNull()
  },
}

export const InscripcionCancelada = {
  args: {
    concept: 'registration',
    items: [
      { key: 'registration:r1', kind: 'cancelled', concept: 'registration', eventTitle: 'Pitbull Classic 2026', eventStartsAt: SOON },
    ],
  },
}
