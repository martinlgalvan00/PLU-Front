import { expect, within } from 'storybook/test'
import TicketDoorCode from './TicketDoorCode.jsx'
import { ticketDoorCode } from '../../lib/ticketDoorCode.js'

const base = {
  status: 'pendiente',
  reference: 'TORD-2d32bc7e3c09e1ee',
  amount: 25000,
  currency: 'ARS',
}

export default {
  title: 'UI/TicketDoorCode',
  component: TicketDoorCode,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 420 }}>
        <Story />
      </div>
    ),
  ],
}

export const EfectivoEnElLugar = {
  args: { door: ticketDoorCode({ ...base, manualPaymentChannel: 'cash_pitbull' }) },
  play: async ({ canvasElement }) => {
    const card = within(canvasElement).getByRole('region', {
      name: 'Mostrale este código a seguridad',
    })
    await expect(within(card).getByText('09E1EE')).toBeTruthy()
  },
}

export const TransferenciaConFoto = {
  args: {
    door: ticketDoorCode({
      ...base,
      manualPaymentChannel: 'bank_transfer',
      paymentProofUploadedAt: '2026-12-12T13:00:00Z',
    }),
  },
}

/** Referencia toda de números: el código lleva el prefijo y baja de tamaño. */
export const CodigoLargo = {
  args: {
    door: ticketDoorCode({
      ...base,
      reference: 'TORD-0123456789012345',
      manualPaymentChannel: 'cash_pitbull',
    }),
  },
}
