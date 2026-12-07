import { expect, within } from 'storybook/test'
import AdminEventGuestList from './AdminEventGuestList.jsx'
import { AdminPreviewShell } from '../../pages/admin/adminPreviewShell.jsx'

/**
 * Lista de invitados con sus PDF. La API se simula con personas, DNI y tokens
 * ficticios: los QR se leen pero no abren ninguna puerta.
 */

export default {
  title: 'Admin/Evento/Lista de invitados',
  component: AdminEventGuestList,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <AdminPreviewShell section="events">
        <div style={{ maxWidth: 1040, margin: '0 auto', padding: '24px 16px' }}>
          <Story />
        </div>
      </AdminPreviewShell>
    ),
  ],
}

const EVENT = {
  slug: 'evento-de-ejemplo',
  title: 'Evento de ejemplo',
  date: '12 y 13 de diciembre',
  venue: 'Sede de ejemplo',
  ticketTypes: [{ id: 'type-general', name: 'Público general', active: true }],
}

const id = (n) => `00000000-0000-4000-8000-00000000000${n}`

const GUESTS = [
  { orderId: id(1), fullName: 'Persona Uno de Ejemplo', dni: '30111001', label: 'Invitado', status: 'aprobado' },
  { orderId: id(2), fullName: 'Persona Dos de Ejemplo', dni: '30111002', label: 'Invitado', status: 'aprobado' },
  { orderId: id(3), fullName: 'Persona Tres de Ejemplo', dni: '30111003', label: 'Prensa', status: 'aprobado' },
  {
    orderId: id(4),
    fullName: 'Persona Cuatro de Ejemplo',
    dni: '30111004',
    label: 'Prensa',
    status: 'aprobado',
    checkedInAt: '2026-12-12T13:05:00.000Z',
    checkedInGate: 'Puerta 1',
  },
]

function mockApi() {
  const original = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = String(typeof input === 'string' ? input : (input?.url ?? ''))
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
    if (url.endsWith('/api/tickets/guests/evento-de-ejemplo/passes')) {
      const { orderIds = [] } = JSON.parse(init?.body ?? '{}')
      return json({
        passes: GUESTS.filter((guest) => orderIds.includes(guest.orderId) && !guest.checkedInAt).map(
          (guest, index) => ({
            orderId: guest.orderId,
            ticketId: `t-${guest.orderId}`,
            attendeeName: guest.fullName,
            ticketCode: `TCK-DEMO000${guest.orderId.slice(-1)}`,
            gateCode: `K4M-7Q${index}`,
            qrToken: guest.orderId,
            credentialLabel: '',
            ticketTypeName: 'Público general',
            label: guest.label,
          }),
        ),
      })
    }
    if (url.endsWith('/api/tickets/guests/evento-de-ejemplo')) return json({ guests: GUESTS })
    return original(input, init)
  }
  return () => {
    globalThis.fetch = original
  }
}

export const ConPdf = {
  args: { event: EVENT, canEdit: true },
  beforeEach: () => mockApi(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: 'PDF de todos (3)' })).toBeEnabled()
    await expect(canvas.getByRole('button', { name: 'PDF de la entrada de Persona Uno de Ejemplo' })).toBeEnabled()
    await expect(canvas.queryByRole('button', { name: 'PDF de la entrada de Persona Cuatro de Ejemplo' })).toBeNull()
  },
}
