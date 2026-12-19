/**
 * athleteEventStatus.js — PLU ARG
 *
 * Estado personal del atleta frente a un evento del calendario público.
 *
 * Punto de verdad único de "¿esta persona está inscripta a este meet?": lo
 * consumen la cuenta (Competencias), la página del torneo, la landing y el
 * calendario público. Antes cada pantalla lo resolvía a mano — la cuenta
 * comparaba `registration.event === event.title` — y el mismo atleta aparecía
 * inscripto en una y sin inscribir en otra.
 */

import { getPublicEventStatus } from './publicRegistrationPhase.js'
import { isRegistrationAdmitted } from './status.js'
import { hasCurrentMembership } from '../services/membershipService.js'

/** Estados que ya no reservan cupo: no cuentan como inscripción vigente. */
const DEAD_REGISTRATION_STATUSES = new Set([
  'cancelada',
  'cancelled',
  'cancelado',
  'rechazado',
  'reembolsada',
  'reembolsado',
])

/** Inscripción cargada pero todavía sin acreditar el pago. */
const PENDING_REGISTRATION_STATUSES = new Set(['pendiente_pago', 'validacion_manual'])

/** Pago o ficha en revisión: no es cupo confirmado ni una inscripción nueva. */
const OBSERVED_REGISTRATION_STATUSES = new Set(['observada'])

function normalize(status) {
  return String(status ?? '').toLowerCase()
}

export function isDeadRegistration(registration) {
  return DEAD_REGISTRATION_STATUSES.has(normalize(registration?.status))
}

export function isPendingRegistration(registration) {
  return PENDING_REGISTRATION_STATUSES.has(normalize(registration?.status))
}

export function isObservedRegistration(registration) {
  return OBSERVED_REGISTRATION_STATUSES.has(normalize(registration?.status))
}

/**
 * ¿Esta inscripción es de este evento? El slug es la identidad real; el título
 * queda solo como respaldo para filas viejas que se guardaron sin slug. Nunca
 * al revés: el staff renombra eventos desde el panel y un match por título se
 * rompe solo, dejando al inscripto sin su estado en pantalla.
 */
export function isRegistrationForEvent(registration, event) {
  if (!registration || !event) return false
  if (registration.eventSlug && event.slug) return registration.eventSlug === event.slug
  return Boolean(registration.event) && registration.event === event.title
}

/**
 * Clave estable para filtros admin: slug si existe; si no, título (filas viejas).
 * El valor del filtro es esta clave; la etiqueta visible sigue siendo el título.
 */
export function registrationEventFilterKey(registration) {
  const slug = String(registration?.eventSlug ?? '').trim()
  if (slug) return slug
  const title = String(registration?.event ?? '').trim()
  return title || null
}

/**
 * ¿La inscripción cae en el filtro de evento del admin?
 * `filterEvent` es `all` | slug | título legacy (bookmarks / estado viejo).
 * Con catálogo de eventos, un slug resuelve también filas que solo tienen título.
 */
export function matchesRegistrationEventFilter(registration, filterEvent, events = []) {
  if (!filterEvent || filterEvent === 'all') return true
  if (!registration) return false

  const slug = String(registration.eventSlug ?? '').trim()
  if (slug && slug === filterEvent) return true

  const title = String(registration.event ?? '').trim()
  if (title && title === filterEvent) return true

  if (!Array.isArray(events) || events.length === 0) return false
  const catalogEvent = events.find(
    (event) => event?.slug === filterEvent || event?.title === filterEvent,
  )
  if (!catalogEvent) return false
  return isRegistrationForEvent(registration, catalogEvent)
}

/**
 * La inscripción vigente del atleta para el evento, o null.
 *
 * Un atleta puede acumular varias filas del mismo meet (canceló y volvió a
 * inscribirse; ver `reactivate_cancelled_registration`). Ganan la confirmada,
 * después la pendiente de pago; las canceladas y rechazadas no cuentan, así
 * que quien canceló vuelve a ver el botón de inscribirse en vez de un
 * "ya estás inscripto" que le bloquea el alta.
 */
export function findAthleteEventRegistration(registrations = [], { athleteId, event } = {}) {
  if (!athleteId || !event) return null

  const mine = (Array.isArray(registrations) ? registrations : []).filter(
    (item) => item?.athleteId === athleteId && isRegistrationForEvent(item, event),
  )
  if (!mine.length) return null

  return (
    mine.find((item) => isRegistrationAdmitted(item.status)) ??
    mine.find((item) => isPendingRegistration(item)) ??
    mine.find((item) => isObservedRegistration(item)) ??
    null
  )
}

/**
 * @param {{
 *   event?: { slug?: string, title?: string, requiresMembership?: boolean, status?: string } | null
 *   session?: { role?: string, athleteId?: string } | null
 *   registrations?: Array<{ eventSlug?: string, event?: string, athleteId?: string, status?: string }>
 *   memberships?: unknown[]
 * }} input
 * @returns {'guest' | 'registered' | 'pending_payment' | 'observed' | 'needs_membership' | 'can_register' | 'closed' | null}
 */
export function resolveAthleteEventStatus({
  event,
  session,
  registrations = [],
  memberships = [],
  // Inyectable para que el estado se resuelva con el mismo reloj que el resto
  // de las superficies (y para que un test no dependa de la fecha real).
  now = new Date(),
} = {}) {
  if (!event?.slug) return null

  const isAthlete = session?.role === 'athlete_plu'
  const athleteId = isAthlete ? session.athleteId : null
  const registration = findAthleteEventRegistration(registrations, { athleteId, event })

  // El derecho ya adquirido se informa antes que el estado del calendario: un
  // meet que se cierra o llena no deja de tener inscriptos, y decirle
  // "inscripción cerrada" a quien ya pagó era la forma más rápida de que
  // pensara que perdió el cupo.
  if (registration) {
    if (isRegistrationAdmitted(registration.status)) return 'registered'
    if (isPendingRegistration(registration)) return 'pending_payment'
    if (isObservedRegistration(registration)) return 'observed'
  }

  // Estado público: una ventana de cierre vencida cuenta como cerrada aunque la
  // base todavía diga "abierta".
  const status = getPublicEventStatus(event, now)
  const closed = status === 'cerrado' || status === 'finalizado' || status === 'agotado'
  if (closed) return 'closed'

  if (!isAthlete) return 'guest'

  const membershipOk = hasCurrentMembership(memberships, athleteId)
  if (event.requiresMembership && !membershipOk) return 'needs_membership'

  if (status === 'inscripcion_abierta' || status === 'cupos_limitados') {
    return 'can_register'
  }

  return null
}
