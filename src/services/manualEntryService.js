import { priceRegistrationSelection, registrationCategoryCount } from '../../shared/registrationSelection.js'
import { isRecurringMembershipPlan } from '../lib/featureAvailability.js'

/**
 * Altas manuales del panel (afiliación e inscripción cobradas en mano).
 *
 * Tres formas de cobro en vez de "canal + casilla": es la pregunta que se hace
 * quien está en la mesa ("¿ya tenés la plata?"), y deja afuera la combinación
 * que no existe en la práctica (efectivo sin cobrar). Lo que de verdad decide
 * es el backend: acreditar exige `admin.payments.approve`.
 */
export const MANUAL_PAYMENT_CHOICES = Object.freeze([
  { id: 'cash', channel: 'cash_pitbull', collected: true },
  { id: 'transferIn', channel: 'bank_transfer', collected: true },
  { id: 'transferPending', channel: 'bank_transfer', collected: false },
])

export function manualPaymentFor(choiceId) {
  return MANUAL_PAYMENT_CHOICES.find((choice) => choice.id === choiceId) ?? null
}

/** Sin permiso para acreditar, la única opción posible es dejarla para validar. */
export function defaultManualPaymentChoice(canSettle) {
  return canSettle ? 'cash' : 'transferPending'
}

/** Planes que se pueden cobrar en mano: los de pago único (no las suscripciones). */
export function manualMembershipPlans(plans) {
  return (Array.isArray(plans) ? plans : []).filter(
    (plan) => plan?.code && !isRecurringMembershipPlan(plan),
  )
}

export function manualPlanPrice(plan) {
  const manual = Number(plan?.manualPrice)
  if (plan?.manualPrice != null && Number.isFinite(manual)) return manual
  const list = Number(plan?.price)
  return Number.isFinite(list) ? list : null
}

/**
 * Torneos donde tiene sentido anotar a mano: no terminados, con la lista sin
 * congelar y que cobran inscripción (no los de solo anuncio). La inscripción
 * pública cerrada no los excluye: anotar fuera de término es justamente uno de
 * los casos de la carga manual. El backend vuelve a validar todo.
 */
export function manualRegistrationEvents(events, now = Date.now()) {
  const dayAgo = now - 24 * 60 * 60 * 1000
  return (Array.isArray(events) ? events : [])
    .filter((event) => {
      if (!event?.slug || event.status === 'finalizado') return false
      if (event.rosterFrozenAt) return false
      if (event.salesIntent === 'announce') return false
      const end = Date.parse(event.endsAt ?? event.startsAt ?? '')
      return !Number.isFinite(end) || end >= dayAgo
    })
    .sort((a, b) => String(a.startsAt ?? '').localeCompare(String(b.startsAt ?? '')))
}

/**
 * Importe que se va a cobrar por el canal manual, con los mismos recargos que
 * el checkout (segunda división, modalidades extra, varias categorías). Es una
 * vista previa: el monto real lo fija la orden y se muestra al terminar.
 */
export function manualRegistrationAmount(event, selection = {}) {
  const basePrice = Number(event?.price)
  if (!Number.isFinite(basePrice)) return null
  const priced = priceRegistrationSelection({
    basePrice,
    manualPrice: event?.manualPrice ?? null,
    secondary: selection.secondaryDivision ?? '',
    categoryCount: registrationCategoryCount(selection.categories ?? selection.category),
    modalities: selection.modalities ?? [],
  })
  return priced.manualPrice ?? priced.defaultPrice
}

export function newManualEntryKey() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  // Navegadores sin randomUUID (Safari < 15.4): v4 armado a mano.
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
