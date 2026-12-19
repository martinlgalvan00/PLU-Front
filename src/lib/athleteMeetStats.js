/**
 * Estadísticas del historial: solo marcas reales de planillas oficiales.
 * Un levantamiento vacío no entra al máximo ni se inventa un coeficiente.
 */

const AR_TZ = 'America/Argentina/Buenos_Aires'

function positiveKg(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

function positiveDots(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

export function seasonYearFromStartsAt(startsAt) {
  if (!startsAt) return null
  const date = new Date(startsAt)
  if (Number.isNaN(date.getTime())) return null
  const year = new Intl.DateTimeFormat('en-CA', {
    timeZone: AR_TZ,
    year: 'numeric',
  }).format(date)
  const parsed = Number(year)
  return Number.isInteger(parsed) ? parsed : null
}

export function listAthleteMeetSeasons(results = []) {
  return [
    ...new Set(
      (Array.isArray(results) ? results : [])
        .map((row) => seasonYearFromStartsAt(row?.startsAt))
        .filter(Boolean),
    ),
  ].sort((a, b) => b - a)
}

export function filterAthleteMeetResultsBySeason(results = [], year = 'all') {
  const rows = Array.isArray(results) ? results : []
  if (year == null || year === 'all') return rows
  const target = Number(year)
  if (!Number.isInteger(target)) return rows
  return rows.filter((row) => seasonYearFromStartsAt(row?.startsAt) === target)
}

export function summarizeAthleteMeetResults(results = []) {
  const rows = Array.isArray(results) ? results : []
  const best = {
    squat: null,
    bench: null,
    deadlift: null,
    total: null,
    dots: null,
  }

  for (const row of rows) {
    const squat = positiveKg(row?.bestSquatKg)
    const bench = positiveKg(row?.bestBenchKg)
    const deadlift = positiveKg(row?.bestDeadliftKg)
    const total = positiveKg(row?.totalKg)
    const dots = positiveDots(row?.dots)
    if (squat != null) best.squat = best.squat == null ? squat : Math.max(best.squat, squat)
    if (bench != null) best.bench = best.bench == null ? bench : Math.max(best.bench, bench)
    if (deadlift != null) {
      best.deadlift = best.deadlift == null ? deadlift : Math.max(best.deadlift, deadlift)
    }
    if (total != null) best.total = best.total == null ? total : Math.max(best.total, total)
    if (dots != null) best.dots = best.dots == null ? dots : Math.max(best.dots, dots)
  }

  return {
    competitions: rows.length,
    best,
  }
}

const LIFT_KEYS = Object.freeze({
  squat: 'bestSquatKg',
  bench: 'bestBenchKg',
  deadlift: 'bestDeadliftKg',
  total: 'totalKg',
  dots: 'dots',
})

export function athleteMeetEvolution(results = [], lift = 'total') {
  const key = LIFT_KEYS[lift] ?? LIFT_KEYS.total
  return [...(Array.isArray(results) ? results : [])]
    .filter((row) => (lift === 'dots' ? positiveDots(row?.[key]) : positiveKg(row?.[key])) != null)
    .sort((a, b) => Date.parse(a?.startsAt ?? 0) - Date.parse(b?.startsAt ?? 0))
    .map((row) => ({
      eventSlug: row.eventSlug,
      eventTitle: row.eventTitle,
      startsAt: row.startsAt ?? null,
      mark: lift === 'dots' ? positiveDots(row[key]) : positiveKg(row[key]),
    }))
}

export function compareLatestAthleteMeets(results = []) {
  const ordered = [...(Array.isArray(results) ? results : [])].sort(
    (a, b) => Date.parse(b?.startsAt ?? 0) - Date.parse(a?.startsAt ?? 0),
  )
  if (ordered.length < 2) return null
  const latest = ordered[0]
  const previous = ordered[1]
  const latestTotal = positiveKg(latest.totalKg)
  const previousTotal = positiveKg(previous.totalKg)
  return {
    latest,
    previous,
    totalDelta:
      latestTotal != null && previousTotal != null ? latestTotal - previousTotal : null,
  }
}

export function findMeetResultForRegistration(results, registration) {
  if (!registration || !Array.isArray(results)) return null
  const slug = String(registration.eventSlug ?? '').trim()
  if (slug) {
    return results.find((row) => row.eventSlug === slug) ?? null
  }
  const title = String(registration.event ?? '').trim()
  if (!title) return null
  return results.find((row) => row.eventTitle === title) ?? null
}
