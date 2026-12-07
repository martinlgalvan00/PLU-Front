import { expect, within } from 'storybook/test'
import TicketOrderTraceDialog from './TicketOrderTraceDialog.jsx'
import { AdminPreviewShell } from '../../pages/admin/adminPreviewShell.jsx'

/**
 * Traza de una orden de entradas con datos ficticios. El endpoint se intercepta
 * a nivel `fetch` para que el diálogo recorra su camino real.
 */

const ORDER_ID = '22222222-2222-4222-8222-222222222222'

const TRACE = {
  partial: false,
  integrity: { checked: 4, sealed: 3, pending: 1, mismatch: 0, missing: 0, issues: [] },
  order: {
    id: ORDER_ID,
    reference: 'TORD-8F2K1Q',
    status: 'aprobado',
    provider: 'manual',
    channel: 'bank_transfer',
    amount: 40000,
    currency: 'ARS',
    buyerName: 'Lucía Ferraro',
    event: { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' },
  },
  tickets: [
    { id: 't1', ticketCode: 'TCK-00012', attendeeName: 'Lucía Ferraro', label: 'Público general', status: 'pagada', entries: 1, firstEntryAt: '2026-12-12T12:04:00.000Z', rejectedScans: 2 },
    { id: 't2', ticketCode: 'TCK-00013', attendeeName: 'Coach Gómez', label: 'Entrenador', status: 'pagada', entries: 0, firstEntryAt: null, rejectedScans: 0 },
  ],
  findings: [
    { key: 'repeat_after_entry', count: 2, tone: 'warning' },
    { key: 'offline_entries', count: 1, tone: 'info' },
    { key: 'not_entered', count: 1, tone: 'info' },
  ],
  events: [
    { at: '2026-12-01T13:00:00.000Z', type: 'order.created', tone: 'info', source: 'audit', actor: null, detail: { channel: 'bank_transfer' } },
    { at: '2026-12-01T13:06:00.000Z', type: 'order.proof_uploaded', tone: 'info', source: 'order', actor: null, detail: {} },
    { at: '2026-12-01T15:20:00.000Z', type: 'order.approved', tone: 'success', source: 'audit', actor: 'finanzas@plu.test', detail: {} },
    { at: '2026-12-01T15:20:04.000Z', type: 'email.sent', tone: 'info', source: 'email', actor: null, detail: { template_key: 'ticket_confirmation' } },
    { at: '2026-12-05T18:00:00.000Z', type: 'ticket.day_changed', tone: 'info', source: 'audit', ticketCode: 'TCK-00013', actor: 'Lucía Ferraro', detail: {} },
    { at: '2026-12-12T12:03:40.000Z', type: 'scan.not_yet_valid', tone: 'warning', source: 'scan', ticketCode: 'TCK-00012', actor: 'Seguridad 1', detail: { gate: 'Puerta A', device_id: 'puesto-a1' } },
    { at: '2026-12-12T12:04:00.000Z', type: 'ticket.checked_in', tone: 'success', source: 'checkin', ticketCode: 'TCK-00012', actor: 'Seguridad 1', detail: { gate: 'Puerta A' } },
    { at: '2026-12-12T13:30:00.000Z', type: 'scan.already_used', tone: 'warning', source: 'scan', ticketCode: 'TCK-00012', actor: 'Seguridad 2', detail: { gate: 'Puerta B', device_id: 'puesto-b1', offline: true, syncLagMinutes: 9 } },
    { at: '2026-12-12T13:31:00.000Z', type: 'scan.denied_by_staff', tone: 'warning', source: 'scan', ticketCode: 'TCK-00012', actor: 'Seguridad 2', detail: { gate: 'Puerta B' } },
  ],
}

function mockTrace(trace) {
  const original = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = String(typeof input === 'string' ? input : (input?.url ?? ''))
    if (url.includes(`/api/tickets/orders/${ORDER_ID}/trace`)) {
      return new Response(JSON.stringify({ trace }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return original(input, init)
  }
  return () => {
    globalThis.fetch = original
  }
}

export default {
  title: 'Admin/Traza de orden de entradas',
  parameters: { layout: 'fullscreen' },
}

export const Completa = {
  beforeEach: () => mockTrace(TRACE),
  render: () => (
    <AdminPreviewShell section="payments">
      <TicketOrderTraceDialog orderId={ORDER_ID} onClose={() => {}} />
    </AdminPreviewShell>
  ),
  play: async () => {
    const page = within(document.body)
    await expect(await page.findByText('Traza de la orden')).toBeTruthy()
    await expect(await page.findByText('Seguridad no lo dejó pasar')).toBeTruthy()
    await expect(page.getByText(/sin señal, sincronizado 9 min después/)).toBeTruthy()
  },
}

export const IngresoEditado = {
  beforeEach: () =>
    mockTrace({ ...TRACE, integrity: { checked: 4, sealed: 3, pending: 0, mismatch: 1, missing: 0, issues: [] } }),
  render: () => (
    <AdminPreviewShell section="payments">
      <TicketOrderTraceDialog orderId={ORDER_ID} onClose={() => {}} />
    </AdminPreviewShell>
  ),
  play: async () => {
    const page = within(document.body)
    await expect(await page.findByRole('alert')).toBeTruthy()
    await expect(page.getByText(/no coinciden con el libro/)).toBeTruthy()
  },
}

export const SinMovimientos = {
  beforeEach: () => mockTrace({ ...TRACE, tickets: [], findings: [], events: [] }),
  render: () => (
    <AdminPreviewShell section="payments">
      <TicketOrderTraceDialog orderId={ORDER_ID} onClose={() => {}} />
    </AdminPreviewShell>
  ),
  play: async () => {
    const page = within(document.body)
    await expect(await page.findByText('Todavía no hay movimientos registrados.')).toBeTruthy()
  },
}
