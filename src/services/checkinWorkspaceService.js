import { applyAthleteCheckinGate } from '../lib/athleteCredential.js'
import { competitorCheckInCountsToday } from '../lib/ticketValidityPolicy.js'
import { isCoachCheckinCredential, registrationCheckinStatus } from './checkinScanService.js'
import { findOpenManualOrderForRegistration } from './paymentValidationService.js'
import {
  TICKET_VALIDITY_STATUS,
  ticketIsCurrentlyValid,
  ticketValidityStatus,
} from '../lib/ticketValidity.js'
import { offlineDocumentLabel } from '../lib/offlineDocument.js'

function belongsToEvent(record, eventSlug) {
  if (!eventSlug) return true
  return record.eventSlug === eventSlug
}

/** Días a los que da acceso un ticket, resueltos vía su tipo de entrada.
 * El competidor no pasa por acá: entra todos los días del torneo. */
function ticketDayIndexes(ticket, ticketTypes) {
  const type = ticketTypes.find((item) => item.id === ticket.ticketTypeId)
  return type?.dayIndexes ?? []
}

function matchesDay(row, dayIndex) {
  if (dayIndex === 'all') return true
  if (row.dayIndexes === 'all') return true
  return (row.dayIndexes ?? []).includes(dayIndex)
}

function isReadyRow(row, now = new Date()) {
  return row.status === 'pagada' && (row.type === 'atleta' || ticketIsCurrentlyValid(row, now))
}

/**
 * Paga y en regla, pero su vigencia todavía no empezó: la víspera del torneo
 * (todas valen desde el primer día a las 00:00) o, el sábado, la que eligió el
 * domingo. Antes caía en "Sin habilitar" junto con las canceladas: el 11/12
 * la puerta veía 243 de 246 pagas "sin habilitar" y la lista A4 las tachaba.
 */
function isUpcomingRow(row, now = new Date()) {
  return (
    row.status === 'pagada' &&
    row.type !== 'atleta' &&
    ticketValidityStatus(row, now) === TICKET_VALIDITY_STATUS.UPCOMING
  )
}

/**
 * Estado de puerta de una fila, con el mismo vocabulario que los filtros:
 * `done` (ingresó), `ready` (habilitado), `unpaid` (sin pagar), `upcoming`
 * (paga, vale desde otro día), `cancelled` (cancelada) o `blocked` (sin
 * habilitar). La fila lo muestra así en vez del estado de pago, que decía
 * "Pagada" al lado de un filtro que dice "Habilitados".
 */
export function checkinRowDoorState(row, now = new Date()) {
  if (row?.status === 'usada') return 'done'
  if (isReadyRow(row, now)) return 'ready'
  if (row?.status === 'pendiente_pago') return 'unpaid'
  if (isUpcomingRow(row, now)) return 'upcoming'
  if (row?.status === 'cancelada') return 'cancelled'
  return 'blocked'
}

/** El texto del estado; el de `upcoming` dice desde qué día vale ("Desde sáb 12/12"). */
export function checkinRowDoorLabel(row, t, { locale = 'es', now = new Date() } = {}) {
  const state = checkinRowDoorState(row, now)
  if (state === 'upcoming') {
    const from = new Date(row.validFrom ?? row.valid_from)
    // "sáb 12/12" armado a mano: el separador de fecha cambia según el motor.
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
        timeZone: 'America/Argentina/Buenos_Aires',
      })
        .formatToParts(from)
        .map((part) => [part.type, part.value]),
    )
    const weekday = String(parts.weekday ?? '').replace(/\.$/, '')
    const date = locale === 'en' ? `${weekday} ${parts.month}/${parts.day}` : `${weekday} ${parts.day}/${parts.month}`
    return t('admin.checkinApp.rowState.upcomingFrom', { date })
  }
  return t(`admin.checkinApp.rowState.${state}`)
}

/** Ni habilitada ahora ni "para otro día" ni cancelada: lo que la puerta tiene que resolver. */
function isPendingRow(row, now = new Date()) {
  return (
    row.status !== 'usada' &&
    row.status !== 'cancelada' &&
    !isReadyRow(row, now) &&
    !isUpcomingRow(row, now)
  )
}

