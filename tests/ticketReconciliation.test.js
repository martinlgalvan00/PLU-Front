import { describe, expect, it } from 'vitest'
import {
  findTicketInconsistencies,
  summarizeTicketInconsistencies,
} from '../server/modules/ticketing/ticketReconciliation.js'

const EVENT = 'event-1'
const order = (id, status, extra = {}) => ({ id, status, event_id: EVENT, provider: 'mercado_pago', ...extra })
const ticket = (id, orderId, status, extra = {}) => ({ id, order_id: orderId, status, event_id: EVENT, ...extra })
const codes = (findings) => findings.map((finding) => finding.code)

describe('findTicketInconsistencies', () => {
  it('no reporta nada en una orden aprobada con sus entradas pagadas', () => {
    const findings = findTicketInconsistencies({
      orders: [order('o1', 'aprobado')],
      tickets: [ticket('t1', 'o1', 'pagada'), ticket('t2', 'o1', 'pagada')],
      payments: [{ order_id: 'o1', status: 'aprobado' }],
      checkIns: [{ ticket_id: 't1' }],
    })
    expect(findings).toEqual([])
  })

  it('marca crítico un QR habilitado en una orden cancelada o reembolsada', () => {
    const findings = findTicketInconsistencies({
      orders: [order('o1', 'cancelado'), order('o2', 'reembolsado')],
      tickets: [ticket('t1', 'o1', 'pagada'), ticket('t2', 'o2', 'pagada')],
    })
    expect(codes(findings)).toEqual(['PAID_TICKETS_ON_REVOKED_ORDER', 'PAID_TICKETS_ON_REVOKED_ORDER'])
    expect(findings.every((finding) => finding.severity === 'critical' && finding.repair === 'review')).toBe(true)
  })

  it('detecta el reembolso que deja la orden "pendiente" con entradas pagadas', () => {
    // Pago A reembolsado + cupón B pendiente: la precedencia deja la orden en
    // "pendiente" y no revoca las entradas.
    const findings = findTicketInconsistencies({
      orders: [order('o1', 'pendiente')],
      tickets: [ticket('t1', 'o1', 'pagada')],
      payments: [
        { order_id: 'o1', status: 'reembolsado' },
        { order_id: 'o1', status: 'pendiente' },
      ],
    })
    expect(codes(findings)).toEqual(['REFUNDED_ORDER_TICKETS_ACTIVE'])
    expect(findings[0].ticketIds).toEqual(['t1'])
  })

  it('una orden pendiente con entradas pagadas y sin reembolso es otro hallazgo', () => {
    const findings = findTicketInconsistencies({
      orders: [order('o1', 'pendiente')],
      tickets: [ticket('t1', 'o1', 'pagada')],
      payments: [{ order_id: 'o1', status: 'pendiente' }],
    })
    expect(codes(findings)).toEqual(['PAID_TICKETS_ON_UNAPPROVED_ORDER'])
  })

  it('una orden aprobada sin entradas es crítica: pagó y no tiene QR', () => {
    const findings = findTicketInconsistencies({ orders: [order('o1', 'aprobado')], tickets: [] })
    expect(codes(findings)).toEqual(['APPROVED_ORDER_WITHOUT_TICKETS'])
    expect(findings[0].severity).toBe('critical')
  })

  it('el cupo retenido por una orden rechazada es corrección mecánica', () => {
    const findings = findTicketInconsistencies({
      orders: [order('o1', 'rechazado')],
      tickets: [ticket('t1', 'o1', 'pendiente_pago')],
    })
    expect(findings).toMatchObject([
      { code: 'CLOSED_ORDER_HOLDS_CAPACITY', severity: 'warning', repair: 'mechanical', ticketIds: ['t1'] },
    ])
  })

  it('una entrada impaga en una orden aprobada avisa, salvo que la orden espere devolución', () => {
    const tickets = [ticket('t1', 'o1', 'pendiente_pago')]
    expect(
      codes(findTicketInconsistencies({ orders: [order('o1', 'aprobado')], tickets })),
    ).toEqual(['APPROVED_ORDER_UNPAID_TICKETS'])
    expect(
      findTicketInconsistencies({ orders: [order('o1', 'aprobado', { needs_refund: true })], tickets }),
    ).toEqual([])
  })

  it('detecta entradas huérfanas y de otro evento', () => {
    const findings = findTicketInconsistencies({
      orders: [order('o1', 'aprobado')],
      tickets: [
        ticket('t1', 'o1', 'pagada', { event_id: 'otro-evento' }),
        ticket('t2', 'no-existe', 'pagada'),
      ],
    })
    expect(codes(findings).sort()).toEqual(['ORPHAN_TICKET', 'TICKET_EVENT_MISMATCH'])
  })

  it('un ingreso de una entrada dada de baja queda como dato del cierre, no se borra', () => {
    const findings = findTicketInconsistencies({
      orders: [order('o1', 'cancelado')],
      tickets: [ticket('t1', 'o1', 'cancelada')],
      checkIns: [{ ticket_id: 't1' }],
    })
    expect(findings).toMatchObject([{ code: 'CHECKIN_ON_REVOKED_TICKET', severity: 'info' }])
  })

  it('ordena por severidad y resume por código', () => {
    const findings = findTicketInconsistencies({
      orders: [order('o1', 'rechazado'), order('o2', 'aprobado')],
      tickets: [ticket('t1', 'o1', 'pendiente_pago')],
    })
    expect(findings.map((finding) => finding.severity)).toEqual(['critical', 'warning'])
    expect(summarizeTicketInconsistencies(findings)).toEqual({
      total: 2,
      bySeverity: { critical: 1, warning: 1, info: 0 },
      byCode: { APPROVED_ORDER_WITHOUT_TICKETS: 1, CLOSED_ORDER_HOLDS_CAPACITY: 1 },
    })
  })
})
