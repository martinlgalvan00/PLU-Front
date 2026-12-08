import { HttpError } from '../lib/errors.js'
import { readMeetSheet } from './eventMeetResults.js'

/**
 * "Mis resultados": las filas de las planillas oficiales que son del atleta.
 *
 * La planilla (LiftingCast) trae el nombre, no la ficha del atleta. No se
 * busca en todas las planillas: sólo en las de torneos donde el atleta tuvo
 * una inscripción viva, y ahí se empareja por nombre. Dentro del padrón de
 * un mismo torneo un nombre repetido es rarísimo, y si pasa (o el nombre no
 * aparece) no se adivina: ese torneo queda sin resultado propio.
 */

const LIVE_REGISTRATION_STATUSES = ['pagada', 'confirmada', 'observada']
const MAX_EVENTS = 12

export function foldPersonName(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function tokens(value) {
  return foldPersonName(value).split(' ').filter(Boolean)
}

/**
 * La fila del atleta en una planilla, o null. Primero el mismo nombre en
 * cualquier orden ("Pérez Juan" = "Juan Pérez"); si no hay, una fila cuyo
 * nombre (de dos palabras o más) está contenido en el del atleta ("Juan
 * Pérez" en "Juan Ignacio Pérez"). En los dos casos tiene que ser única.
 */
export function findOwnResultRow(rows, fullName) {
  const own = tokens(fullName)
  if (own.length === 0) return null
  const ownKey = [...own].sort().join(' ')
  const ownSet = new Set(own)

  const exact = rows.filter((row) => tokens(row.athleteName).sort().join(' ') === ownKey)
  if (exact.length === 1) return exact[0]
  if (exact.length > 1) return null

  const contained = rows.filter((row) => {
    const theirs = tokens(row.athleteName)
    return theirs.length >= 2 && theirs.every((token) => ownSet.has(token))
  })
  return contained.length === 1 ? contained[0] : null
}

function readRows(result, message) {
  if (result?.error) throw new HttpError(500, message)
  return result?.data ?? []
}

/**
 * @returns {Promise<Array<object>>} un resultado por torneo, el más reciente primero.
 */
export async function listAthleteMeetResults(client, athleteId, { now = new Date() } = {}) {
  const athlete = readRows(
    await client.from('athletes').select('id, full_name').eq('id', athleteId).maybeSingle(),
    'No se pudo leer el atleta.',
  )
  if (!athlete?.full_name) return []

  const registrations = readRows(
    await client
      .from('event_registrations')
      .select('event_id, division, category, event:events(id, slug, title, starts_at, ends_at, published)')
      .eq('athlete_id', athleteId)
      .in('status', LIVE_REGISTRATION_STATUSES),
    'No se pudieron leer las inscripciones.',
  )

  const events = registrations
    .map((registration) => registration.event)
    .filter((event) => event?.id && event.published === true)
    .filter((event) => !event.starts_at || Date.parse(event.starts_at) <= now.getTime())
    .sort((a, b) => Date.parse(b.starts_at ?? 0) - Date.parse(a.starts_at ?? 0))
    .slice(0, MAX_EVENTS)

  // Las planillas se leen en paralelo (como mucho MAX_EVENTS) y el orden del
  // resultado sigue siendo el de los torneos, el más reciente primero.
  const sheets = await Promise.all(events.map((event) => readMeetSheet(client, event.id)))
  const results = []
  events.forEach((event, index) => {
    const row = findOwnResultRow(sheets[index], athlete.full_name)
    if (!row) return
    results.push({
      eventSlug: event.slug,
      eventTitle: event.title,
      startsAt: event.starts_at ?? null,
      endsAt: event.ends_at ?? null,
      place: row.place,
      division: row.division,
      category: row.category,
      equipment: row.equipment,
      bodyweightKg: row.bodyweightKg,
      bestSquatKg: row.bestSquatKg,
      bestBenchKg: row.bestBenchKg,
      bestDeadliftKg: row.bestDeadliftKg,
      totalKg: row.totalKg,
    })
  })
  return results
}
