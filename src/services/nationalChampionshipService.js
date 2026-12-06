/**
 * Estado del Campeonato Nacional derivado solo de datos de la edición
 * (src/data/nationalChampionship.js). Sin fechas confirmadas, la edición queda
 * en "convocatoria": nunca se infiere una fase que no está publicada.
 */
import {
  NATIONAL_CHAMPIONSHIP_EDITIONS,
  NATIONAL_CHAMPIONSHIP_SOURCES,
} from '../data/nationalChampionship.js'

export const NATIONAL_PHASES = Object.freeze([
  'announced',
  'registration_open',
  'registration_closed',
  'in_progress',
  'finished',
  'results_published',
])

function toTime(value) {
  if (!value) return null
  const time = new Date(value).getTime()
  return Number.isFinite(time) ? time : null
}

/**
 * @param {object} edition
 * @param {Date} [now]
 * @returns {(typeof NATIONAL_PHASES)[number]}
 */
export function resolveNationalPhase(edition, now = new Date()) {
  if (!edition) return 'announced'
  if (edition.resultsEventSlug) return 'results_published'

  const at = now.getTime()
  const startsAt = toTime(edition.startsAt)
  const endsAt = toTime(edition.endsAt) ?? startsAt
  if (startsAt != null && endsAt != null) {
    // El último día cuenta completo: termina a la medianoche siguiente.
    const endOfLastDay = endsAt + 24 * 60 * 60 * 1000
    if (at >= endOfLastDay) return 'finished'
    if (at >= startsAt) return 'in_progress'
  }

  const opensAt = toTime(edition.registration?.opensAt)
  const closesAt = toTime(edition.registration?.closesAt)
  if (opensAt != null && at >= opensAt) {
    if (closesAt == null || at < closesAt) return 'registration_open'
    return 'registration_closed'
  }
  return 'announced'
}

/**
 * Edición vigente: la próxima que no terminó (la de año más cercano); si
 * todas terminaron, la última.
 */
export function getCurrentNationalEdition(
  editions = NATIONAL_CHAMPIONSHIP_EDITIONS,
  now = new Date(),
) {
  if (!editions.length) return null
  const sorted = [...editions].sort((a, b) => b.year - a.year)
  const live = sorted.filter((edition) => {
    const phase = resolveNationalPhase(edition, now)
    return phase !== 'finished' && phase !== 'results_published'
  })
  return live.at(-1) ?? sorted[0]
}

/** Historial: ediciones terminadas o con resultados, la más reciente primero. */
export function getPastNationalEditions(
  editions = NATIONAL_CHAMPIONSHIP_EDITIONS,
  now = new Date(),
) {
  return [...editions]
    .filter((edition) => {
      const phase = resolveNationalPhase(edition, now)
      return phase === 'finished' || phase === 'results_published'
    })
    .sort((a, b) => b.year - a.year)
}

export function getNationalSources(edition) {
  const ids = new Set(edition?.sourceIds ?? [])
  return NATIONAL_CHAMPIONSHIP_SOURCES.filter((source) => ids.has(source.id))
}

/** Días completos hasta el inicio; null sin fecha confirmada o si ya empezó. */
export function daysUntilNational(edition, now = new Date()) {
  const startsAt = toTime(edition?.startsAt)
  if (startsAt == null || startsAt <= now.getTime()) return null
  return Math.ceil((startsAt - now.getTime()) / (24 * 60 * 60 * 1000))
}
