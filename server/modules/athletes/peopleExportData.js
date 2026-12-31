import { ageOnDate } from '../../../shared/ageDivision.js'
import { membershipShirtStatus } from '../../../shared/membershipShirt.js'
import {
  eventGroupSlug,
  isEventGroup,
  peopleField,
  PEOPLE_NAME_FIELD,
} from '../../../shared/peopleExport.js'
import { HttpError } from '../../lib/errors.js'
import { PRIMARY_ORGANIZATION_ID } from '../../lib/organizations.js'
import { assertSupabaseResult } from '../../lib/supabaseRpc.js'
import { argentinaDate, fetchAllRows } from '../finance/ledgerReport.js'
import {
  createMembershipShirtRepository,
  membershipShirtsUnavailable,
} from './membershipShirtRepository.js'

/**
 * Lectura del exportador a medida (`shared/peopleExport.js`): una fila por
 * persona con los campos pedidos y nada más. No cuentan como inscriptos los
 * borradores ni las inscripciones canceladas.
 */
const NOT_REGISTERED = '(borrador,cancelada)'
const MEMBERSHIP_PRIORITY = [
  'activa',
  'programada',
  'pendiente_pago',
  'vencida',
  'cancelada',
  'reembolsada',
]
const ATHLETE_COLUMNS = `id, full_name, document_id, birth_date, sex, email, phone,
  instagram_handle, country, province, city, street_address, emergency_contact_name,
  emergency_contact_phone, gym, coach_name, coach_athlete_id, division, category,
  documents_grandfathered`

const clean = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()

function membershipStatus(row, today) {
  if (row.status !== 'activa') return row.status
  if (row.start_date && row.start_date > today) return 'programada'
  return row.expiration_date && row.expiration_date >= today ? 'activa' : 'vencida'
}

/** La afiliación que describe a la persona hoy: la vigente o, si no hay, la más reciente. */
function pickMembership(rows, today) {
  const rank = (status) => {
    const index = MEMBERSHIP_PRIORITY.indexOf(status)
    return index === -1 ? MEMBERSHIP_PRIORITY.length : index
  }
  return rows
    .map((row) => ({ ...row, operational: membershipStatus(row, today) }))
    .sort(
      (a, b) =>
        rank(a.operational) - rank(b.operational) ||
        String(b.expiration_date ?? '').localeCompare(String(a.expiration_date ?? '')),
    )[0]
}

function groupByAthlete(rows, key = 'athlete_id') {
  const map = new Map()
  for (const row of rows ?? []) {
    const list = map.get(row[key])
    if (list) list.push(row)
    else map.set(row[key], [row])
  }
  return map
}

function documentsStatus(athlete, kinds, today) {
  if (athlete.documents_grandfathered) return 'complete'
  const has = (kind) => kinds.some((row) => row.kind === kind)
  const age = ageOnDate(athlete.birth_date, today)
  const minor = age !== null && age !== undefined && age < 18
  return has('dni_front') && has('dni_back') && (!minor || has('guardian_authorization'))
    ? 'complete'
    : 'pending'
}

/** Con una sola temporada alcanza el valor; con dos, cada una dice cuál es. */
const bySeason = (shirts, valueOf) =>
  shirts.length > 1
    ? shirts.map((shirt) => ({ season: shirt.season, value: valueOf(shirt) }))
    : shirts.map(valueOf)

