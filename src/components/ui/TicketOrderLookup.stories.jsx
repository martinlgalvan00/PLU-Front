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

/**
 * Link del mail (`?ref=&k=`) de una transferencia sin foto: la misma búsqueda
 * pide el comprobante. La URL del iframe suma `ref` y `k` mientras dura.
 */
export const FaltaElComprobante = {
  args: {
    onLookup: async () => ({
      order: { status: 'pendiente', manualPaymentChannel: 'bank_transfer', paymentProofUploadedAt: null },
    }),
    onUploadProof: async () => ({ order: { status: 'pendiente' } }),
  },
  beforeEach: () => {
    const before = window.location.href
    const url = new URL(before)
    url.searchParams.set('ref', 'TORD-DEMO00000001')
    url.searchParams.set('k', 'firma-de-ejemplo')
    window.history.replaceState(window.history.state, '', url)
    return () => window.history.replaceState(window.history.state, '', before)
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Falta el comprobante de tu transferencia')).toBeInTheDocument()
    await expect(canvas.getByRole('button', { name: /Mandar comprobante/ })).toBeDisabled()
  },
}
