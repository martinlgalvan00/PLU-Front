import { describe, expect, it } from 'vitest'
import { getEmailDefinition } from '../server/modules/notifications/emailCatalog.js'
import { redactSensitiveEmailParams } from '../server/modules/notifications/emailDispatcher.js'
import { renderEmail } from '../server/modules/notifications/emailTemplates.js'
import {
  buildTicketConfirmationDelivery,
  buildTicketScanUrl,
  ticketConfirmationIdempotencyKey,
} from '../server/modules/notifications/ticketConfirmationMail.js'

const ORDER = {
  id: '22222222-2222-4222-8222-222222222222',
  buyer_name: 'Camila Rearte',
  buyer_email: 'camila@example.com',
  reference: 'TORD-abc123',
  updated_at: '2026-03-10T12:00:00.000Z',
}

const QR_A = '11111111-1111-4111-8111-111111111111'
const QR_B = '22222222-2222-4222-8222-222222222222'

const TICKETS = [
  {
    id: 't1',
    is_primary_credential: true,
    ticket_code: 'TCK-1',
    qr_token: QR_A,
    gate_code: 'K4M-7QP',
    attendee_name: 'Camila',
    credential_label: 'Espectador',
    status: 'pagada',
  },
  {
    id: 't2',
    is_primary_credential: false,
    ticket_code: 'TCK-2',
    qr_token: QR_B,
    gate_code: 'N8R-3WK',
    attendee_name: 'Camila',
    credential_label: 'Entrenador',
    status: 'pagada',
  },
]

