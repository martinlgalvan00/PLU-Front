/**
 * doorSheet.js — PLU ARG
 *
 * Planilla de puerta completa: TODOS los que pueden entrar al evento en una
 * sola tabla, para el plan de contingencia (docs/PLAN_B_PUERTA.md, Nivel 3).
 * Competidores (las inscripciones del padrón, `loadDoorRoster`) y cada entrada
 * (espectadores, entrenadores, cortesías), con su código de puerta XXX-XXX, la
 * referencia que acepta la digitalización en papel y los ingresos que ya hay.
 *
 * La referencia de cada fila es la misma que lee `POST /checkin/paper`
 * (server/modules/checkin/paperDigitization.js): `ticket_code` para una
 * entrada, `INS-` + los primeros 8 hex del id para una inscripción. Así el
 * mismo Excel, marcado a mano, vuelve a entrar por ese camino.
 *
 * Pocas consultas en lote, sin una por persona. Lo opcional (códigos de puerta
 * de atletas, días por tipo de entrada) sale vacío si la tabla no existe en la
 * base, en vez de dejar al responsable sin planilla.
 */
import { assertSupabaseResult } from '../../lib/supabaseRpc.js'
import { isMissingSchema, loadDoorRoster, selectAll, selectIn } from './doorRoster.js'

const TICKET_COLUMNS =
  'id, ticket_code, gate_code, attendee_name, attendee_dni, status, ticket_type_id, credential_label, credential_scopes, access_activated_at, order_id'

/** Misma forma que espera `parsePaperRef` para una inscripción. */
export function registrationPaperRef(registrationId) {
  const hex = String(registrationId ?? '').replaceAll('-', '').slice(0, 8)
  return /^[0-9a-f]{8}$/i.test(hex) ? `INS-${hex.toUpperCase()}` : ''
}

/** Lo que es entrada en calor no es la puerta: queda afuera de "ya ingresó". */
function isDoorCheckIn(checkIn) {
  return !String(checkIn?.access_window_key ?? '').startsWith('warmup:')
}

/**
 * Qué días abre una entrada, sin texto (el texto lo arma el panel, por idioma):
 * - `all`: todos los días del evento;
 * - `days`: sólo los días de su tipo (`ticket_type_days`);
 * - `one_day`: pase de 1 día a elección; `lockedAt` es el primer ingreso que
 *   lo trabó (o el día fijado desde una planilla);
 * - `window`: vigencia por horario (desde el pago, el primer escaneo o fija).
 */
function ticketAccess(type, dayIds, activatedAt) {
  const mode = type?.qr_validity_mode ?? 'event_days'
  if (mode === 'first_entry_day') return { mode: 'one_day', lockedAt: activatedAt ?? null }
  if (mode !== 'event_days') return { mode: 'window' }
  return dayIds.length > 0 ? { mode: 'days', dayIds } : { mode: 'all' }
}

function byName(a, b) {
  const nameA = a.name.trim()
  const nameB = b.name.trim()
  // Sin nombre al final: no tienen letra en la que buscarlos.
  if (!nameA !== !nameB) return nameA ? -1 : 1
  return (
    nameA.localeCompare(nameB, 'es', { sensitivity: 'base' }) ||
    a.ref.localeCompare(b.ref, 'es', { numeric: true })
  )
}

/**
 * Une competidores y entradas en filas ordenadas por nombre tal como figura
 * (el Plan B parte la fila por la primera letra). Pura: es lo que se testea
 * sin base.
 */
