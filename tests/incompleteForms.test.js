import { describe, expect, it } from 'vitest'
import { hasFormActivity, readIncompleteForms } from '../src/lib/incompleteForms.js'

const MEMBERSHIP = [
  { step_name: 'landing_view', visitors: 902 },
  { step_name: 'membership_view', visitors: 410 },
  { step_name: 'membership_checkout_opened', visitors: 164 },
  { step_name: 'membership_payment_submitted', visitors: 97 },
  { step_name: 'membership_payment_approved', visitors: 81 },
]

describe('formularios que no llegaron a ser una venta', () => {
  it('separa a quien vio el formulario de quien abrió el checkout y no pagó', () => {
    const [membership] = readIncompleteForms({ membershipFunnel: MEMBERSHIP })

    expect(membership).toMatchObject({
      id: 'membership',
      viewed: 410,
      opened: 164,
      submitted: 97,
      incomplete: 246,
      unpaid: 67,
      viewsTracked: true,
    })
  })

  it('no trata un checkout sin pago como formulario incompleto', () => {
    const registration = readIncompleteForms({
      registrationFormFunnel: [
        { step_name: 'registration_view', visitors: 40 },
        { step_name: 'registration_checkout_opened', visitors: 40 },
      ],
      registrationCheckoutFunnel: [
        { step_name: 'registration_checkout_opened', visitors: 40 },
        { step_name: 'registration_payment_submitted', visitors: 12 },
      ],
    }).find((flow) => flow.id === 'registration')

    expect(registration.incomplete).toBe(0)
    expect(registration.unpaid).toBe(28)
  })

  it('cuenta el checkout histórico aunque la vista del formulario todavía no exista', () => {
    const tickets = readIncompleteForms({
      ticketsCheckoutFunnel: [
        { step_name: 'tickets_checkout_opened', visitors: 9 },
        { step_name: 'tickets_payment_submitted', visitors: 4 },
      ],
    }).find((flow) => flow.id === 'tickets')

    expect(tickets.viewsTracked).toBe(false)
    expect(tickets.incomplete).toBe(0)
    expect(tickets.unpaid).toBe(5)
  })

  it('un período sin formularios ni checkouts no tiene actividad', () => {
    expect(hasFormActivity(readIncompleteForms())).toBe(false)
    expect(hasFormActivity(readIncompleteForms({ membershipFunnel: MEMBERSHIP }))).toBe(true)
  })
})
