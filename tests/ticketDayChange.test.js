import { describe, expect, it } from 'vitest'
import {
  TICKET_DAY_CHANGE_STATE,
  resolveTicketDayChange,
  ticketDayChangeDeadline,
} from '../src/lib/ticketDayChange.js'
import { formatTicketRevealShort } from '../src/lib/ticketReveal.js'
import { presentTicket } from '../server/modules/ticketing/accountTickets.js'

const DAYS = [
  { id: 'day-2', label: 'Día 2', date: '2026-12-13', day_index: 1 },
  { id: 'day-1', label: 'Día 1', date: '2026-12-12', day_index: 0 },
]

const base = {
  validityMode: 'first_entry_day',
  status: 'pagada',
  accessActivatedAt: null,
  chosenDayId: null,
  rawDays: DAYS,
}

// 5 de diciembre al mediodía en Argentina: último día con cambio abierto.
const LAST_DAY = new Date('2026-12-05T15:00:00.000Z')
const DAY_AFTER = new Date('2026-12-06T03:00:01.000Z')

describe('plazo del cambio de día', () => {
  it('cierra 7 días antes de la primera jornada del pase', () => {
    expect(ticketDayChangeDeadline(DAYS)).toBe('2026-12-05')
    expect(ticketDayChangeDeadline(DAYS, 3)).toBe('2026-12-09')
    expect(ticketDayChangeDeadline([])).toBeNull()
  })

  it('el último día del plazo todavía se puede cambiar; al día siguiente no', () => {
    expect(resolveTicketDayChange(base, { now: LAST_DAY }).state).toBe(TICKET_DAY_CHANGE_STATE.OPEN)
    const closed = resolveTicketDayChange(base, { now: DAY_AFTER })
    expect(closed.state).toBe(TICKET_DAY_CHANGE_STATE.CLOSED)
    expect(closed.deadline).toBe('2026-12-05')
  })

  it('lista las jornadas ordenadas por fecha y marca la elegida', () => {
    const change = resolveTicketDayChange({ ...base, chosenDayId: 'day-2' }, { now: LAST_DAY })
    expect(change.options.map((option) => option.id)).toEqual(['day-1', 'day-2'])
    expect(change.chosenDayId).toBe('day-2')
  })

  it('ignora una jornada elegida que ya no pertenece al tipo', () => {
    const change = resolveTicketDayChange({ ...base, chosenDayId: 'borrada' }, { now: LAST_DAY })
    expect(change.chosenDayId).toBeNull()
  })

  it.each([
    ['un pase por jornadas', { validityMode: 'event_days' }],
    ['una entrada sin pago acreditado', { status: 'pendiente' }],
    ['una entrada que ya ingresó', { accessActivatedAt: '2026-12-12T15:00:00.000Z' }],
    ['un pase de un solo día', { rawDays: [DAYS[1]] }],
    ['jornadas sin id', { rawDays: DAYS.map(({ id: _id, ...day }) => day) }],
  ])('no ofrece cambio para %s', (_name, overrides) => {
    expect(resolveTicketDayChange({ ...base, ...overrides }, { now: LAST_DAY }).state).toBe(
      TICKET_DAY_CHANGE_STATE.UNSUPPORTED,
    )
  })
})

describe('presentTicket con cambio de día', () => {
  function row(overrides = {}) {
    return {
      id: 'tk-1',
      order_id: 'ord-1',
      status: 'pagada',
      qr_validity_mode: 'first_entry_day',
      access_activated_at: null,
      chosen_event_day_id: null,
      ticket_types: {
        name: 'PÚBLICO GENERAL 1 DÍA',
        ticket_type_days: DAYS.map((day) => ({ event_days: day })),
      },
      ...overrides,
    }
  }

  it('sin día elegido muestra las dos jornadas y ofrece el cambio', () => {
    const out = presentTicket(row(), true, 0, LAST_DAY)
    expect(out.access_days.map((day) => day.id)).toEqual(['day-1', 'day-2'])
    expect(out.chosen_event_day_id).toBeNull()
    expect(out.day_change.state).toBe('open')
    expect(out.day_change.deadline).toBe('2026-12-05')
    expect(out.day_change.options).toHaveLength(2)
  })

  it('con día elegido muestra sólo esa jornada', () => {
    const out = presentTicket(row({ chosen_event_day_id: 'day-2' }), true, 0, LAST_DAY)
    expect(out.access_days).toHaveLength(1)
    expect(out.access_days[0].date).toBe('2026-12-13')
    expect(out.chosen_event_day_id).toBe('day-2')
  })

  it('con la compra sin acreditar no ofrece el cambio', () => {
    expect(presentTicket(row(), false, 0, LAST_DAY).day_change.state).toBe('unsupported')
  })

  it('pasado el plazo avisa que cerró', () => {
    expect(presentTicket(row(), true, 0, DAY_AFTER).day_change.state).toBe('closed')
  })
})

describe('fecha corta de habilitación del QR', () => {
  it('resume día y hora en Argentina, sin año ni nombre largo', () => {
    // 11/12 00:00 en Argentina = 03:00 UTC.
    const label = formatTicketRevealShort('2026-12-11T03:00:00.000Z')
    expect(label.replace(/ /g, ' ')).toBe('vie 11 dic · 00:00')
  })

  it('usa espacios no cortables para no partirse en mobile', () => {
    expect(formatTicketRevealShort('2026-12-11T15:00:00.000Z')).not.toMatch(/ /)
  })

  it('sin fecha válida no devuelve nada', () => {
    expect(formatTicketRevealShort(null)).toBe('')
    expect(formatTicketRevealShort('no-es-fecha')).toBe('')
  })
})