function matchesStatus(row, status) {
  if (status === 'all') return true
  if (status === 'done') return row.status === 'usada'
  const isReady = isReadyRow(row)
  if (status === 'ready') return isReady
  // Subconjunto de "sin habilitar": los que la puerta puede resolver cobrando.
  if (status === 'to_validate') return Boolean(row.pendingOrder)
  if (status === 'unpaid') return row.status === 'pendiente_pago'
  if (status === 'upcoming') return isUpcomingRow(row)
  if (status === 'cancelled') return row.status === 'cancelada'
  if (status === 'blocked') return isPendingRow(row) && row.status !== 'pendiente_pago'
  return isPendingRow(row)
}

function matchesType(row, type) {
  if (type === 'all') return true
  if (row.type === 'atleta') return type === 'atleta'
  return type === (isCoachCheckinCredential(row.credentialLabel) ? 'coach' : row.type)
}

function matchesCredential(row, credential) {
  if (!credential || credential === 'all') return true
  return (row.credentialLabel ?? '').toLocaleLowerCase('es') === credential.toLocaleLowerCase('es')
}

/**
 * La puerta de seguridad no lee el snapshot admin (no tiene
 * `admin.athletes.read`). Esta es la proyección que sí puede pedir:
 * `staff_get_event_checkin_allowlist`.
 */
export function mapAllowlistToCheckinSources(allowlist, eventSlug) {
  const registrations = (allowlist?.registrations ?? []).map((entry) => ({
    id: entry.registrationId,
    athleteId: entry.registrationId,
    eventSlug,
    category: entry.category ?? null,
    division: entry.division ?? null,
    status: entry.status,
    // La lista del servidor ya filtró la afiliación antes de incluir esta fila.
    requiresMembership: false,
    checkedInAt: competitorCheckInCountsToday(entry.checkedInAt, entry.accessWindowKey)
      ? entry.checkedInAt
      : entry.checkedInLocally
        ? 'offline'
        : null,
  }))
  const athletes = (allowlist?.registrations ?? []).map((entry) => ({
    id: entry.registrationId,
    fullName: entry.athleteName,
    // La lista nueva trae solo los últimos cuatro: se muestran como ···1234.
    documentId: offlineDocumentLabel(entry),
  }))
  const tickets = (allowlist?.tickets ?? []).map((entry) => ({
    // Lista v2: sin token. La fila se identifica y se sincroniza por id; la
    // huella es su identidad en las marcas locales del teléfono.
    id: entry.ticketId ?? entry.qrToken ?? entry.qrHash ?? entry.ticketCode,
    eventSlug,
    qrToken: entry.qrToken ?? null,
    qrHash: entry.qrHash ?? null,
    ticketId: entry.ticketId ?? null,
    ticketCode: entry.ticketCode,
    attendeeName: entry.attendeeName,
    attendeeDni: offlineDocumentLabel(entry),
    ticketTypeId: entry.ticketTypeId,
    ticketTypeName: entry.ticketTypeName,
    ticketTypeDescription: entry.ticketTypeDescription ?? null,
    credentialLabel: entry.credentialLabel ?? null,
    credentialScopes: entry.credentialScopes ?? [],
    status: entry.status,
    checkedInAt: entry.checkedInAt ?? (entry.checkedInLocally ? 'offline' : null),
    validFrom: entry.validFrom ?? null,
    validUntil: entry.validUntil ?? null,
    validityMode: entry.validityMode ?? null,
    accessUsageMode: entry.accessUsageMode ?? null,
    accessWindowKey: entry.accessWindowKey ?? null,
  }))
  // Días del torneo (iguales para todo competidor del evento).
  return { athletes, registrations, tickets, doorWindow: allowlist?.competitorDoorWindow ?? null }
}

function serverAdmissionAt(value) {
  if (!value || value === 'offline') return null
  return value
}

/**
 * La lista del panel puede estar atrasada respecto de otro puesto.
 * La foto del servidor pisa solo el ingreso ya acreditado: no reabre a nadie
 * y no toma la marca local de "sin señal".
 */
