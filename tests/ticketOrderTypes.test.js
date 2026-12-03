import { describe, expect, it } from 'vitest'
import { summarizeOrderTicketTypes } from '../server/modules/ticketing/supabaseTicketRepository.js'

const DAY_1 = { id: 'd1', label: 'Día 1', date: '2026-12-12', day_index: 0 }
const DAY_2 = { id: 'd2', label: 'Día 2', date: '2026-12-13', day_index: 1 }
const typeDays = [{ event_days: DAY_2 }, { event_days: DAY_1 }]

describe('summarizeOrderTicketTypes', () => {
  it('cuenta una sola entrada aunque emita dos credenciales para la misma persona', () => {
    const type = { name: 'Entrenador 1 Día' }
    const tickets = [
      { attendee_name: 'Ximena Maidana', attendee_dni: '40111222', ticket_types: type },
      { attendee_name: 'Ximena Maidana', attendee_dni: '40111222', ticket_types: type },
    ]
    expect(summarizeOrderTicketTypes(tickets)).toMatchObject([{ name: 'Entrenador 1 Día', count: 1 }])
  })

  it('separa tipos distintos y cuenta personas distintas por tipo', () => {
    const tickets = [
      { attendee_name: 'A', attendee_dni: '1', ticket_types: { name: 'Público General 1 Día' } },
      { attendee_name: 'B', attendee_dni: '2', ticket_types: { name: 'Público General 1 Día' } },
      { attendee_name: 'C', attendee_dni: '3', ticket_types: { name: 'Entrenador 2 Días' } },
    ]
    expect(summarizeOrderTicketTypes(tickets).map(({ name, count }) => ({ name, count }))).toEqual([
      { name: 'Público General 1 Día', count: 2 },
      { name: 'Entrenador 2 Días', count: 1 },
    ])
  })

  it('devuelve lista vacía si la orden no trae tipo (órdenes viejas)', () => {
    expect(summarizeOrderTicketTypes([{ attendee_name: 'A', attendee_dni: '1', ticket_types: null }])).toEqual([])
    expect(summarizeOrderTicketTypes(undefined)).toEqual([])
  })

  it('un pase de 2 días cubre todas las jornadas, en orden', () => {
    const [type] = summarizeOrderTicketTypes([
      {
        attendee_dni: '1',
        qr_validity_mode: 'event_days',
        ticket_types: { name: 'Público General 2 Días', ticket_type_days: typeDays },
      },
    ])
    expect(type).toMatchObject({ days: ['Día 1', 'Día 2'], pickOne: false, chosenDays: [], entered: false })
  })

  it('un pase de 1 día sin elegir queda "a elegir" y con día elegido dice cuál', () => {
    const base = {
      attendee_dni: '1',
      qr_validity_mode: 'first_entry_day',
      ticket_types: { name: 'Público General 1 Día', ticket_type_days: typeDays },
    }
    const [open] = summarizeOrderTicketTypes([{ ...base, chosen_event_day_id: null }])
    expect(open).toMatchObject({ pickOne: true, chosenDays: [], days: ['Día 1', 'Día 2'] })

    const [chosen] = summarizeOrderTicketTypes([
      { ...base, chosen_event_day_id: 'd2', access_activated_at: '2026-12-13T14:00:00Z' },
    ])
    expect(chosen).toMatchObject({ pickOne: true, chosenDays: ['Día 2'], entered: true })
  })

  it('sin columnas de días (base sin migrar) deja los días vacíos y no rompe', () => {
    const [type] = summarizeOrderTicketTypes([
      { attendee_dni: '1', ticket_types: { name: 'Entrenador 1 Día' } },
    ])
    expect(type).toMatchObject({ days: [], pickOne: false, chosenDays: [] })
  })
})