describe('mail de confirmación de entradas', () => {
  it('adjunta un PNG por credencial y no pone el token en los params', async () => {
    const delivery = await buildTicketConfirmationDelivery({
      order: ORDER,
      tickets: TICKETS,
      event: {
        title: 'Pitbull',
        slug: 'pitbull',
        starts_at: '2026-12-12T12:00:00.000Z',
        venue: 'Club',
      },
      appUrl: 'https://plu.test',
      renderQr: async (text) => Buffer.from(text),
    })

    expect(delivery.attachment.map((file) => file.name)).toEqual(['qr-TCK-1.png', 'qr-TCK-2.png'])
    expect(delivery.params.quantity).toBe('1')
    expect(delivery.params.passes.map((pass) => pass.gateCode)).toEqual(['K4M-7QP', 'N8R-3WK'])
    const dumped = JSON.stringify(delivery.params)
    expect(dumped).not.toContain(QR_A)
    expect(dumped).not.toContain(QR_B)
    expect(delivery.attachment[0].content).toBe(
      Buffer.from(buildTicketScanUrl('https://plu.test', QR_A, 'pitbull')).toString('base64'),
    )
    expect(buildTicketScanUrl('https://plu.test', QR_A, 'pitbull')).toContain('tipo=ticket')
  })

  it('dibuja los QR a la vez y deja primero la credencial primaria', async () => {
    let active = 0
    let peak = 0
    const delivery = await buildTicketConfirmationDelivery({
      order: ORDER,
      tickets: TICKETS,
      event: { slug: 'pitbull' },
      appUrl: 'https://plu.test',
      renderQr: async (text) => {
        active += 1
        peak = Math.max(peak, active)
        await new Promise((resolve) => setTimeout(resolve, 30))
        active -= 1
        return Buffer.from(text)
      },
    })

    expect(peak).toBe(2)
    expect(delivery.attachment.map((file) => file.name)).toEqual(['qr-TCK-1.png', 'qr-TCK-2.png'])
    expect(delivery.params.passes.map((pass) => pass.type)).toEqual(['Espectador', 'Entrenador'])
  })

  it('antes de la ventana no adjunta el QR ni el código de puerta', async () => {
    const delivery = await buildTicketConfirmationDelivery({
      order: ORDER,
      tickets: TICKETS.map((ticket) => ({
        ...ticket,
        valid_from: '2099-01-02T03:00:00.000Z',
        valid_until: '2099-01-03T03:00:00.000Z',
      })),
      event: { title: 'Pitbull', slug: 'pitbull', ticket_reveal_lead_minutes: 1440 },
      appUrl: 'https://plu.test',
      now: new Date('2026-11-02T15:00:00.000Z'),
      renderQr: async () => {
        throw new Error('no tenía que dibujar el QR')
      },
    })

    expect(delivery.revealComplete).toBe(false)
    expect(delivery.params.sealed).toBe(true)
    expect(delivery.attachment).toEqual([])
    expect(delivery.params.passes.map((pass) => pass.gateCode)).toEqual(['', ''])
    const dumped = JSON.stringify(delivery.params)
    expect(dumped).not.toContain(QR_A)
    expect(dumped).not.toContain('K4M-7QP')
    expect(delivery.params.revealWhen).toContain('2099')

    const { htmlContent } = renderEmail('ticket_confirmation', delivery.params)
    expect(htmlContent).toContain('Tu compra está confirmada')
    expect(htmlContent).not.toContain('K4M-7QP')
  })

  it('con anticipación 0 el QR sale aunque la vigencia no haya empezado', async () => {
    const delivery = await buildTicketConfirmationDelivery({
      order: ORDER,
      tickets: TICKETS.map((ticket) => ({
        ...ticket,
        valid_from: '2099-01-02T03:00:00.000Z',
      })),
      event: { title: 'Pitbull', slug: 'pitbull', ticket_reveal_lead_minutes: 0 },
      appUrl: 'https://plu.test',
      now: new Date('2026-11-02T15:00:00.000Z'),
      renderQr: async (text) => Buffer.from(text),
    })

    expect(delivery.revealComplete).toBe(true)
    expect(delivery.params.sealed).toBe(false)
    expect(delivery.attachment).toHaveLength(2)
    expect(delivery.params.passes.map((pass) => pass.gateCode)).toEqual(['K4M-7QP', 'N8R-3WK'])
  })

  it('la primera vez y el reenvío del día siguiente no comparten clave', () => {
    const first = ticketConfirmationIdempotencyKey(ORDER)
    const sameDay = ticketConfirmationIdempotencyKey(ORDER, {
      resend: true,
      now: new Date('2026-11-02T15:00:00.000Z'),
    })
    const nextDay = ticketConfirmationIdempotencyKey(ORDER, {
      resend: true,
      now: new Date('2026-11-03T03:30:00.000Z'),
    })
    expect(first).toBe(`email:ticket-confirmation:${ORDER.id}:${ORDER.updated_at}`)
    expect(sameDay).toContain(':resend:2026-11-02')
    expect(nextDay).toContain(':resend:2026-11-03')
    expect(sameDay).not.toBe(nextDay)
    expect(sameDay).not.toBe(first)
  })

  it('el reenvío del mismo día a otro mail (corregido desde el panel) no comparte clave', () => {
    const now = new Date('2026-11-02T15:00:00.000Z')
    const before = ticketConfirmationIdempotencyKey(ORDER, { resend: true, now })
    const corrected = ticketConfirmationIdempotencyKey(
      { ...ORDER, buyer_email: 'otra@example.com' },
      { resend: true, now },
    )
    expect(corrected).not.toBe(before)
    expect(before).not.toContain('camila@example.com')
  })

  it('el reenvío del staff no comparte clave con el del comprador, pero sí dentro del mismo minuto', () => {
    const now = new Date('2026-11-02T15:00:10.000Z')
    const buyer = ticketConfirmationIdempotencyKey(ORDER, { resend: true, now })
    const staff = ticketConfirmationIdempotencyKey(ORDER, { resend: 'staff', now })
    const doubleClick = ticketConfirmationIdempotencyKey(ORDER, {
      resend: 'staff',
      now: new Date('2026-11-02T15:00:50.000Z'),
    })
    const later = ticketConfirmationIdempotencyKey(ORDER, {
      resend: 'staff',
      now: new Date('2026-11-02T15:01:05.000Z'),
    })
    expect(staff).not.toBe(buyer)
    expect(doubleClick).toBe(staff)
    expect(later).not.toBe(staff)
  })

  it('una entrada de 1 día a elección avisa que el primer ingreso fija el día', async () => {
    const oneDay = TICKETS.map((ticket) => ({ ...ticket, qr_validity_mode: 'first_entry_day' }))
    const [withNote, without] = await Promise.all(
      [oneDay, TICKETS].map((tickets) =>
        buildTicketConfirmationDelivery({
          order: ORDER,
          tickets,
          event: { title: 'Pitbull', slug: 'pitbull', starts_at: '2026-12-12T12:00:00.000Z' },
          appUrl: 'https://plu.test',
          renderQr: async (text) => Buffer.from(text),
        }),
      ),
    )
    expect(withNote.params.pickOneDay).toBe(true)
    expect(without.params.pickOneDay).toBe(false)

    const noteText = 'el primer ingreso de cada entrada fija ese día'
    expect(renderEmail('ticket_confirmation', withNote.params).htmlContent).toContain(noteText)
    expect(renderEmail('ticket_confirmation', without.params).htmlContent).not.toContain(noteText)
    // También cuando el QR todavía no se habilitó: es cuando más se pregunta.
    expect(
      renderEmail('ticket_confirmation', { ...withNote.params, sealed: true }).htmlContent,
    ).toContain(noteText)
  })

  it('cada QR de un pase de entrenador dice qué días vale y que es el mismo día', async () => {
    const days = {
      name: 'ENTRENADOR 1 DÍA',
      qr_validity_mode: 'first_entry_day',
      ticket_type_days: [
        { event_days: { id: 'd1', label: 'Día 1', date: '2026-12-12', day_index: 0 } },
        { event_days: { id: 'd2', label: 'Día 2', date: '2026-12-13', day_index: 1 } },
      ],
    }
    const coach = TICKETS.map((ticket) => ({
      ...ticket,
      bundle_id: 'b1',
      credential_scopes: ['gate_tickets', 'athletes_coaches'],
      ticket_types: days,
    }))
    const delivery = await buildTicketConfirmationDelivery({
      order: ORDER,
      tickets: coach,
      event: { title: 'Pitbull', slug: 'pitbull', starts_at: '2026-12-12T12:00:00.000Z' },
      appUrl: 'https://plu.test',
      // Reloj fijo: viernes 11/12, antes del torneo.
      now: new Date('2026-12-11T15:00:00.000Z'),
      renderQr: async (text) => Buffer.from(text),
    })
    const expected = [
      'Válida un solo día: sáb, 12 dic o dom, 13 dic',
      'Mismo pase, mismo día: mostrá uno en la puerta y el otro en la entrada en calor.',
    ]
    expect(delivery.params.passes.map((pass) => pass.validity)).toEqual([expected, expected])
    const html = renderEmail('ticket_confirmation', delivery.params).htmlContent
    expect(html).toContain('Mismo pase, mismo día: mostrá uno en la puerta')
    expect(html).toContain('Válida un solo día: sáb, 12 dic o dom, 13 dic')

    // Sin datos de vigencia en la fila (lectura vieja), el mail no inventa nada.
    const plain = await buildTicketConfirmationDelivery({
      order: ORDER,
      tickets: TICKETS,
      event: { title: 'Pitbull', slug: 'pitbull' },
      appUrl: 'https://plu.test',
      now: new Date('2026-12-11T15:00:00.000Z'),
      renderQr: async (text) => Buffer.from(text),
    })
    expect(plain.params.passes.map((pass) => pass.validity)).toEqual([[], []])
  })

  it('el HTML muestra el código y el outbox lo redacta', () => {
    const { htmlContent } = renderEmail('ticket_confirmation', {
      name: 'Camila',
      eventTitle: 'Pitbull',
      passes: [{ name: 'Camila', type: 'Espectador', gateCode: 'K4M-7QP' }],
      ticketUrl: 'https://plu.test/entradas?ref=TORD-abc123',
    })
    expect(htmlContent).toContain('K4M-7QP')
    expect(htmlContent).toContain('Espectador')
    expect(htmlContent).not.toContain(QR_A)
    expect(getEmailDefinition('ticket_confirmation').sensitiveParams).toEqual(['passes', 'ticketUrl'])
    const stored = redactSensitiveEmailParams('ticket_confirmation', {
      name: 'Camila',
      passes: [{ gateCode: 'K4M-7QP' }],
      ticketUrl: 'https://plu.test/entradas?ref=TORD-abc123&k=secreto',
    })
    expect(stored.passes).toBe('[REDACTED]')
    expect(stored.ticketUrl).toBe('[REDACTED]')
    expect(stored.name).toBe('Camila')
  })
})

describe('mail del QR sin comprobantes (12/12)', () => {
  // Decisión del usuario: el mail de la entrada no habla de comprobantes. La
  // gente lo respondía con capturas de la transferencia.
  const params = {
    name: 'Camila',
    eventTitle: 'Pitbull Classic 2026',
    eventDate: '2026-12-12',
    venue: 'La Troupé',
    ticketType: 'Público General 1 Día',
    quantity: 1,
    reference: 'TORD-AB12CD',
    ticketUrl: 'https://www.powerliftingunited.ar/entradas/abc',
    passes: [{ label: 'Público General', gateCode: 'ABC-123', holder: 'Camila' }],
  }

  it.each([
    ['habilitado', {}],
    ['sellado hasta el evento', { sealed: true, revealWhen: '13/12 08:00' }],
    ['1 día a elección', { pickOneDay: true }],
  ])('%s: ni el asunto ni el cuerpo mencionan el comprobante', (_label, extra) => {
    const { subject, htmlContent } = renderEmail('ticket_confirmation', { ...params, ...extra })
    expect(`${subject} ${htmlContent}`.toLowerCase()).not.toMatch(/comprobante/)
  })
})
