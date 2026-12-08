import { expect, userEvent, within } from 'storybook/test'
import OfflinePassLauncher from './OfflinePassLauncher.jsx'
import { clearOfflinePassCopy, saveOfflinePassCopy } from '../../lib/offlinePassCopy.js'

/**
 * Sin señal la app no puede pedir la sesión: este botón abre la copia del QR
 * guardada en el teléfono (src/lib/offlinePassCopy.js). Personas ficticias.
 */

const ATHLETE = {
  name: 'Martina Rivas',
  qrText: 'https://plu-arg.com/?credencial=00000000-0000-4000-8000-000000000001',
  gateCode: 'KPR-7XM',
  memberCode: 'PLU-2026-001',
  eventTitle: 'Pitbull Classic 2026',
}

const TICKETS = [
  {
    id: 'demo-t1',
    qrText: 'https://plu-arg.com/?credencial=00000000-0000-4000-8000-000000000005&evento=pitbull-classic-2026&tipo=ticket',
    gateCode: 'K7M-2QD',
    ticketCode: 'TCK-00021',
    attendeeName: 'Camila Rearte',
    eventTitle: 'Pitbull Classic 2026',
    ticketTypeName: 'Público General 1 Día',
  },
]

function seed({ athlete = ATHLETE, tickets = TICKETS } = {}) {
  clearOfflinePassCopy()
  saveOfflinePassCopy({ owner: 'demo-offline', athlete, tickets })
}

export default {
  title: 'UI/OfflinePassLauncher',
  component: OfflinePassLauncher,
  args: { session: null, sessionPending: false },
  parameters: { layout: 'fullscreen' },
}

export const Boton = {
  loaders: [async () => seed()],
}

export const CopiaAbierta = {
  loaders: [async () => seed()],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await userEvent.click(await canvas.findByRole('button', { name: /QR guardado/ }))
    await expect(await canvas.findByRole('dialog')).toBeInTheDocument()
    await expect(await canvas.findByText('KPR-7XM')).toBeInTheDocument()
  },
}

/** Sin credencial de atleta: la copia muestra solo la entrada, con su código. */
export const SoloEntrada = {
  loaders: [async () => seed({ athlete: null })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await userEvent.click(await canvas.findByRole('button', { name: /QR guardado/ }))
    await expect(await canvas.findByRole('dialog')).toBeInTheDocument()
    await expect(await canvas.findByText('K7M-2QD')).toBeInTheDocument()
    await expect(canvas.queryByText('KPR-7XM')).not.toBeInTheDocument()
  },
}
