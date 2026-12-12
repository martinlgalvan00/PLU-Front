import { describe, expect, it } from 'vitest'
import { validateTicketAttendees } from '../src/lib/validation.js'
import { createManualOrderSchema, createOrderSchema } from '../server/routes/tickets.js'

/**
 * Mismo DNI en una compra (11/12). Tipos distintos valen: espectador y
 * entrenador, de 1 o de 2 días. Del mismo tipo, solo lo que sirve: dos de
 * 1 día (una por día) o una de 2 días. Y no más de 4 por DNI.
 */
const ONE_DAY = { id: 'tt-coach-1', validityMode: 'first_entry_day' }
const OTHER_ONE_DAY = { id: 'tt-general-1', validityMode: 'first_entry_day' }
const TWO_DAYS = { id: 'tt-coach-2', validityMode: 'event_days' }
const GENERAL_TWO_DAYS = { id: 'tt-general-2', validityMode: 'event_days' }
const TYPES = [ONE_DAY, OTHER_ONE_DAY, TWO_DAYS, GENERAL_TWO_DAYS]
const TYPE_IDS = TYPES.map((type) => type.id)

function attendee(overrides = {}) {
  return { fullName: 'Camila Rearte', dni: '38402115', ticketTypeId: ONE_DAY.id, ...overrides }
}

function validate(attendees) {
  return validateTicketAttendees(attendees, null, TYPE_IDS, { ticketTypes: TYPES })
}

describe('validateTicketAttendees — mismo DNI', () => {
  it('acepta una lista con documentos distintos', () => {
    const result = validate([attendee(), attendee({ fullName: 'Julián Ferreyra', dni: '41908330' })])
    expect(result.success).toBe(true)
    expect(result.errors).toEqual({})
  })

  it('un entrenador saca dos entradas de 1 día con su DNI: una por día', () => {
    expect(validate([attendee(), attendee()]).success).toBe(true)
    // También si son dos tipos de 1 día distintos.
    expect(validate([attendee(), attendee({ ticketTypeId: OTHER_ONE_DAY.id })]).success).toBe(true)
  })

  it('una tercera con el mismo DNI sobra: no hay más días', () => {
    const result = validate([
      attendee(),
      attendee({ fullName: 'Julián Ferreyra', dni: '41908330' }),
      attendee(),
      attendee(),
    ])
    expect(result.success).toBe(false)
    expect(result.errors['attendee-0-dni']).toBeUndefined()
    expect(result.errors['attendee-2-dni']).toBeUndefined()
    // Numeradas en base 1, como en el formulario.
    expect(result.errors['attendee-3-dni']).toMatch(/entradas 1 y 3/)
  })

  it('espectador 2 días + entrenador 2 días con el mismo DNI (captura del 11/12)', () => {
    const result = validate([
      attendee({ ticketTypeId: GENERAL_TWO_DAYS.id }),
      attendee({ ticketTypeId: TWO_DAYS.id }),
    ])
    expect(result.success).toBe(true)
  })

  it('tipos distintos de 1 y de 2 días con el mismo DNI', () => {
    expect(validate([attendee({ ticketTypeId: TWO_DAYS.id }), attendee()]).success).toBe(true)
    expect(validate([attendee(), attendee({ ticketTypeId: TWO_DAYS.id })]).success).toBe(true)
    // Espectador y entrenador de 1 día, los dos días: cuatro entradas.
    expect(
      validate([
        attendee(),
        attendee({ ticketTypeId: OTHER_ONE_DAY.id }),
        attendee(),
        attendee({ ticketTypeId: OTHER_ONE_DAY.id }),
      ]).success,
    ).toBe(true)
  })

  it('la misma de 2 días repetida sobra: ya vale los dos días', () => {
    const result = validate([
      attendee({ ticketTypeId: TWO_DAYS.id }),
      attendee({ ticketTypeId: TWO_DAYS.id }),
    ])
    expect(result.errors['attendee-0-dni']).toBeUndefined()
    expect(result.errors['attendee-1-dni']).toMatch(/entrada 1.*2 días/)
  })

  it('más de 4 con el mismo DNI sobra', () => {
    const result = validate([
      attendee(),
      attendee(),
      attendee({ ticketTypeId: OTHER_ONE_DAY.id }),
      attendee({ ticketTypeId: OTHER_ONE_DAY.id }),
      attendee({ ticketTypeId: TWO_DAYS.id }),
    ])
    expect(result.errors['attendee-3-dni']).toBeUndefined()
    expect(result.errors['attendee-4-dni']).toMatch(/4 entradas/)
  })

  it('sin los tipos a mano, deja hasta dos del mismo tipo por DNI', () => {
    const result = validateTicketAttendees([attendee(), attendee(), attendee()], null, TYPE_IDS)
    expect(result.errors['attendee-1-dni']).toBeUndefined()
    expect(result.errors['attendee-2-dni']).toBeDefined()
  })

  it('un DNI inválido no cuenta como ocupado para las filas siguientes', () => {
    const result = validate([attendee({ dni: '123' }), attendee({ dni: '123' })])
    expect(result.errors['attendee-0-dni']).toMatch(/7 u 8 d/i)
    expect(result.errors['attendee-1-dni']).toMatch(/7 u 8 d/i)
  })

  it('compara sin espacios sobrantes', () => {
    const result = validate([attendee({ dni: ' 38402115 ' }), attendee(), attendee({ dni: '38402115 ' })])
    expect(result.errors['attendee-2-dni']).toBeDefined()
  })

  it('sigue validando nombre y tipo de entrada junto al documento', () => {
    const result = validate([attendee(), attendee({ fullName: 'Al', ticketTypeId: 'nope', dni: '12' })])
    expect(result.errors['attendee-1-fullName']).toBeDefined()
    expect(result.errors['attendee-1-ticketTypeId']).toBeDefined()
    expect(result.errors['attendee-1-dni']).toBeDefined()
  })
})