export function applyServerAdmissions(rows = [], sources) {
  if (!sources) return rows
  const registrations = new Map()
  for (const entry of sources.registrations ?? []) {
    const at = serverAdmissionAt(entry.checkedInAt)
    if (at && entry.id) registrations.set(entry.id, at)
  }
  const tickets = new Map()
  for (const entry of sources.tickets ?? []) {
    const at = serverAdmissionAt(entry.checkedInAt)
    if (at && entry.qrToken) tickets.set(entry.qrToken, at)
  }
  if (registrations.size === 0 && tickets.size === 0) return rows

  let changed = false
  const next = rows.map((row) => {
    if (row.status === 'usada') return row
    const at = row.registrationId
      ? registrations.get(row.registrationId)
      : row.qrToken
        ? tickets.get(row.qrToken)
        : null
    if (!at) return row
    changed = true
    return { ...row, status: 'usada', checkedInAt: at }
  })
  return changed ? next : rows
}

const STATUS_ORDER = { pagada: 0, pendiente: 1, pendiente_pago: 1, confirmada: 1, usada: 2 }

export function buildCheckinRows({
  athletes = [],
  memberships = [],
  payments = [],
  registrations = [],
  tickets = [],
  eventSlug,
  ticketTypes = [],
}) {
  const athletesById = new Map(athletes.map((athlete) => [athlete.id, athlete]))
  const athleteRows = registrations
    .filter(
      (registration) =>
        registration.status !== 'cancelada' && belongsToEvent(registration, eventSlug),
    )
    .map((registration) => {
      const athlete = athletesById.get(registration.athleteId)
      return {
        id: `reg-${registration.id}`,
        registrationId: registration.id,
        athleteId: registration.athleteId,
        type: 'atleta',
        name: athlete?.fullName,
        document: athlete?.documentId,
        meta: [registration.category, registration.division].filter(Boolean).join(' · '),
        // La grilla dice cuándo levanta. El acceso al predio es los dos días.
        dayIndexes: 'all',
        schedule: registration.schedule ?? null,
        status: applyAthleteCheckinGate(registrationCheckinStatus(registration), registration, {
          memberships,
        }),
        checkedInAt: registration.checkedInAt,
        // La orden manual que traba el ingreso, si la hay. Sin esto la puerta
        // veía "sin habilitar" y no tenía con qué resolverlo: el efectivo que
        // se cobra ahí mismo obligaba a ir a Finanzas desde otro dispositivo.
        pendingOrder: findOpenManualOrderForRegistration(payments, registration),
      }
    })

  const ticketRows = tickets
    .filter((ticket) => belongsToEvent(ticket, eventSlug))
    .map((ticket) => ({
      id: `tkt-${ticket.id}`,
      ticketCode: ticket.ticketCode,
      qrToken: ticket.qrToken ?? null,
      qrHash: ticket.qrHash ?? null,
      ticketId: ticket.ticketId ?? null,
      type: 'espectador',
      name: ticket.attendeeName,
      document: ticket.attendeeDni,
      meta: ticket.ticketTypeName ?? ticket.ticketCode,
      ticketTypeDescription: ticket.ticketTypeDescription ?? null,
      credentialLabel: ticket.credentialLabel ?? null,
      credentialScopes: ticket.credentialScopes ?? [],
      orderId: ticket.orderId ?? ticket.order?.id ?? null,
      paymentProofPath: ticket.paymentProofPath ?? ticket.order?.paymentProofPath ?? null,
      dayIndexes: ticketDayIndexes(ticket, ticketTypes),
      status: ticket.checkedInAt ? 'usada' : ticket.status,
      checkedInAt: ticket.checkedInAt,
      addons: ticket.addons ?? [],
      validFrom: ticket.validFrom ?? null,
      validUntil: ticket.validUntil ?? null,
      validityMode: ticket.validityMode ?? null,
      // Sin esto el ingreso por fila quedaba como `once_total` en el teléfono:
      // la marca local y la cola no cruzaban con la clave por jornada de la
      // misma entrada, y una captura del QR pasaba de nuevo sin señal.
      accessUsageMode: ticket.accessUsageMode ?? null,
      accessWindowKey: ticket.accessWindowKey ?? null,
    }))

  return [...athleteRows, ...ticketRows].sort((left, right) => {
    const statusDifference = (STATUS_ORDER[left.status] ?? 1) - (STATUS_ORDER[right.status] ?? 1)
    if (statusDifference !== 0) return statusDifference
    return (left.name ?? '').localeCompare(right.name ?? '', 'es')
  })
}

function liftingDayLabel(row, eventDays) {
  if (typeof row.schedule?.dayIndex !== 'number') return ''
  const day = eventDays.find((item) => item.dayIndex === row.schedule.dayIndex)?.label
  return [day, row.schedule.sessionName].filter(Boolean).join(' · ')
}

