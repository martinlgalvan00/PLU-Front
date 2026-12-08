import { expect, userEvent, within } from 'storybook/test'
import AdminEventTicketIssue from './AdminEventTicketIssue.jsx'
import { AdminPreviewShell } from '../../pages/admin/adminPreviewShell.jsx'

/**
 * Emitir una entrada desde el panel con DNI y nombre, y bajar su PDF.
 *
 * La API se simula: la persona, el DNI y el token son ficticios. El token
 * sintético hace que el QR del PDF sea legible pero no abra ninguna puerta.
 */

export default {
  title: 'Admin/Evento/Emitir entrada',
  component: AdminEventTicketIssue,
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
  ticketTypes: [
    { id: 'type-general', name: 'Público general', active: true },
    { id: 'type-coach', name: 'Entrenadores', active: true },
  ],
}

function mockIssue() {
  const original = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = String(typeof input === 'string' ? input : (input?.url ?? ''))
    if (url.includes('/api/tickets/guests/')) {
      const body = JSON.parse(init?.body ?? '{}')
      const guest = body.guests?.[0] ?? {}
      return new Response(
        JSON.stringify({
          issued: [
            {
              order: { id: 'ord-demo-1', reference: 'PLU-DEMO-1', buyer_email: null },
              tickets: [
                {
                  attendee_name: guest.fullName,
                  attendee_dni: guest.dni,
                  ticket_code: 'TCK-DEMO0001',
                  gate_code: 'K4M-7QP',
                  qr_token: '00000000-0000-4000-8000-000000000001',
                  credential_label: '',
                  is_primary_credential: true,
                },
              ],
            },
          ],
          skipped: [],
          emailed: 0,
          emailFailed: 0,
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      )
    }
    return original(input, init)
  }
  return () => {
    globalThis.fetch = original
  }
}

export const EmitidaConPdf = {
  args: { event: EVENT, canEdit: true },
  beforeEach: () => mockIssue(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Con dos tipos no se preselecciona ninguno (8cf4b6f8): se elige a propósito.
    await userEvent.selectOptions(canvas.getByLabelText('Tipo de entrada'), 'type-general')
    await userEvent.type(canvas.getByLabelText('Nombre y apellido'), 'Persona de Ejemplo')
    await userEvent.type(canvas.getByLabelText('DNI'), '30111222')
    await userEvent.click(canvas.getByRole('button', { name: 'Emitir entrada' }))
    await expect(await canvas.findByText('K4M-7QP')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Descargar PDF' })).toBeEnabled()
  },
}
