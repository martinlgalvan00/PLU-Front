/**
 * doorRoster.js — PLU ARG
 *
 * Padrón de competidores para seguridad: quién compite, con DNI, nacimiento,
 * entrenador y en qué día/ronda/plataforma. Es lo mismo que la puerta ve al
 * escanear un QR, pero entero y ordenado por cronograma, para imprimir o
 * llevar en planilla si falla la señal o la cámara.
 *
 * Se arma con pocas consultas en lote (sin una por atleta): inscripciones,
 * atletas, días, rondas y entrenadores validados. Las columnas de entrenador
 * son opcionales: sin la migración 20271204100000 el padrón sale igual, sin
 * ese dato.
 */
import { HttpError } from '../../lib/errors.js'
import {
  assertSupabaseResult,
  isMissingRelation,
  isMissingSchemaColumn,
} from '../../lib/supabaseRpc.js'

const PAGE = 1000
const IN_CHUNK = 150
const ATHLETE_COLUMNS = 'id, full_name, document_id, birth_date, sex'
const COACH_COLUMNS = 'coach_athlete_id, coach_name, coach_self_coached'

export function isMissingSchema(error) {
  return (
    Boolean(error) &&
    (isMissingRelation(error) || isMissingSchemaColumn(error) || error.code === '42P01')
  )
}

/** Todas las filas de una consulta, de a PAGE (PostgREST corta en 1000). */
export async function selectAll(buildQuery, message) {
  const rows = []
  for (let from = 0; ; from += PAGE) {
    const page =
      assertSupabaseResult(await buildQuery().range(from, from + PAGE - 1), message) ?? []
    rows.push(...page)
    if (page.length < PAGE) return rows
  }
}

/** `.in()` partido en tandas: 250 UUIDs juntos arman una URL demasiado larga. */
export async function selectIn(client, table, columns, ids, message, column = 'id') {
  const rows = []
  for (let index = 0; index < ids.length; index += IN_CHUNK) {
    const chunk = ids.slice(index, index + IN_CHUNK)
    const result = await client.from(table).select(columns).in(column, chunk)
    if (result.error) return { rows, error: result.error }
    rows.push(...assertSupabaseResult(result, message))
  }
  return { rows, error: null }
}

async function loadAthletes(client, ids) {
  const message = 'No se pudieron leer los atletas.'
  const withCoach = await selectIn(
    client,
    'athletes',
    `${ATHLETE_COLUMNS}, ${COACH_COLUMNS}`,
    ids,
    message,
  )
  if (!withCoach.error) return withCoach.rows
  if (!isMissingSchema(withCoach.error)) assertSupabaseResult({ error: withCoach.error }, message)
  const plain = await selectIn(client, 'athletes', ATHLETE_COLUMNS, ids, message)
  if (plain.error) assertSupabaseResult({ error: plain.error }, message)
  return plain.rows
}

async function loadCoachLinks(client, eventId) {
  const result = await client
    .from('event_registration_coaches')
    .select('registration_id, coach_athlete_id')
    .eq('event_id', eventId)
  if (isMissingSchema(result.error)) return []
  return assertSupabaseResult(result, 'No se pudieron leer los entrenadores.') ?? []
}

function sessionOrder(a, b) {
  const startA = a?.starts_at ? Date.parse(a.starts_at) : Infinity
  const startB = b?.starts_at ? Date.parse(b.starts_at) : Infinity
  if (startA !== startB) return startA - startB
  const sortA = Number(a?.sort_order ?? 0)
  const sortB = Number(b?.sort_order ?? 0)
  if (sortA !== sortB) return sortA - sortB
  return String(a?.name ?? '').localeCompare(String(b?.name ?? ''), 'es', { numeric: true })
}

/**
 * Une las piezas en filas ordenadas por cronograma: día, hora y orden de la
 * ronda, plataforma, nombre. Sin día asignado van al final. Pura: es lo que
 * se testea sin base.
 */
