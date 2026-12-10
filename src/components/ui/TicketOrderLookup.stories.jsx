import { expect, userEvent, within } from 'storybook/test'
import TicketOrderLookup from './TicketOrderLookup.jsx'

export default {
  title: 'Entradas/TicketOrderLookup',
  component: TicketOrderLookup,
  args: {
    onLookup: async () => ({ order: { status: 'aprobado' } }),
    onResend: async () => ({ status: 'sent' }),
    onRecoverByEmail: async () => ({ status: 'queued' }),
  },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 560 }}>
        <Story />
      </div>
    ),
  ],
}

/** Con código de compra y mail. */
export const ConCodigo = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByText('¿Ya compraste? Buscá tu entrada'))
    await expect(canvas.getByLabelText('Código de la compra')).toBeInTheDocument()
  },
}

/** "Perdí el mail": sólo el mail, las entradas salen a esa casilla. */
export const SoloConElMail = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByText('¿Ya compraste? Buscá tu entrada'))
    await userEvent.click(canvas.getByRole('button', { name: /No tenés el código/ }))
    await userEvent.type(canvas.getByLabelText('Mail con el que compraste'), 'ayelen@mail.com')
    await userEvent.click(canvas.getByRole('button', { name: /Mandarme mis entradas/ }))
    await expect(await canvas.findByRole('status')).toHaveTextContent(/Si ese mail tiene entradas acreditadas/)
  },
}