export function assembleDoorSheet({
  roster = [],
  tickets = [],
  ticketTypes = [],
  ticketTypeDays = [],
  checkIns = [],
  athleteGateCodes = [],
  buyerNames = new Map(),
}) {
  const typeById = new Map(ticketTypes.map((type) => [type.id, type]))
  const daysByType = new Map()
  for (const link of ticketTypeDays) {
    const list = daysByType.get(link.ticket_type_id) ?? []
    list.push(link.event_day_id)
    daysByType.set(link.ticket_type_id, list)
  }
  const gateCodeByAthlete = new Map(athleteGateCodes.map((row) => [row.athlete_id, row.gate_code]))
  const entriesByTicket = new Map()
  const entriesByRegistration = new Map()
  for (const checkIn of checkIns) {
    if (!isDoorCheckIn(checkIn)) continue
    const entry = { at: checkIn.scanned_at ?? null, gate: checkIn.gate ?? '' }
    const [map, key] = checkIn.ticket_id
      ? [entriesByTicket, checkIn.ticket_id]
      : [entriesByRegistration, checkIn.registration_id]
    if (!key) continue
    const list = map.get(key) ?? []
    list.push(entry)
    map.set(key, list)
  }
  const sortEntries = (list = []) =>
    [...list].sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')))

  const competitors = roster.map((row) => ({
    kind: 'registration',
    ref: registrationPaperRef(row.registrationId),
    name: row.fullName ?? '',
    documentId: row.documentId ?? '',
    typeName: null,
    status: row.status ?? null,
    gateCode: row.athleteId ? (gateCodeByAthlete.get(row.athleteId) ?? '') : '',
    ticketCode: '',
    // La credencial del competidor abre la puerta todos los días del torneo;
    // el día en que compite va aparte, como dato.
    access: { mode: 'all' },
    competesDay: row.day ?? null,
    checkIns: sortEntries(entriesByRegistration.get(row.registrationId)),
  }))

  const attendees = tickets.map((ticket) => {
    const type = typeById.get(ticket.ticket_type_id) ?? null
    return {
      kind: 'ticket',
      ref: ticket.ticket_code ?? '',
      name: ticket.attendee_name || buyerNames.get(ticket.order_id) || '',
      documentId: ticket.attendee_dni ?? '',
      typeName: type?.name || ticket.credential_label || '',
      status: ticket.status ?? null,
      gateCode: ticket.gate_code ?? '',
      ticketCode: ticket.ticket_code ?? '',
      // Qué puertas abre (para la lista del puesto, filtrada por zona).
      credentialScopes: Array.isArray(ticket.credential_scopes) ? ticket.credential_scopes : null,
      access: ticketAccess(type, daysByType.get(ticket.ticket_type_id) ?? [], ticket.access_activated_at),
      competesDay: null,
      checkIns: sortEntries(entriesByTicket.get(ticket.id)),
    }
  })

  return [...competitors, ...attendees].sort(byName)
}

/** Lectura opcional: si la tabla o la columna no están en esta base, vacío. */
async function optionalIn(client, table, columns, ids, message, column) {
  if (ids.length === 0) return []
  const { rows, error } = await selectIn(client, table, columns, ids, message, column)
  if (!error) return rows
  if (isMissingSchema(error)) return []
  return assertSupabaseResult({ error }, message)
}

/** Lee la planilla completa de un evento: competidores no cancelados y entradas no canceladas. */
export async function loadDoorSheet(client, eventSlug) {
  const roster = await loadDoorRoster(client, eventSlug)
  const { eventId } = roster

  const [tickets, ticketTypes, checkIns] = await Promise.all([
    selectAll(
      () =>
        client
          .from('tickets')
          .select(TICKET_COLUMNS)
          .eq('event_id', eventId)
          .neq('status', 'cancelada')
          .order('id'),
      'No se pudieron leer las entradas.',
    ),
    selectAll(
      () => client.from('ticket_types').select('id, name, qr_validity_mode').eq('event_id', eventId).order('id'),
      'No se pudieron leer los tipos de entrada.',
    ),
    selectAll(
      () =>
        client
          .from('check_ins')
          .select('ticket_id, registration_id, scanned_at, gate, access_window_key')
          .eq('event_id', eventId)
          .order('scanned_at'),
      'No se pudieron leer los ingresos.',
    ),
  ])

  const typeIds = ticketTypes.map((type) => type.id)
  const athleteIds = [...new Set(roster.rows.map((row) => row.athleteId).filter(Boolean))]
  const orderIds = [
    ...new Set(tickets.filter((ticket) => !ticket.attendee_name).map((ticket) => ticket.order_id).filter(Boolean)),
  ]
  const [ticketTypeDays, athleteGateCodes, orders] = await Promise.all([
    optionalIn(
      client,
      'ticket_type_days',
      'ticket_type_id, event_day_id',
      typeIds,
      'No se pudieron leer los días de cada entrada.',
      'ticket_type_id',
    ),
    optionalIn(
      client,
      'athlete_gate_codes',
      'athlete_id, gate_code',
      athleteIds,
      'No se pudieron leer los códigos de puerta.',
      'athlete_id',
    ),
    optionalIn(client, 'ticket_orders', 'id, buyer_name', orderIds, 'No se pudieron leer las órdenes.'),
  ])

  const rows = assembleDoorSheet({
    roster: roster.rows,
    tickets,
    ticketTypes,
    ticketTypeDays,
    checkIns,
    athleteGateCodes,
    buyerNames: new Map(orders.map((order) => [order.id, order.buyer_name])),
  })

  return {
    eventId,
    event: roster.event,
    days: (roster.days ?? []).map((day) => ({
      id: day.id,
      index: day.day_index,
      label: day.label ?? '',
      date: day.date ?? null,
    })),
    rows,
    counts: { registrations: roster.rows.length, tickets: tickets.length },
  }
}
