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
import { tidyPersonName } from '../lib/format.js'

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

/** Vigencia de una entrada paga; `null` si la fila no es una entrada paga. */
function paidTicketValidity(row, now) {
  if (row?.type !== 'espectador' || row.status !== 'pagada') return null
  return ticketValidityStatus(row, now)
}

/**
 * Estado de puerta de una fila, con el mismo vocabulario que los filtros:
 * `done` (ingresó), `ready` (habilitado), `upcoming` (paga, vale otro día más
 * adelante), `unpaid` (sin pagar), `expired` (paga, ya venció) o `blocked`
 * (sin habilitar). La fila lo muestra así en vez del estado de pago, que
 * decía "Pagada" al lado de un filtro que dice "Habilitados".
 *
 * Decisión del usuario (11/12, víspera del Pitbull): la entrada paga que vale
 * desde un día más adelante también es `ready` ("Habilitado"), no un estado
 * aparte. Desde qué día vale lo dicen `checkinRowStartsOn` (debajo del botón,
 * que sigue deshabilitado hasta esa hora) y el rótulo del PDF/Excel
 * ("Habilitado · desde dom 13/12"). El escaneo lo sigue decidiendo el
 * servidor con la vigencia real. `upcoming` queda sin uso.
 */
export function checkinRowDoorState(row, now = new Date()) {
  if (row?.status === 'usada') return 'done'
  if (isReadyRow(row, now)) return 'ready'
  const validity = paidTicketValidity(row, now)
  if (validity === TICKET_VALIDITY_STATUS.UPCOMING) return 'ready'
  if (row?.status === 'pendiente_pago') return 'unpaid'
  if (validity === TICKET_VALIDITY_STATUS.EXPIRED) return 'expired'
  return 'blocked'
}

const DOOR_DAY_FORMATS = new Map()

/**
 * Día de la semana, día y mes en la hora del evento: "sáb 12/12" ("Sat 12/12").
 * Armado por partes: el separador y el punto de "sáb." cambian según el motor.
 */
export function formatDoorDayShort(value, locale = 'es') {
  const date = new Date(value ?? '')
  if (Number.isNaN(date.getTime())) return ''
  const key = locale === 'en' ? 'en' : 'es'
  if (!DOOR_DAY_FORMATS.has(key)) {
    DOOR_DAY_FORMATS.set(
      key,
      new Intl.DateTimeFormat(key === 'en' ? 'en-US' : 'es-AR', {
        timeZone: 'America/Argentina/Buenos_Aires',
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
      }),
    )
  }
  const parts = Object.fromEntries(
    DOOR_DAY_FORMATS.get(key)
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  )
  const weekday = String(parts.weekday ?? '').replace(/\.$/, '')
  return `${weekday} ${parts.day}/${parts.month}`
}

/**
 * Rótulo del estado de puerta. Una entrada que vale otro día dice desde
 * cuándo ("Desde sáb 12/12"): en el listado bajado la noche anterior se lee
 * igual de bien que en la app, sin depender de qué día se generó, y el día
 * de la semana es lo que Seguridad compara en la puerta.
 */
export function checkinRowDoorLabel(row, t, { now = new Date(), state, locale = 'es' } = {}) {
  const doorState = state ?? checkinRowDoorState(row, now)
  if (doorState === 'ready' || doorState === 'upcoming') {
    const date = checkinRowStartsOn(row, { now, locale })
    if (date) return t('admin.checkinApp.rowStateFrom', { date })
  }
  return t(`admin.checkinApp.rowState.${doorState}`)
}

/**
 * Desde qué día vale una entrada paga que todavía no empezó ("sáb 12/12"), o
 * null: dice "Habilitado", pero el sábado nadie tiene que dejar pasar a mano
 * una del domingo.
 */
export function checkinRowStartsOn(row, { now = new Date(), locale = 'es' } = {}) {
  if (paidTicketValidity(row, now) !== TICKET_VALIDITY_STATUS.UPCOMING) return null
  return formatDoorDayShort(row?.validFrom, locale) || null
}

/** Estados que hoy no pasan por la puerta y no se resuelven esperando. */
const CLOSED_DOOR_STATES = new Set(['unpaid', 'expired', 'blocked'])

