import { describe, expect, it, vi } from 'vitest'
import {
  runTicketOrderReminderJob,
  ticketOrderReminderIdempotencyKey,
  ticketOrderReminderMilestone,
} from '../server/jobs/ticketOrderReminderJob.js'
import { renderEmail } from '../server/modules/notifications/emailTemplates.js'

const NOW = new Date('2026-12-12T12:00:00.000Z')
const HOUR = 60 * 60 * 1000
const at = (hours) => new Date(NOW.getTime() + hours * HOUR).toISOString()

const EVENT = {
  id: 'evt-1',
  title: 'Torneo de prueba',
  venue: 'Club de prueba',
  starts_at: at(20),
  ends_at: at(44),
}

function transfer(overrides = {}) {
  return {
    id: 'order-1',
    reference: 'TORD-recordar1',
    status: 'pendiente',
    provider: 'manual',
    manual_payment_channel: 'bank_transfer',
    buyer_name: 'Comprador de prueba',
    buyer_email: 'comprador@example.com',
    amount: 17000,
    payment_proof_uploaded_at: null,
    reservation_expires_at: at(5),
    updated_at: at(-19),
    event_id: 'evt-1',
    ...overrides,
  }
}

describe('ticketOrderReminderMilestone', () => {
  it('transferencia sin foto que vence en menos de 8 h: pide el comprobante', () => {
    expect(ticketOrderReminderMilestone(transfer(), EVENT, NOW)).toBe('proof')
  })

  it.each([
    ['le quedan más de 8 h', { reservation_expires_at: at(12) }],
    ['ya mandó la foto', { payment_proof_uploaded_at: at(-1) }],
    ['no tiene mail', { buyer_email: null }],
    ['es Mercado Pago', { provider: 'mercado_pago', manual_payment_channel: null }],
    ['ya está aprobada', { status: 'aprobado' }],
  ])('no avisa si %s', (_case, overrides) => {
    expect(ticketOrderReminderMilestone(transfer(overrides), EVENT, NOW)).toBeNull()
  })

  it('la víspera del torneo pide la foto aunque la reserva venza más tarde', () => {
    const order = transfer({ reservation_expires_at: at(12) })
    expect(ticketOrderReminderMilestone(order, { ...EVENT, starts_at: at(10) }, NOW)).toBe('proof')
    // Torneo en curso: también.
    expect(ticketOrderReminderMilestone(order, { ...EVENT, starts_at: at(-3) }, NOW)).toBe('proof')
  })

  it('efectivo en la sede: avisa desde 16 h antes del arranque', () => {
    const cash = transfer({ manual_payment_channel: 'cash_pitbull', reservation_expires_at: at(68) })
    expect(ticketOrderReminderMilestone(cash, { ...EVENT, starts_at: at(15) }, NOW)).toBe('cash')
    expect(ticketOrderReminderMilestone(cash, { ...EVENT, starts_at: at(20) }, NOW)).toBeNull()
  })

  it('el evento ya terminó: ningún aviso', () => {
    expect(ticketOrderReminderMilestone(transfer(), { ...EVENT, ends_at: at(-1) }, NOW)).toBeNull()
  })

  it('vencida por el sistema en las últimas 48 h: avisa que no pague de nuevo', () => {
    const expired = transfer({ status: 'cancelado', reservation_expires_at: at(-3), updated_at: at(-2) })
    expect(ticketOrderReminderMilestone(expired, EVENT, NOW)).toBe('expired')
  })

  it('cancelada por el staff antes de vencer: no es el aviso de vencimiento', () => {
    const cancelled = transfer({ status: 'cancelado', reservation_expires_at: at(3), updated_at: at(-1) })
    expect(ticketOrderReminderMilestone(cancelled, EVENT, NOW)).toBeNull()
  })

  it('vencida hace más de 48 h: ya no se avisa', () => {
    const old = transfer({ status: 'cancelado', reservation_expires_at: at(-60), updated_at: at(-50) })
    expect(ticketOrderReminderMilestone(old, EVENT, NOW)).toBeNull()
  })
})

describe('runTicketOrderReminderJob', () => {
  const env = {}

  it('manda cada aviso con su link firmado y una clave por orden y hito', async () => {
    const send = vi.fn().mockResolvedValue({ created: true })
    const cash = transfer({
      id: 'order-2',
      reference: 'TORD-efectivo1',
      manual_payment_channel: 'cash_pitbull',
      reservation_expires_at: at(68),
    })
    const loadOrders = vi.fn().mockResolvedValue([
      { order: transfer(), event: EVENT },
      { order: cash, event: { ...EVENT, starts_at: at(10) } },
      { order: transfer({ id: 'order-3', reservation_expires_at: at(20) }), event: EVENT },
    ])
    const result = await runTicketOrderReminderJob({
      client: {},
      env,
      now: NOW,
      appUrl: 'https://plu.test',
      loadOrders,
      send,
    })

    expect(result).toMatchObject({ processed: 2, sent: 2, failed: 0 })
    const [proofType, proofInput] = send.mock.calls[0]
    expect(proofType).toBe('ticket_proof_reminder')
    expect(proofInput.idempotencyKey).toBe(ticketOrderReminderIdempotencyKey('order-1', 'proof'))
    expect(proofInput.params.orderUrl).toMatch(/^https:\/\/plu\.test\/entradas\?ref=TORD-recordar1&k=/)
    expect(send.mock.calls[1][0]).toBe('ticket_cash_reminder')
  })

  it('un envío que falla no corta los demás', async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error('Brevo caído')).mockResolvedValue({ created: true })
    const loadOrders = vi.fn().mockResolvedValue([
      { order: transfer(), event: EVENT },
      { order: transfer({ id: 'order-4', reference: 'TORD-recordar4' }), event: EVENT },
    ])
    const result = await runTicketOrderReminderJob({ client: {}, env, now: NOW, appUrl: 'https://plu.test', loadOrders, send })
    expect(result).toMatchObject({ processed: 2, sent: 1, failed: 1 })
  })

  it('un aviso que ya salió (misma clave) no cuenta como enviado', async () => {
    const send = vi.fn().mockResolvedValue({ created: false, status: 'delivered' })
    const loadOrders = vi.fn().mockResolvedValue([{ order: transfer(), event: EVENT }])
    const result = await runTicketOrderReminderJob({ client: {}, env, now: NOW, appUrl: 'https://plu.test', loadOrders, send })
    expect(result).toMatchObject({ processed: 1, sent: 0 })
  })
})

describe('plantillas de los avisos', () => {
  it('la reserva vencida dice que quien ya transfirió no paga de nuevo', () => {
    const html = renderEmail('ticket_reservation_expired', {
      name: 'Comprador',
      eventTitle: 'Torneo de prueba',
      reference: 'TORD-recordar1',
      ticketsUrl: 'https://plu.test/entradas',
    }).htmlContent
    expect(html).toContain('no pagues de nuevo')
    expect(html).toContain('TORD-recordar1')
  })

  it('el recordatorio de foto lleva el botón al link firmado y el total en pesos', () => {
    const html = renderEmail('ticket_proof_reminder', {
      eventTitle: 'Torneo de prueba',
      reference: 'TORD-recordar1',
      amount: 17000,
      expiresAt: at(5),
      orderUrl: 'https://plu.test/entradas?ref=TORD-recordar1&k=firma',
    }).htmlContent
    expect(html).toContain('Subir el comprobante')
    expect(html).toContain('ref=TORD-recordar1&amp;k=firma')
    expect(html).toMatch(/17\.000/)
  })
})
