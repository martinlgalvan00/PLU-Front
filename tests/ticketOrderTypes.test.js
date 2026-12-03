import { describe, expect, it } from 'vitest'
import { summarizeOrderTicketTypes } from '../server/modules/ticketing/supabaseTicketRepository.js'

describe('summarizeOrderTicketTypes', () => {
  it('cuenta una sola entrada aunque emita dos credenciales para la misma persona', () => {
    const tickets = [
      { attendee_name: 'Ximena Maidana', attendee_dni: '40111222', ticket_types: { name: 'Entrenador 1 Día' } },
      { attendee_name: 'Ximena Maidana', attendee_dni: '40111222', ticket_types: { name: 'Entrenador 1 Día' } },
    ]
    expect(summarizeOrderTicketTypes(tickets)).toEqual([{ name: 'Entrenador 1 Día', count: 1 }])
  })

  it('separa tipos distintos y cuenta personas distintas por tipo', () => {
    const tickets = [
      { attendee_name: 'A', attendee_dni: '1', ticket_types: { name: 'Público General 1 Día' } },
      { attendee_name: 'B', attendee_dni: '2', ticket_types: { name: 'Público General 1 Día' } },
      { attendee_name: 'C', attendee_dni: '3', ticket_types: { name: 'Entrenador 2 Días' } },
    ]
    expect(summarizeOrderTicketTypes(tickets)).toEqual([
      { name: 'Público General 1 Día', count: 2 },
      { name: 'Entrenador 2 Días', count: 1 },
    ])
  })

  it('devuelve lista vacía si la orden no trae tipo (órdenes viejas)', () => {
    expect(summarizeOrderTicketTypes([{ attendee_name: 'A', attendee_dni: '1', ticket_types: null }])).toEqual([])
    expect(summarizeOrderTicketTypes(undefined)).toEqual([])
  })
})