const FIELD_READERS = {
  fullName: ({ athlete }) => clean(athlete.full_name),
  documentId: ({ athlete }) => clean(athlete.document_id),
  birthDate: ({ athlete }) => athlete.birth_date,
  age: ({ athlete, today }) => ageOnDate(athlete.birth_date, today),
  sex: ({ athlete }) => clean(athlete.sex),
  email: ({ athlete }) => clean(athlete.email).toLowerCase(),
  phone: ({ athlete }) => clean(athlete.phone),
  instagram: ({ athlete }) => (athlete.instagram_handle ? `@${athlete.instagram_handle}` : ''),
  country: ({ athlete }) => clean(athlete.country),
  province: ({ athlete }) => clean(athlete.province),
  city: ({ athlete }) => clean(athlete.city),
  address: ({ athlete }) => clean(athlete.street_address),
  emergencyContact: ({ athlete }) =>
    [athlete.emergency_contact_name, athlete.emergency_contact_phone]
      .map(clean)
      .filter(Boolean)
      .join(' · '),
  gym: ({ athlete }) => clean(athlete.gym),
  coach: ({ athlete, nameById }) =>
    clean(athlete.coach_name) || (nameById.get(athlete.coach_athlete_id) ?? ''),
  division: ({ athlete }) => clean(athlete.division),
  category: ({ athlete }) => clean(athlete.category),
  membershipStatus: ({ membership }) => membership?.operational ?? 'none',
  memberCode: ({ membership }) => membership?.member_code ?? '',
  membershipStart: ({ membership }) => membership?.start_date ?? null,
  membershipEnd: ({ membership }) => membership?.expiration_date ?? null,
  shirtSize: ({ shirts }) => bySeason(shirts, (shirt) => shirt.size ?? 'missing'),
  shirtStatus: ({ shirts }) => bySeason(shirts, membershipShirtStatus),
  documents: ({ athlete, documents, today }) => documentsStatus(athlete, documents, today),
  events: ({ registrations }) => registrations.map((row) => row.title),
  registrationStatus: ({ registrations }) => registrations.map((row) => row.status),
  eventDivision: ({ registrations }) =>
    registrations.map((row) => [row.division, row.secondary_division].filter(Boolean).join(' + ')),
  weightClass: ({ registrations }) =>
    registrations.map((row) => row.official_weight_class ?? row.declared_weight_class ?? ''),
  bodyweight: ({ registrations }) =>
    registrations.map((row) => row.weigh_in_bodyweight_kg ?? row.bodyweight_kg ?? ''),
  modalities: ({ registrations }) => registrations.map((row) => (row.modalities ?? []).join('+')),
}

const GROUP_TESTS = {
  all: () => true,
  members: ({ membership }) => membership?.operational === 'activa',
  any_membership: ({ membership }) => Boolean(membership),
  non_members: ({ membership }) => membership?.operational !== 'activa',
  missing_shirt: ({ shirts }) => shirts.some((shirt) => !shirt.size),
}