export function formatCheckinRowDay(row, eventDays = [], t) {
  if (row.type === 'atleta') {
    const access = t('admin.checkin.bothDays')
    const lifting = liftingDayLabel(row, eventDays)
    return lifting ? `${access} · ${lifting}` : access
  }
  if (row.dayIndexes === 'all' || !eventDays.length) {
    return t('admin.checkin.bothDays')
  }
  const labels = row.dayIndexes
    .map((dayIndex) => eventDays.find((item) => item.dayIndex === dayIndex)?.label)
    .filter(Boolean)
  const dayLabel = labels.length ? labels.join(' · ') : '—'
  return row.schedule?.sessionName ? `${dayLabel} · ${row.schedule.sessionName}` : dayLabel
}

export function summarizeCheckinRows(rows = [], eventDays = []) {
  const count = (predicate) => rows.filter(predicate).length

  return {
    total: rows.length,
    ready: count(
      (row) => row.status === 'pagada' && (row.type === 'atleta' || ticketIsCurrentlyValid(row)),
    ),
    done: count((row) => row.status === 'usada'),
    pending: count((row) => isPendingRow(row)),
    upcoming: count((row) => isUpcomingRow(row)),
    cancelled: count((row) => row.status === 'cancelada'),
    unpaid: count((row) => row.status === 'pendiente_pago'),
    // Cuántos de los que no pueden ingresar se destraban cobrando en la puerta.
    toValidate: count((row) => Boolean(row.pendingOrder)),
    athletes: count((row) => row.type === 'atleta'),
    spectators: count((row) => row.type === 'espectador'),
    // Sin las canceladas: lo que de verdad está en la lista de la puerta.
    activeAthletes: count((row) => row.type === 'atleta' && row.status !== 'cancelada'),
    activeSpectators: count((row) => row.type === 'espectador' && row.status !== 'cancelada'),
    byDay: Object.fromEntries(
      eventDays.map((day) => [day.dayIndex, count((row) => matchesDay(row, day.dayIndex))]),
    ),
  }
}

/**
 * Control de entradas para la puerta. No mezcla atletas: seguridad tiene que
 * ver, sobre las entradas del evento, quién puede entrar, quién ya entró,
 * quién no pagó y quién está paga pero fuera de vigencia.
 */
export function summarizeTicketControl(rows = []) {
  const tickets = rows.filter((row) => row.type === 'espectador')
  const ready = tickets.filter(
    (row) => row.status === 'pagada' && ticketIsCurrentlyValid(row),
  ).length
  const inside = tickets.filter((row) => row.status === 'usada').length
  const unpaid = tickets.filter((row) => row.status === 'pendiente_pago').length
  const upcoming = tickets.filter((row) => isUpcomingRow(row)).length
  const cancelled = tickets.filter((row) => row.status === 'cancelada').length
  return {
    total: tickets.length,
    ready,
    inside,
    unpaid,
    upcoming,
    cancelled,
    blocked: tickets.length - ready - inside - unpaid - upcoming - cancelled,
  }
}

function digitsOnly(value) {
  return String(value ?? '').replace(/\D/g, '')
}

export function filterCheckinRows(
  rows = [],
  { query = '', type = 'all', day = 'all', status = 'all', credential = 'all' } = {},
) {
  const normalizedQuery = query.trim().toLocaleLowerCase('es')
  const queryDigits = digitsOnly(normalizedQuery)

  return rows.filter((row) => {
    const typeMatch = matchesType(row, type)
    const dayMatch = matchesDay(row, day)
    const statusMatch = matchesStatus(row, status)
    const credentialMatch = matchesCredential(row, credential)
    const documentDigits = digitsOnly(row.document)
    const queryMatch =
      !normalizedQuery ||
      row.name?.toLocaleLowerCase('es').includes(normalizedQuery) ||
      row.document?.toLocaleLowerCase('es').includes(normalizedQuery) ||
      (queryDigits.length >= 3 && documentDigits.includes(queryDigits)) ||
      row.ticketCode?.toLocaleLowerCase('es').includes(normalizedQuery) ||
      row.meta?.toLocaleLowerCase('es').includes(normalizedQuery) ||
      row.credentialLabel?.toLocaleLowerCase('es').includes(normalizedQuery)

    return typeMatch && dayMatch && statusMatch && credentialMatch && queryMatch
  })
}
