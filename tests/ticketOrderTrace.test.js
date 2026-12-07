import { describe, expect, it } from 'vitest'
import { buildTicketOrderTrace } from '../server/modules/ticketing/ticketOrderTrace.js'

const ORDER = {
  id: 'order-1',
  reference: 'TORD-1',
  status: 'aprobado',
  provider: 'manual',
  manual_payment_channel: 'bank_transfer',
  amount: 20000,
  currency: 'ARS',
  buyer_name: 'Camila',
  created_at: '2026-12-01T10:00:00.000Z',
  payment_proof_uploaded_at: '2026-12-01T10:05:00.000Z',
  approved_at: '2026-12-01T12:00:00.000Z',
  event: { slug: 'pitbull', title: 'Pitbull Classic' },
}
const TICKETS = [
  { id: 't1', ticket_code: 'TCK-1', attendee_name: 'Camila', status: 'pagada', attendee_dni: '30111222' },
  { id: 't2', ticket_code: 'TCK-2', attendee_name: 'Lucía', status: 'pagada' },
]

function types(trace) {
  return trace.events.map((event) => event.type)
}

describe('buildTicketOrderTrace', () => {
  it('ordena compra, comprobante, aprobación, mail e ingreso en el tiempo', () => {
    const trace = buildTicketOrderTrace({
      order: ORDER,
      tickets: TICKETS,
      emails: [{ template_key: 'ticket_confirmation', status: 'sent', sent_at: '2026-12-01T12:01:00.000Z' }],
      checkIns: [{ ticket_id: 't1', gate: 'Puerta A', scanned_at: '2026-12-12T09:00:00.000Z', scanned_by_label: 'Ana · ana@plu' }],
    })
    expect(types(trace)).toEqual([
      'order.created',
      'order.proof_uploaded',
      'order.approved',
      'email.sent',
      'ticket.checked_in',
    ])
    const entry = trace.events.at(-1)
    expect(entry).toMatchObject({ ticketCode: 'TCK-1', actor: 'Ana · ana@plu', detail: { gate: 'Puerta A' } })
  })

  it('prefiere la fila de auditoría (con actor) sobre la columna de la orden', () => {
    const trace = buildTicketOrderTrace({
      order: ORDER,
      tickets: TICKETS,
      audits: [
        {
          action: 'ticket_order.approved',
          entity_type: 'ticket_order',
          entity_id: 'order-1',
          actor_type: 'staff',
          actor_id: 'user-9:finanzas@plu.ar',
          created_at: '2026-12-01T12:00:01.000Z',
        },
      ],
    })
    const approvals = trace.events.filter((event) => event.type === 'order.approved')
    expect(approvals).toHaveLength(1)
    expect(approvals[0]).toMatchObject({ source: 'audit', actor: 'finanzas@plu.ar', tone: 'success' })
  })

  it('cada escaneo dice quién, en qué equipo y si fue sin señal; el "ready" no ensucia', () => {
    const trace = buildTicketOrderTrace({
      order: ORDER,
      tickets: TICKETS,
      checkIns: [{ ticket_id: 't1', gate: 'A', scanned_at: '2026-12-12T09:00:00.000Z' }],
      scans: [
        { ticket_id: 't1', outcome: 'ready', scanned_at: '2026-12-12T08:59:58.000Z' },
        { ticket_id: 't1', outcome: 'checked_in', scanned_at: '2026-12-12T09:00:00.000Z' },
        {
          ticket_id: 't1',
          outcome: 'already_used',
          gate: 'B',
          actor_label: 'Seguridad 2',
          device_id: 'dev-7',
          offline: true,
          scanned_at: '2026-12-12T10:00:00.000Z',
          recorded_at: '2026-12-12T10:12:00.000Z',
        },
      ],
    })
    const scans = trace.events.filter((event) => event.source === 'scan')
    expect(scans).toHaveLength(1)
    expect(scans[0]).toMatchObject({
      type: 'scan.already_used',
      actor: 'Seguridad 2',
      detail: { gate: 'B', device_id: 'dev-7', offline: true, syncLagMinutes: 12 },
    })
    expect(trace.findings).toContainEqual({ key: 'repeat_after_entry', count: 1, tone: 'warning' })
    expect(trace.tickets[0]).toMatchObject({ ticketCode: 'TCK-1', entries: 1, rejectedScans: 1 })
  })

  it('hallazgos: entradas pagas sin ingresar y mails fallidos', () => {
    const trace = buildTicketOrderTrace({
      order: ORDER,
      tickets: TICKETS,
      emails: [{ template_key: 'ticket_confirmation', status: 'failed', created_at: '2026-12-01T12:01:00.000Z' }],
      checkIns: [{ ticket_id: 't1', scanned_at: '2026-12-12T09:00:00.000Z' }],
    })
    expect(trace.findings).toEqual(
      expect.arrayContaining([
        { key: 'email_failed', count: 1, tone: 'danger' },
        { key: 'not_entered', count: 1, tone: 'info' },
      ]),
    )
  })

  it('nunca devuelve DNI, QR ni código de puerta', () => {
    const trace = buildTicketOrderTrace({
      order: { ...ORDER, buyer_email: 'secreto@example.com' },
      tickets: [{ ...TICKETS[0], qr_token: 'qr-secreto', gate_code: 'R8T-2WX' }],
    })
    const text = JSON.stringify(trace)
    expect(text).not.toContain('30111222')
    expect(text).not.toContain('qr-secreto')
    expect(text).not.toContain('R8T-2WX')
    expect(text).not.toContain('secreto@example.com')
  })

  it('sin orden no hay traza', () => {
    expect(buildTicketOrderTrace({ order: null })).toBeNull()
  })
})
