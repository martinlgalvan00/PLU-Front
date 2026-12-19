/**
 * incompleteForms.js — PLU ARG
 *
 * Separa el formulario de la venta. Quien vio el formulario y no abrió el
 * checkout no tiene una orden: no entra a las listas de cobro. Quien abrió el
 * checkout y no envió el pago sí tiene una orden, y esa orden se lee como
 * Pendiente.
 *
 * Afiliación ya mide la vista dentro del embudo canónico. Inscripción y
 * entradas miden la vista desde ahora; el checkout de esos dos flujos ya
 * existía, así que el pago pendiente se lee de un embudo que arranca en el
 * checkout y no depende de la vista nueva.
 */

export const REGISTRATION_FORM_FUNNEL_STEPS = Object.freeze([
  'registration_view',
  'registration_checkout_opened',
])

export const REGISTRATION_CHECKOUT_FUNNEL_STEPS = Object.freeze([
  'registration_checkout_opened',
  'registration_payment_submitted',
])

export const TICKETS_FORM_FUNNEL_STEPS = Object.freeze([
  'tickets_view',
  'tickets_checkout_opened',
])

export const TICKETS_CHECKOUT_FUNNEL_STEPS = Object.freeze([
  'tickets_checkout_opened',
  'tickets_payment_submitted',
])

function visitorsOf(steps, name) {
  const step = (steps ?? []).find((item) => item?.step_name === name)
  const visitors = Number(step?.visitors ?? 0)
  return Number.isFinite(visitors) && visitors > 0 ? visitors : 0
}

function readTrackedFlow({ id, formSteps, checkoutSteps, viewedName, openedName, submittedName }) {
  const viewed = visitorsOf(formSteps, viewedName)
  const openedFromForm = visitorsOf(formSteps, openedName)
  const opened = visitorsOf(checkoutSteps, openedName)
  const submitted = visitorsOf(checkoutSteps, submittedName)
  const viewsTracked = viewed > 0 || opened === 0

  return {
    id,
    viewed,
    opened,
    submitted,
    incomplete: viewsTracked ? Math.max(0, viewed - openedFromForm) : 0,
    unpaid: Math.max(0, opened - submitted),
    viewsTracked,
  }
}

function readMembership(steps) {
  const viewed = visitorsOf(steps, 'membership_view')
  const opened = visitorsOf(steps, 'membership_checkout_opened')
  const submitted = visitorsOf(steps, 'membership_payment_submitted')
  return {
    id: 'membership',
    viewed,
    opened,
    submitted,
    incomplete: Math.max(0, viewed - opened),
    unpaid: Math.max(0, opened - submitted),
    viewsTracked: true,
  }
}

/**
 * @param {object} input
 * @param {Array} [input.membershipFunnel]
 * @param {Array} [input.registrationFormFunnel]
 * @param {Array} [input.registrationCheckoutFunnel]
 * @param {Array} [input.ticketsFormFunnel]
 * @param {Array} [input.ticketsCheckoutFunnel]
 */
export function readIncompleteForms({
  membershipFunnel = [],
  registrationFormFunnel = [],
  registrationCheckoutFunnel = [],
  ticketsFormFunnel = [],
  ticketsCheckoutFunnel = [],
} = {}) {
  return [
    readMembership(membershipFunnel),
    readTrackedFlow({
      id: 'registration',
      formSteps: registrationFormFunnel,
      checkoutSteps: registrationCheckoutFunnel,
      viewedName: 'registration_view',
      openedName: 'registration_checkout_opened',
      submittedName: 'registration_payment_submitted',
    }),
    readTrackedFlow({
      id: 'tickets',
      formSteps: ticketsFormFunnel,
      checkoutSteps: ticketsCheckoutFunnel,
      viewedName: 'tickets_view',
      openedName: 'tickets_checkout_opened',
      submittedName: 'tickets_payment_submitted',
    }),
  ]
}

export function hasFormActivity(flows) {
  return (flows ?? []).some((flow) => flow.viewed > 0 || flow.opened > 0)
}
