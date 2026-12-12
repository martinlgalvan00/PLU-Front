import { describe, expect, it } from 'vitest'
import { validateTicketAttendees } from '../src/lib/validation.js'

const TYPES = [
  { id: 'pub-2', validityMode: 'event_days', zoneScopes: ['gate_tickets'] },
  { id: 'pub-1', validityMode: 'first_entry_day', zoneScopes: ['gate_tickets'] },
  { id: 'coach-2', validityMode: 'event_days', zoneScopes: ['gate_tickets', 'athletes_coaches'] },
  // Panel de ventas: los tipos traen credenciales, no zoneScopes.
  {
    id: 'coach-2-admin',
    validityMode: 'event_days',
    credentials: [
      { label: 'Espectador', zoneScopes: ['gate_tickets'] },
      { label: 'ENTRENADOR', zoneScopes: ['athletes_coaches'] },
    ],
  },
  { id: 'coach-1', validityMode: 'first_entry_day', zoneScopes: ['gate_tickets', 'athletes_coaches'] },
]
const ids = TYPES.map((type) => type.id)
const row = (ticketTypeId, dni = '44545980') => ({ fullName: 'Agustin Di Santo', dni, ticketTypeId })
const check = (rows) => validateTicketAttendees(rows, null, ids, { ticketTypes: TYPES })

describe('mismo DNI: público + Entrenador de 2 días', () => {
  it('dice cuál sacar (la de público) con la de entrenador después', () => {
    const result = check([row('pub-2'), row('coach-2')])
    expect(result.success).toBe(false)
    expect(result.errors['attendee-1-dni']).toMatch(/ya trae el ingreso de público.*Sacá la entrada 1\./)
  })

  it('y con la de entrenador primero', () => {
    const result = check([row('coach-2'), row('pub-2')])
    expect(result.errors['attendee-1-dni']).toMatch(/Sacá la entrada 2\./)
  })

  it('también con un público de 1 día y con los tipos del panel (credenciales)', () => {
    expect(check([row('pub-1'), row('coach-2')]).errors['attendee-1-dni']).toMatch(/Sacá la entrada 1\./)
    expect(check([row('pub-2'), row('coach-2-admin')]).errors['attendee-1-dni']).toMatch(/Sacá la entrada 1\./)
  })

  it('no cambia lo que ya estaba permitido ni lo de dos de público', () => {
    // Entrenador un día y público el otro: dos días, dos entradas.
    expect(check([row('coach-1'), row('pub-1')]).success).toBe(true)
    // Distinto DNI: nada que ver.
    expect(check([row('pub-2'), row('coach-2', '30111222')]).success).toBe(true)
    // Público los dos días y entrenador uno: no es doble, se acepta (11/12).
    expect(check([row('pub-2'), row('coach-1')]).success).toBe(true)
    expect(check([row('coach-1'), row('pub-2')]).success).toBe(true)
    // Entrenador 2 Días + Entrenador 1 Día sí es doble.
    expect(check([row('coach-2'), row('coach-1')]).errors['attendee-1-dni']).toMatch(/2 días/)
    // Dos de público de 2 días: el aviso de siempre.
    expect(check([row('pub-2'), row('pub-2')]).errors['attendee-1-dni']).toMatch(/alcanza con una sola entrada de 2 días/)
  })
})
