// La acreditación de un pago de Mercado Pago (apply_mercado_pago_payment,
// supabase/migrations/20260818110000_payment_status_monotonic_guard.sql)
// activa la afiliación/inscripción con un UPDATE ... where payment_order_id
// = <la orden> -- no un upsert. Si para ese momento la fila de membership/
// registration ya fue repuntada a otra orden (reintento del atleta) o nunca
// se creó, el UPDATE no matchea nada: la orden queda 'aprobado' con la plata
// cobrada, pero nadie recibe la afiliación/inscripción y no salta ningún
// error. Esto detecta esos casos ya ocurridos para mostrarlos en el panel,
// sin tocar la lógica de acreditación.

const RECONCILED_MEMBERSHIP_STATUSES = new Set(['activa', 'vencida'])
const RECONCILED_REGISTRATION_STATUSES = new Set(['pagada', 'confirmada', 'observada'])

/**
 * Por qué un pago de inscripción quedó sin inscripción, mirando las demás
 * inscripciones del atleta. Cambia lo que hay que hacer:
 * - `duplicate_charge`: ya tiene una inscripción cubierta por OTRO pago
 *   aprobado. Posible cobro doble (no sabemos si es el mismo torneo: la orden
 *   no guarda el evento) → revisar y reintegrar uno.
 * - `linked_elsewhere`: tiene inscripción, pero ligada a una orden que no se
 *   cobró. Lo más probable es que este pago sea el que la cubre.
 * - `no_registration`: no tiene ninguna inscripción viva. Se borró o nunca
 *   se creó → restituirla o reintegrar el pago.
 */
export const REGISTRATION_GAP = Object.freeze({
  DUPLICATE_CHARGE: 'duplicate_charge',
  LINKED_ELSEWHERE: 'linked_elsewhere',
  NO_REGISTRATION: 'no_registration',
})

function registrationGap(order, registrations, approvedOrderById) {
  const own = registrations.filter(
    (registration) =>
      registration.athleteId === order.athleteId && registration.status !== 'cancelada',
  )
  const coveredByOther = own.find((registration) => {
    const other = approvedOrderById.get(registration.paymentOrderId)
    return other && other.id !== order.id
  })
  if (coveredByOther) {
    return {
      gap: REGISTRATION_GAP.DUPLICATE_CHARGE,
      otherReference: approvedOrderById.get(coveredByOther.paymentOrderId)?.reference ?? null,
    }
  }
  if (own.length > 0) return { gap: REGISTRATION_GAP.LINKED_ELSEWHERE, otherReference: null }
  return { gap: REGISTRATION_GAP.NO_REGISTRATION, otherReference: null }
}

/**
 * Pagos aprobados que no tienen del otro lado una afiliación/inscripción
 * que los refleje. `conceptType` viene de athleteApi.mapAthleteData
 * (valor crudo 'membership' | 'registration' | 'combo', separado del label
 * ya formateado en `concept`).
 */
export function findUnreconciledApprovedPayments({
  memberships = [],
  registrations = [],
  payments = [],
  athletes = [],
} = {}) {
  const athleteById = new Map(athletes.map((athlete) => [athlete.id, athlete]))

  const reconciledMembershipOrderIds = new Set(
    memberships
      .filter(
        (membership) =>
          membership.paymentOrderId && RECONCILED_MEMBERSHIP_STATUSES.has(membership.status),
      )
      .map((membership) => membership.paymentOrderId),
  )
  const reconciledRegistrationOrderIds = new Set(
    registrations
      .filter(
        (registration) =>
          registration.paymentOrderId && RECONCILED_REGISTRATION_STATUSES.has(registration.status),
      )
      .map((registration) => registration.paymentOrderId),
  )

  const approvedOrderById = new Map(
    payments.filter((order) => order.status === 'aprobado').map((order) => [order.id, order]),
  )

  return payments
    .filter((order) => order.status === 'aprobado')
    .map((order) => {
      const needsMembership = order.conceptType === 'membership' || order.conceptType === 'combo'
      const needsRegistration =
        order.conceptType === 'registration' || order.conceptType === 'combo'
      const missingMembership = needsMembership && !reconciledMembershipOrderIds.has(order.id)
      const missingRegistration = needsRegistration && !reconciledRegistrationOrderIds.has(order.id)
      if (!missingMembership && !missingRegistration) return null
      return {
        ...order,
        athlete: athleteById.get(order.athleteId) ?? null,
        missingMembership,
        missingRegistration,
        ...(missingRegistration
          ? registrationGap(order, registrations, approvedOrderById)
          : { gap: null, otherReference: null }),
      }
    })
    .filter(Boolean)
}