function matchesStatus(row, status) {
  if (status === 'all') return true
  // Subconjunto de "sin habilitar": los que la puerta puede resolver cobrando.
  if (status === 'to_validate') return Boolean(row.pendingOrder)
  const state = checkinRowDoorState(row)
  if (status === 'blocked') return state === 'expired' || state === 'blocked'
  if (status === 'pending') return CLOSED_DOOR_STATES.has(state)
  return state === status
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
    fullName: tidyPersonName(entry.athleteName),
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
    // Cuándo se compró (lo agrega el servidor): "Últimas vendidas" en Seguridad.
    createdAt: entry.createdAt ?? null,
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
    // Una entrada cancelada (la orden venció sin pagarse o se anuló) no es
    // una entrada comprada: en la puerta sólo sumaba al rojo de "no pueden
    // entrar". Si alguien la muestra, el escaneo la sigue rechazando.
    .filter((ticket) => ticket.status !== 'cancelada' && belongsToEvent(ticket, eventSlug))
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
      // El juego y el tipo: en la puerta general el ENTRENADOR entra con el
      // Espectador de su juego (20280130).
      bundleId: ticket.bundleId ?? null,
      ticketTypeId: ticket.ticketTypeId ?? null,
      purchasedAt: ticket.createdAt ?? null,
      orderId: ticket.orderId ?? ticket.order?.id ?? null,
      // De la compra (solo en la lista del staff): buscar por quien compró y
      // abrir esa compra en «Aprobar QRs» para habilitarla o reenviar el QR.
      orderReference: ticket.order?.reference ?? null,
      buyerName: ticket.order?.buyerName ?? null,
      buyerEmail: ticket.order?.buyerEmail ?? null,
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

export function summarizeCheckinRows(rows = [], eventDays = [], now = new Date()) {
  const count = (predicate) => rows.filter(predicate).length
  const states = rows.map((row) => checkinRowDoorState(row, now))
  const countState = (predicate) => states.filter(predicate).length

  return {
    total: rows.length,
    ready: countState((state) => state === 'ready'),
    done: countState((state) => state === 'done'),
    // Pagas que valen otro día: no son "sin habilitar", son "todavía no".
    upcoming: countState((state) => state === 'upcoming'),
    pending: countState((state) => CLOSED_DOOR_STATES.has(state)),
    unpaid: countState((state) => state === 'unpaid'),
    // Cuántos de los que no pueden ingresar se destraban cobrando en la puerta.
    toValidate: count((row) => Boolean(row.pendingOrder)),
    athletes: count((row) => row.type === 'atleta'),
    spectators: count((row) => row.type === 'espectador'),
    byDay: Object.fromEntries(
      eventDays.map((day) => [day.dayIndex, count((row) => matchesDay(row, day.dayIndex))]),
    ),
  }
}

/**
 * Control de entradas para la puerta. No mezcla atletas: seguridad tiene que
 * ver, sobre las entradas del evento, quién puede entrar, quién ya entró,
 * quién no pagó, cuáles valen otro día y cuáles no pueden entrar (vencidas o
 * sin habilitar).
 */
export function summarizeTicketControl(rows = [], now = new Date()) {
  const totals = { total: 0, ready: 0, inside: 0, upcoming: 0, unpaid: 0, blocked: 0 }
  for (const row of rows) {
    if (row.type !== 'espectador') continue
    totals.total += 1
    const state = checkinRowDoorState(row, now)
    if (state === 'done') totals.inside += 1
    else if (state === 'ready') totals.ready += 1
    else if (state === 'upcoming') totals.upcoming += 1
    else if (state === 'unpaid') totals.unpaid += 1
    else totals.blocked += 1
  }
  return totals
}

function digitsOnly(value) {
  return String(value ?? '').replace(/\D/g, '')
}

function purchasedTime(row) {
  const time = Date.parse(row?.purchasedAt ?? '')
  return Number.isNaN(time) ? null : time
}

/**
 * Orden de la lista. `name` deja el A–Z de siempre (se busca por nombre);
 * `recent` pone primero las últimas entradas vendidas. Las filas sin fecha de
 * compra (atletas, o una lista vieja guardada en el teléfono) van al final,
 * en su orden alfabético.
 */
export function sortCheckinRows(rows = [], order = 'name') {
  if (order !== 'recent') return rows
  return rows
    .map((row, index) => ({ row, index, time: purchasedTime(row) }))
    .sort((left, right) => {
      if (left.time === null && right.time === null) return left.index - right.index
      if (left.time === null) return 1
      if (right.time === null) return -1
      return right.time - left.time || left.index - right.index
    })
    .map(({ row }) => row)
}

/** Minúscula y sin acentos: en la puerta nadie tipea «Núñez». */
function foldSearchText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es')
}

/**
 * Dígitos del DNI dentro del de la fila. Sin sufijos: la lista sin señal
 * guarda sólo `···1234` y un DNI entero que termine igual puede ser de otra
 * persona; el DNI completo se busca exacto en «Código», contra la huella.
 */
function matchesDocumentDigits(document, queryDigits) {
  return queryDigits.length >= 3 && digitsOnly(document).includes(queryDigits)
}

export function filterCheckinRows(
  rows = [],
  { query = '', type = 'all', day = 'all', status = 'all', credential = 'all' } = {},
) {
  const folded = foldSearchText(query).trim()
  // Un DNI con puntos o espacios es un solo dato, no varias palabras.
  const onlyDocument = folded !== '' && /^[\d\s.-]+$/.test(folded)
  const queryDigits = onlyDocument ? digitsOnly(folded) : ''
  // Cada palabra tiene que estar, en cualquier orden: «chiappa jonatan».
  const words = onlyDocument ? [] : folded.split(/\s+/).filter(Boolean)

  return rows.filter((row) => {
    if (!matchesType(row, type) || !matchesDay(row, day) || !matchesStatus(row, status)) {
      return false
    }
    if (!matchesCredential(row, credential)) return false
    if (!folded) return true
    const haystack = foldSearchText(
      [row.name, row.document, row.ticketCode, row.meta, row.credentialLabel, row.buyerName, row.buyerEmail]
        .filter(Boolean)
        .join(' '),
    )
    // Sólo números puede ser el DNI o un pedazo del código de entrada.
    if (onlyDocument) {
      return matchesDocumentDigits(row.document, queryDigits) || haystack.includes(folded)
    }
    return words.every(
      (word) => haystack.includes(word) || matchesDocumentDigits(row.document, digitsOnly(word)),
    )
  })
}