describe('servidor — entradas por DNI en una compra', () => {
  const uuid = '11111111-1111-4111-8111-111111111111'
  const person = (dni = '38402115') => ({ fullName: 'Camila Rearte', dni, ticketTypeId: uuid })

  it('acepta dos entradas con el mismo DNI (una por día)', () => {
    expect(createOrderSchema.safeParse({ eventSlug: 'pitbull', attendees: [person(), person()] }).success).toBe(true)
    expect(
      createManualOrderSchema.safeParse({
        eventSlug: 'pitbull',
        attendees: [person(), person()],
        buyer: { name: 'Camila Rearte', email: 'camila@example.com' },
        manualPaymentChannel: 'cash_pitbull',
      }).success,
    ).toBe(true)
  })

  it('acepta tipos distintos con el mismo DNI, hasta 4', () => {
    const other = '22222222-2222-4222-8222-222222222222'
    const withType = (ticketTypeId) => ({ ...person(), ticketTypeId })
    expect(
      createOrderSchema.safeParse({
        eventSlug: 'pitbull',
        attendees: [person(), withType(other), person(), withType(other)],
      }).success,
    ).toBe(true)
    const fifth = createOrderSchema.safeParse({
      eventSlug: 'pitbull',
      attendees: [
        person(),
        withType(other),
        person(),
        withType(other),
        withType('33333333-3333-4333-8333-333333333333'),
      ],
    })
    expect(fifth.success).toBe(false)
    const issue = fifth.error.issues.find((item) => item.path.join('.') === 'attendees.4.dni')
    expect(issue.message).toMatch(/4 entradas.*Sacá la entrada 5/)
  })

  it('rechaza la tercera del mismo tipo y dice cuál sacar', () => {
    const result = createOrderSchema.safeParse({
      eventSlug: 'pitbull',
      attendees: [person(), person('41908330'), person(), person()],
    })
    expect(result.success).toBe(false)
    const issue = result.error.issues.find((item) => item.path.join('.') === 'attendees.3.dni')
    expect(issue.message).toMatch(/entradas 1 y 3.*Sacá la entrada 4/)
  })
})
