/**
 * Lee, con el cliente de solo lectura, todo lo que la auditoría de
 * credenciales necesita de un evento. PostgREST corta en 1000 filas: todo lo
 * que puede ser largo se pagina.
 */

const PAGE = 1000
const IN_CHUNK = 150

function assertRead(result, what) {
  if (result.error)
    throw new Error(`No se pudo leer ${what}: ${result.error.message ?? result.error}`)
  return result.data
}

async function readAll(build, what) {
  const rows = []
  for (let from = 0; ; from += PAGE) {
    const page = assertRead(await build().range(from, from + PAGE - 1), what) ?? []
    rows.push(...page)
    if (page.length < PAGE) return rows
  }
}

async function readIn(client, table, columns, column, values, what, extra = (query) => query) {
  const rows = []
  const unique = [...new Set(values.filter(Boolean))]
  for (let index = 0; index < unique.length; index += IN_CHUNK) {
    const chunk = unique.slice(index, index + IN_CHUNK)
    rows.push(
      ...(assertRead(await extra(client.from(table).select(columns).in(column, chunk)), what) ??
        []),
    )
  }
  return rows
}

export async function loadEventSnapshot(client, eventSlug) {
  const event = assertRead(
    await client
      .from('events')
      .select('id, slug, title, ends_at, ticket_reveal_lead_minutes')
      .eq('slug', eventSlug)
      .maybeSingle(),
    'el evento',
  )
  if (!event) throw new Error(`No existe el evento "${eventSlug}".`)

  const days = (
    assertRead(
      await client
        .from('event_days')
        .select('date, day_index')
        .eq('event_id', event.id)
        .order('day_index'),
      'las jornadas',
    ) ?? []
  )
    .map((day) => day.date)
    .filter(Boolean)

  const allowlist = assertRead(
    await client.rpc('staff_get_event_checkin_allowlist', { p_event_slug: eventSlug }),
    'la lista del puesto',
  )

  const tickets = await readAll(
    () =>
      client
        .from('tickets')
        .select(
          'id, event_id, order_id, ticket_code, qr_token, gate_code, attendee_dni, status, created_at, credential_generation',
        )
        .eq('event_id', event.id)
        .order('id'),
    'las entradas',
  )
  const orders = await readAll(
    () =>
      client
        .from('ticket_orders')
        .select('id, reference, status, buyer_email, provider')
        .eq('event_id', event.id)
        .order('id'),
    'las compras',
  )
  const mails = await readIn(
    client,
    'transactional_email_logs',
    'entity_id, status, created_at',
    'entity_id',
    orders.map((order) => order.id),
    'los mails de las compras',
    (query) => query.eq('entity_type', 'ticket_order').eq('template_key', 'ticket_confirmation'),
  )
  const registrations = await readAll(
    () =>
      client
        .from('event_registrations')
        .select('id, athlete_id, status')
        .eq('event_id', event.id)
        .order('id'),
    'las inscripciones',
  )
  const athleteIds = registrations.map((registration) => registration.athlete_id)
  const athletes = await readIn(
    client,
    'athletes',
    'id, document_id, email, status, credential_token',
    'id',
    athleteIds,
    'los atletas',
  )
  const athleteCodes = await readIn(
    client,
    'athlete_gate_codes',
    'athlete_id, gate_code',
    'athlete_id',
    athleteIds,
    'los códigos de los atletas',
  )
  // Para detectar un XXX-XXX de un atleta que choque con una entrada de este
  // evento, también los códigos de atletas de otros eventos con ese valor.
  const crossCodes = await readIn(
    client,
    'athlete_gate_codes',
    'athlete_id, gate_code',
    'gate_code',
    tickets.map((ticket) => ticket.gate_code),
    'los códigos de puerta cruzados',
  )
  const knownAthletes = new Set(athleteCodes.map((row) => row.athlete_id))

  let doorWindow = null
  const firstRegistration = allowlist?.registrations?.[0]?.registrationId
  if (firstRegistration) {
    const result = await client.rpc('staff_registration_door_window', {
      p_registration_id: firstRegistration,
    })
    doorWindow = result.error ? null : (result.data ?? null)
  }

  return {
    event,
    days,
    allowlist,
    tickets,
    orders,
    mails,
    registrations,
    athletes,
    athleteCodes: [
      ...athleteCodes,
      ...crossCodes.filter((row) => !knownAthletes.has(row.athlete_id)),
    ],
    doorWindow,
  }
}
