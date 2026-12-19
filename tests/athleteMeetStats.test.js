import { describe, expect, it } from 'vitest'
import {
  athleteMeetEvolution,
  compareLatestAthleteMeets,
  filterAthleteMeetResultsBySeason,
  findMeetResultForRegistration,
  listAthleteMeetSeasons,
  summarizeAthleteMeetResults,
} from '../src/lib/athleteMeetStats.js'

describe('summarizeAthleteMeetResults', () => {
  it('toma el máximo real y omite levantamientos vacíos', () => {
    const summary = summarizeAthleteMeetResults([
      { bestSquatKg: 180, bestBenchKg: 110, bestDeadliftKg: null, totalKg: 500, dots: 410.2 },
      { bestSquatKg: 190.5, bestBenchKg: 0, bestDeadliftKg: 220, totalKg: 520, dots: 422.8 },
    ])

    expect(summary.competitions).toBe(2)
    expect(summary.best).toEqual({
      squat: 190.5,
      bench: 110,
      deadlift: 220,
      total: 520,
      dots: 422.8,
    })
  })

  it('sin resultados no inventa marcas', () => {
    expect(summarizeAthleteMeetResults([])).toEqual({
      competitions: 0,
      best: { squat: null, bench: null, deadlift: null, total: null, dots: null },
    })
  })
})

describe('temporada y evolución', () => {
  const results = [
    { eventSlug: 'a', eventTitle: 'A', startsAt: '2025-11-02T12:00:00-03:00', totalKg: 480 },
    { eventSlug: 'b', eventTitle: 'B', startsAt: '2026-06-01T12:00:00-03:00', totalKg: 510 },
  ]

  it('usa el año calendario de Buenos Aires, no una temporada inventada', () => {
    expect(listAthleteMeetSeasons(results)).toEqual([2026, 2025])
    expect(filterAthleteMeetResultsBySeason(results, 2025)).toHaveLength(1)
  })

  it('ordena la evolución del total de más antiguo a más reciente', () => {
    expect(athleteMeetEvolution(results, 'total').map((point) => point.mark)).toEqual([480, 510])
  })

  it('compara el último meet con el anterior solo si hay dos totales reales', () => {
    expect(compareLatestAthleteMeets(results)?.totalDelta).toBe(30)
    expect(compareLatestAthleteMeets([results[0]])).toBeNull()
  })
})

describe('findMeetResultForRegistration', () => {
  it('empareja por slug y no por un título parecido', () => {
    const results = [{ eventSlug: 'open-2026', eventTitle: 'Open PLU' }]
    expect(
      findMeetResultForRegistration(results, { eventSlug: 'open-2026', event: 'Otro nombre' }),
    ).toEqual(results[0])
    expect(findMeetResultForRegistration(results, { event: 'Open PLU' })).toEqual(results[0])
    expect(findMeetResultForRegistration(results, { eventSlug: 'otro' })).toBeNull()
  })
})
