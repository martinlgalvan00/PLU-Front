import { describe, expect, it } from 'vitest'
import { validateTicketAttendees } from '../src/lib/validation.js'
import { createManualOrderSchema, createOrderSchema } from '../server/routes/tickets.js'

/**
 * Una entrada por persona y por día. Las de "1 día" valen el primer día en
 * que se usan: un entrenador que va los dos días carga dos con su mismo DNI
 * (hotfix 11/12: el formulario lo rechazaba como "repetido"). Una tercera,
 * o sumarle otra a una de 2 días, sobra y el mensaje dice cómo resolverlo.
 */
const COACH_ZONES = ['gate_tickets', 'athletes_coaches']
const ONE_DAY = { id: 'tt-coach-1', validityMode: 'first_entry_day', zoneScopes: COACH_ZONES }
const OTHER_ONE_DAY = { id: 'tt-general-1', validityMode: 'first_entry_day', zoneScopes: ['gate_tickets'] }
const TWO_DAYS = { id: 'tt-coach-2', validityMode: 'event_days', zoneScopes: COACH_ZONES }
const GENERAL_TWO_DAYS = { id: 'tt-general-2', validityMode: 'event_days', zoneScopes: ['gate_tickets'] }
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

  it('a una de 2 días no se le suma otra con el mismo DNI', () => {
    const twoDaysFirst = validate([attendee({ ticketTypeId: TWO_DAYS.id }), attendee()])
    expect(twoDaysFirst.errors['attendee-1-dni']).toMatch(/entrada 1.*2 días/)
    const oneDayFirst = validate([attendee(), attendee({ ticketTypeId: TWO_DAYS.id })])
    expect(oneDayFirst.errors['attendee-1-dni']).toMatch(/entrada 1.*2 días/)
    expect(oneDayFirst.errors['attendee-0-dni']).toBeUndefined()
  })

  it('Público 2 Días + Entrenador 1 Día: tribuna los dos días y calor uno (11/12)', () => {
    const pubThenCoach = validate([attendee({ ticketTypeId: GENERAL_TWO_DAYS.id }), attendee()])
    expect(pubThenCoach.success).toBe(true)
    expect(validate([attendee(), attendee({ ticketTypeId: GENERAL_TWO_DAYS.id })]).success).toBe(true)
    // Y entrenador los dos días por separado: tres entradas.
    expect(
      validate([attendee({ ticketTypeId: GENERAL_TWO_DAYS.id }), attendee(), attendee()]).success,
    ).toBe(true)
  })

  it('Público 2 Días + Público 1 Día sobra: la de 2 días ya vale los dos', () => {
    const result = validate([
      attendee({ ticketTypeId: GENERAL_TWO_DAYS.id }),
      attendee({ ticketTypeId: OTHER_ONE_DAY.id }),
    ])
    expect(result.errors['attendee-1-dni']).toMatch(/entrada 1.*2 días/)
  })

  it('espectador y entrenador de 1 día, los dos días: cuatro entradas', () => {
    const four = [attendee(), attendee({ ticketTypeId: OTHER_ONE_DAY.id })]
    expect(validate([...four, ...four]).success).toBe(true)
  })

  it('más de 4 con el mismo DNI sobra', () => {
    const result = validate([
      attendee(),
      attendee(),
      attendee({ ticketTypeId: OTHER_ONE_DAY.id }),
      attendee({ ticketTypeId: OTHER_ONE_DAY.id }),
      attendee({ ticketTypeId: GENERAL_TWO_DAYS.id }),
    ])
    expect(result.errors['attendee-3-dni']).toBeUndefined()
    expect(result.errors['attendee-4-dni']).toBeDefined()
  })

  it('sin los tipos a mano, deja hasta dos por DNI', () => {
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

  it('acepta hasta 4 con el mismo DNI si son tipos distintos', () => {
    const other = '22222222-2222-4222-8222-222222222222'
    const withType = (ticketTypeId) => ({ ...person(), ticketTypeId })
    const four = [person(), withType(other), person(), withType(other)]
    expect(createOrderSchema.safeParse({ eventSlug: 'pitbull', attendees: four }).success).toBe(true)
    const fifth = createOrderSchema.safeParse({
      eventSlug: 'pitbull',
      attendees: [...four, withType('33333333-3333-4333-8333-333333333333')],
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
