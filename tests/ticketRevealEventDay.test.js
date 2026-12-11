import { describe, expect, it } from 'vitest'
import {
  partitionTicketsByReveal,
  resolveTicketRevealPolicy,
  ticketRevealEventDayStartMs,
  ticketRevealState,
} from '../src/lib/ticketReveal.js'
import { presentTicket } from '../server/modules/ticketing/accountTickets.js'

// Evento de sábado 12 y domingo 13 de diciembre, arranca el sábado 9:00 (AR).
const event = { starts_at: '2026-12-12T12:00:00.000Z', ticket_reveal_lead_minutes: 1440 }
const saturday = { id: 'sab', status: 'pagada', valid_from: '2026-12-12T03:00:00.000Z' }
const sunday = { id: 'dom', status: 'pagada', valid_from: '2026-12-13T03:00:00.000Z' }
const at = (iso) => new Date(iso)

describe('todas las entradas se habilitan un día antes del evento', () => {
  it('el ancla es el 00:00 de Argentina del primer día', () => {
    expect(new Date(ticketRevealEventDayStartMs(event)).toISOString()).toBe('2026-12-12T03:00:00.000Z')
    // Un arranque a las 23:30 de Argentina sigue siendo ese día, aunque en UTC ya sea el siguiente.
    expect(new Date(ticketRevealEventDayStartMs({ starts_at: '2026-12-13T02:30:00.000Z' })).toISOString()).toBe(
      '2026-12-12T03:00:00.000Z',
    )
    expect(ticketRevealEventDayStartMs({})).toBeNull()
  })

  it('las del domingo se ven desde el viernes, como las del sábado', () => {
    const policy = resolveTicketRevealPolicy(event)
    const fridayMorning = at('2026-12-11T12:00:00.000Z')
    expect(ticketRevealState(saturday, policy, fridayMorning)).toMatchObject({
      sealed: false,
      revealAt: '2026-12-11T03:00:00.000Z',
    })
    expect(ticketRevealState(sunday, policy, fridayMorning)).toMatchObject({
      sealed: false,
      revealAt: '2026-12-11T03:00:00.000Z',
      // La vigencia de puerta no se mueve: el domingo sigue entrando el domingo.
      validFrom: '2026-12-13T03:00:00.000Z',
    })
    expect(ticketRevealState(sunday, policy, at('2026-12-11T02:59:00.000Z')).sealed).toBe(true)
  })

  it('la compra entera queda visible el viernes (web y mail)', () => {
    const split = partitionTicketsByReveal([saturday, sunday], event, at('2026-12-11T12:00:00.000Z'))
    expect(split.revealComplete).toBe(true)
    expect(split.visible.map((entry) => entry.ticket.id)).toEqual(['sab', 'dom'])
    expect(split.leadMinutes).toBe(1440)
  })

  it('la anticipación del panel se sigue respetando (12 h → viernes 12:00)', () => {
    const policy = resolveTicketRevealPolicy({ ...event, ticket_reveal_lead_minutes: 720 })
    expect(ticketRevealState(sunday, policy, at('2026-12-11T12:00:00.000Z'))).toMatchObject({
      sealed: true,
      revealAt: '2026-12-11T15:00:00.000Z',
    })
  })

  it('0 sigue mostrando el pase al acreditar', () => {
    const policy = resolveTicketRevealPolicy({ ...event, ticket_reveal_lead_minutes: 0 })
    expect(ticketRevealState(sunday, policy, at('2026-12-01T12:00:00.000Z')).sealed).toBe(false)
  })

  it('sin fecha de evento, cuenta desde la vigencia del pase como antes', () => {
    const policy = resolveTicketRevealPolicy({ ticket_reveal_lead_minutes: 1440 })
    expect(ticketRevealState(sunday, policy, at('2026-12-11T12:00:00.000Z'))).toMatchObject({
      sealed: true,
      revealAt: '2026-12-12T03:00:00.000Z',
    })
    // Un número suelto también es la regla vieja.
    expect(ticketRevealState(sunday, 1440, at('2026-12-11T12:00:00.000Z')).sealed).toBe(true)
  })

  it('la billetera recibe el QR del domingo el viernes', () => {
    const presented = presentTicket(
      { ...sunday, qr_token: 'qr-dom', gate_code: 'ABC-123', ticket_code: 'TCK-1' },
      true,
      resolveTicketRevealPolicy(event),
      at('2026-12-11T12:00:00.000Z'),
      [],
    )
    expect(presented.pass_sealed).toBe(false)
    expect(presented.reveal_at).toBe('2026-12-11T03:00:00.000Z')
    const before = presentTicket(sunday, true, resolveTicketRevealPolicy(event), at('2026-12-10T12:00:00.000Z'), [])
    expect(before.pass_sealed).toBe(true)
    expect(before.qr_token).toBeNull()
  })
})