export function assembleDoorRoster({
  registrations = [],
  athletes = [],
  days = [],
  sessions = [],
  coachLinks = [],
  coachNames = new Map(),
}) {
  const athleteById = new Map(athletes.map((athlete) => [athlete.id, athlete]))
  const dayById = new Map(days.map((day) => [day.id, day]))
  const sessionById = new Map(sessions.map((session) => [session.id, session]))
  const validatedByRegistration = new Map()
  for (const link of coachLinks) {
    const name = coachNames.get(link.coach_athlete_id)
    if (!name) continue
    const list = validatedByRegistration.get(link.registration_id) ?? []
    if (!list.includes(name)) list.push(name)
    validatedByRegistration.set(link.registration_id, list)
  }

  const rows = registrations.map((registration) => {
    const athlete = athleteById.get(registration.athlete_id) ?? {}
    const day = dayById.get(registration.event_day_id) ?? null
    const session = sessionById.get(registration.event_session_id) ?? null
    const declared = athlete.coach_athlete_id
      ? (coachNames.get(athlete.coach_athlete_id) ?? null)
      : (athlete.coach_name ?? null)
    return {
      registrationId: registration.id,
      athleteId: registration.athlete_id ?? null,
      fullName: athlete.full_name ?? '',
      documentId: athlete.document_id ?? '',
      birthDate: athlete.birth_date ?? null,
      sex: athlete.sex ?? null,
      division: registration.division ?? '',
      category: registration.category ?? '',
      status: registration.status,
      day: day ? { index: day.day_index, label: day.label ?? '', date: day.date ?? null } : null,
      session: session
        ? {
            name: session.name ?? '',
            platform: session.platform ?? '',
            startsAt: session.starts_at ?? null,
            weighInAt: session.weigh_in_at ?? null,
          }
        : null,
      coaches: {
        validated: validatedByRegistration.get(registration.id) ?? [],
        declared,
        selfCoached: Boolean(athlete.coach_self_coached),
      },
      _session: session,
    }
  })

  rows.sort((a, b) => {
    const dayA = a.day ? a.day.index : Infinity
    const dayB = b.day ? b.day.index : Infinity
    if (dayA !== dayB) return dayA - dayB
    if (Boolean(a._session) !== Boolean(b._session)) return a._session ? -1 : 1
    const bySession = a._session && b._session ? sessionOrder(a._session, b._session) : 0
    if (bySession !== 0) return bySession
    return a.fullName.localeCompare(b.fullName, 'es')
  })
  return rows.map(({ _session: _ignored, ...row }) => row)
}

/** Lee el padrón de un evento (inscripciones no canceladas). */
export async function loadDoorRoster(client, eventSlug) {
  const event = assertSupabaseResult(
    await client
      .from('events')
      .select('id, slug, title, starts_at')
      .eq('slug', eventSlug)
      .maybeSingle(),
    'No se pudo leer el evento.',
  )
  if (!event) throw new HttpError(404, 'Evento no encontrado.')

  const [registrations, days, sessions, coachLinks] = await Promise.all([
    selectAll(
      () =>
        client
          .from('event_registrations')
          .select('id, athlete_id, status, division, category, event_day_id, event_session_id')
          .eq('event_id', event.id)
          .neq('status', 'cancelada')
          .order('id'),
      'No se pudieron leer las inscripciones.',
    ),
    selectAll(
      () =>
        client
          .from('event_days')
          .select('id, day_index, label, date')
          .eq('event_id', event.id)
          .order('day_index'),
      'No se pudieron leer los días del evento.',
    ),
    selectAll(
      () =>
        client
          .from('event_sessions')
          .select('id, name, platform, starts_at, weigh_in_at, sort_order')
          .eq('event_id', event.id)
          .order('id'),
      'No se pudieron leer las rondas.',
    ),
    loadCoachLinks(client, event.id),
  ])

  const athleteIds = [...new Set(registrations.map((row) => row.athlete_id).filter(Boolean))]
  const athletes = athleteIds.length > 0 ? await loadAthletes(client, athleteIds) : []

  // Nombres de entrenadores: muchos ya están en el lote (entrenan y compiten).
  const coachNames = new Map(athletes.map((athlete) => [athlete.id, athlete.full_name]))
  const missingCoachIds = [
    ...new Set(
      [
        ...coachLinks.map((link) => link.coach_athlete_id),
        ...athletes.map((athlete) => athlete.coach_athlete_id),
      ]
        .filter(Boolean)
        .filter((id) => !coachNames.has(id)),
    ),
  ]
  if (missingCoachIds.length > 0) {
    const { rows, error } = await selectIn(
      client,
      'athletes',
      'id, full_name',
      missingCoachIds,
      'No se pudieron leer los entrenadores.',
    )
    if (error) assertSupabaseResult({ error }, 'No se pudieron leer los entrenadores.')
    for (const person of rows) coachNames.set(person.id, person.full_name)
  }

  return {
    eventId: event.id,
    event: { slug: event.slug, title: event.title, startsAt: event.starts_at },
    // Para la planilla de puerta completa (doorSheet.js), que nombra los días
    // de cada entrada. La ruta del padrón no los devuelve.
    days,
    rows: assembleDoorRoster({ registrations, athletes, days, sessions, coachLinks, coachNames }),
  }
}