export async function loadPeopleExport(
  client,
  {
    groups,
    match = 'any',
    fields = [],
    deliverableOnly = false,
    organizationId = PRIMARY_ORGANIZATION_ID,
    now = new Date(),
  },
) {
  const today = argentinaDate(now)
  const eventSlugs = groups.filter(isEventGroup).map(eventGroupSlug)
  const categories = new Set(fields.map((key) => peopleField(key).category))
  const needsRegistrations = eventSlugs.length > 0 || categories.has('registration')
  const needsShirts =
    groups.includes('missing_shirt') ||
    fields.includes('shirtSize') ||
    fields.includes('shirtStatus')

  const all = async (table, columns, message, refine = (query) => query) =>
    assertSupabaseResult(
      await fetchAllRows(() =>
        refine(client.from(table).select(columns)).order('id', { ascending: true }),
      ),
      message,
    ) ?? []
  const ofOrganization = (query) => query.eq('organization_id', organizationId)

  const events = needsRegistrations
    ? await all('events', 'id, slug, title', 'No se pudieron leer los eventos.', (query) =>
        eventSlugs.length ? ofOrganization(query).in('slug', eventSlugs) : ofOrganization(query),
      )
    : []
  if (eventSlugs.length && new Set(eventSlugs).size !== events.length) {
    throw new HttpError(404, 'Uno de los eventos elegidos ya no existe.')
  }
  const eventById = new Map(events.map((event) => [event.id, event]))

  const [athletes, memberships, registrations, documents, roster, suppressions] = await Promise.all(
    [
      all('athletes', ATHLETE_COLUMNS, 'No se pudieron leer las personas.', ofOrganization),
      all(
        'memberships',
        'id, athlete_id, status, start_date, expiration_date, member_code',
        'No se pudieron leer las afiliaciones.',
        ofOrganization,
      ),
      needsRegistrations
        ? all(
            'event_registrations',
            `id, athlete_id, event_id, status, division, secondary_division, bodyweight_kg,
            weigh_in_bodyweight_kg, declared_weight_class, official_weight_class, modalities`,
            'No se pudieron leer las inscripciones.',
            (query) => {
              const scoped = ofOrganization(query).not('status', 'in', NOT_REGISTERED)
              return eventSlugs.length ? scoped.in('event_id', [...eventById.keys()]) : scoped
            },
          )
        : [],
      fields.includes('documents')
        ? all('athlete_documents', 'id, athlete_id, kind', 'No se pudieron leer los legajos.')
        : [],
      needsShirts
        ? createMembershipShirtRepository(client, { organizationId }).list({ allSeasons: true })
        : null,
      deliverableOnly
        ? all('email_suppressions', 'id, email', 'No se pudieron leer los mails rebotados.')
        : [],
    ],
  )
  // Sin la migración la columna va vacía; filtrar por talle no se puede.
  if (groups.includes('missing_shirt') && !roster) throw membershipShirtsUnavailable()

  const membershipsBy = groupByAthlete(memberships)
  const registrationsBy = groupByAthlete(
    registrations.map((row) => ({ ...row, ...pickEvent(eventById.get(row.event_id)) })),
  )
  const documentsBy = groupByAthlete(documents)
  const shirtsBy = groupByAthlete(
    (roster?.rows ?? []).filter((row) => row.eligible),
    'athleteId',
  )
  const nameById = new Map(athletes.map((athlete) => [athlete.id, clean(athlete.full_name)]))
  const blocked = new Set(suppressions.map((row) => clean(row.email).toLowerCase()))

  const belongs = (person) => {
    const test = (group) =>
      isEventGroup(group)
        ? person.registrations.some((row) => row.slug === eventGroupSlug(group))
        : GROUP_TESTS[group](person)
    return match === 'all' ? groups.every(test) : groups.some(test)
  }

  const people = athletes
    .map((athlete) => ({
      athlete,
      today,
      nameById,
      membership: pickMembership(membershipsBy.get(athlete.id) ?? [], today),
      registrations: registrationsBy.get(athlete.id) ?? [],
      documents: documentsBy.get(athlete.id) ?? [],
      shirts: shirtsBy.get(athlete.id) ?? [],
    }))
    .filter(belongs)
    .filter(({ athlete }) => {
      if (!deliverableOnly) return true
      const email = clean(athlete.email).toLowerCase()
      return email.indexOf('@') > 0 && !blocked.has(email)
    })

  return {
    generatedAt: now.toISOString(),
    total: people.length,
    summary: {
      members: people.filter(GROUP_TESTS.members).length,
      events: events
        .filter((event) => eventSlugs.includes(event.slug))
        .map((event) => ({
          slug: event.slug,
          title: event.title,
          total: people.filter((person) =>
            person.registrations.some((row) => row.slug === event.slug),
          ).length,
        })),
    },
    rows: people.map((person) =>
      Object.fromEntries(fields.map((key) => [key, FIELD_READERS[key](person)])),
    ),
  }
}

const pickEvent = (event) => ({ slug: event?.slug ?? null, title: event?.title ?? '' })

/** El nombre siempre viaja: sin él una fila no se puede identificar. */
export const peopleExportFields = (fields, groupBy) => [
  ...new Set([PEOPLE_NAME_FIELD, ...fields, ...(groupBy ? [groupBy] : [])]),
]
