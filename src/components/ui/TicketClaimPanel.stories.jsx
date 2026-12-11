import { expect, userEvent, within } from 'storybook/test'
import '../../styles/pages/account.css'
import TicketClaimPanel from './TicketClaimPanel.jsx'

const queued = async () => ({ status: 'queued' })

export default {
  title: 'Cuenta/TicketClaimPanel',
  component: TicketClaimPanel,
  args: { request: queued, confirm: async () => ({ claimed: 0 }) },
  decorators: [
    (Story) => (
      <section className="account-section account-section--neutral" style={{ maxWidth: 720 }}>
        <Story />
      </section>
    ),
  ],
}

/** Cerrado: una línea de acción debajo de la lista de entradas. */
export const Cerrado = {}

/** Abierto, con el mail tipeado y el pedido enviado. */
export const PedidoEnviado = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: /Compraste con otro mail/ }))
    await userEvent.type(canvas.getByLabelText('Mail de la compra'), 'otro@mail.com')
    await userEvent.click(canvas.getByRole('button', { name: 'Mandarme el enlace' }))
    await expect(await canvas.findByRole('status')).toHaveTextContent('otro@mail.com')
  },
}
