import { assertSupabaseResult } from '../../lib/supabaseRpc.js'

/**
 * Lee las tablas del «Tablero en Excel» de un evento (ver `docs/EXPORTS.md`).
 *
 * Solo lectura y sin función SQL propia: no hace falta ninguna migración. Cada
 * tabla se pagina de a 1 000 filas hasta un tope; si alguna lo alcanza, la
 * respuesta lo dice (`truncated`) y el panel lo avisa. No trae datos de
 * contacto (mail, teléfono, DNI): el libro no los usa.
 */

const PAGE = 1000
export const DASHBOARD_ROW_CAP = 20000
const ATHLETE_CHUNK = 150

/**
 * Pagina por clave (`id > último`), no por desplazamiento: durante el evento
 * entran escaneos y entradas nuevas con ids al azar, y con `range()` una fila
 * insertada antes del corte corre todo una posición (se repite o se pierde una).
 * Sin `key` (tablas chicas sin id, como `ticket_type_days`) se ordena por
 * `order` completo y se pagina por desplazamiento.
 */
async function selectAll(client, table, columns, filter, { key = 'id', order = [key] } = {}) {
  const rows = []
  let last = null
  for (let from = 0; from < DASHBOARD_ROW_CAP; from += PAGE) {
    let query = filter(client.from(table).select(columns))
    if (key && last !== null) query = query.gt(key, last)
    for (const column of order) query = query.order(column, { ascending: true })
    query = key ? query.limit(PAGE) : query.range(from, from + PAGE - 1)
    const data = assertSupabaseResult(await query, 'No se pudo leer el tablero del evento.') ?? []
    rows.push(...data)
    if (data.length < PAGE) return { rows, truncated: false }
    if (key) last = data[data.length - 1][key]
  }
  return { rows, truncated: true }
}

/**
 * @returns {Promise<null | { raw: object, truncated: boolean }>} null si el evento no existe.
 */
export async function loadEventDashboardData(client, slug) {
  const eventResult = await client
    .from('events')
    .select('id, slug, title, starts_at, ends_at')
    .eq('slug', slug)
    .maybeSingle()
  const event = assertSupabaseResult(eventResult, 'No se pudo leer el evento.')
  if (!event) return null

  const byEvent = (query) => query.eq('event_id', event.id)
  const [days, ticketTypes, tickets, orders, checkIns, registrations, sessions] = await Promise.all([
    selectAll(client, 'event_days', 'id, day_index, label, date', byEvent),
    selectAll(client, 'ticket_types', 'id, name', byEvent),
    selectAll(
      client,
      'tickets',
      'id, ticket_code, order_id, attendee_name, ticket_type_id, chosen_event_day_id, status, unit_price, bundle_id, is_primary_credential, created_at',
      byEvent,
    ),
    selectAll(
      client,
      'ticket_orders',
      'id, reference, buyer_name, created_at, approved_at, manual_payment_channel, provider, status, amount, currency',
      byEvent,
    ),
    selectAll(
      client,
      'check_ins',
      'id, ticket_id, registration_id, attendee_kind, gate, scanned_at, scanned_by_label, access_window_key',
      byEvent,
    ),
    selectAll(
      client,
      'event_registrations',
      'id, athlete_id, division, category, official_weight_class, declared_weight_class, status, event_day_id, event_session_id, is_first_meet, weigh_in_bodyweight_kg',
      byEvent,
    ),
    selectAll(client, 'event_sessions', 'id, name, sort_order', byEvent),
  ])

  const typeIds = ticketTypes.rows.map((type) => type.id)
  const ticketTypeDays = typeIds.length
    ? await selectAll(
        client,
        'ticket_type_days',
        'ticket_type_id, event_day_id',
        (query) => query.in('ticket_type_id', typeIds),
        { key: null, order: ['ticket_type_id', 'event_day_id'] },
      )
    : { rows: [], truncated: false }

  const athleteIds = [...new Set(registrations.rows.map((row) => row.athlete_id).filter(Boolean))]
  const athletes = []
  for (let i = 0; i < athleteIds.length; i += ATHLETE_CHUNK) {
    const chunk = athleteIds.slice(i, i + ATHLETE_CHUNK)
    const result = await client
      .from('athletes')
      .select('id, full_name, sex, gym, province, is_first_meet')
      .in('id', chunk)
    athletes.push(...(assertSupabaseResult(result, 'No se pudo leer el tablero del evento.') ?? []))
  }

  const parts = [days, ticketTypes, tickets, orders, checkIns, registrations, sessions, ticketTypeDays]
  return {
    raw: {
      event,
      days: days.rows,
      ticketTypes: ticketTypes.rows,
      ticketTypeDays: ticketTypeDays.rows,
      tickets: tickets.rows,
      orders: orders.rows,
      checkIns: checkIns.rows,
      registrations: registrations.rows,
      athletes,
      sessions: sessions.rows,
    },
    truncated: parts.some((part) => part.truncated),
  }
}
