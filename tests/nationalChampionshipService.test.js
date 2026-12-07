import { describe, expect, it } from 'vitest'
import { NATIONAL_CHAMPIONSHIP_EDITIONS } from '../src/data/nationalChampionship.js'
import {
  daysUntilNational,
  getCurrentNationalEdition,
  getNationalSources,
  getPastNationalEditions,
  resolveNationalPhase,
} from '../src/services/nationalChampionshipService.js'

const base = {
  id: 'nacional-test',
  year: 2030,
  startsAt: null,
  endsAt: null,
  registration: { opensAt: null, closesAt: null },
  resultsEventSlug: null,
  sourceIds: [],
}

describe('resolveNationalPhase', () => {
  it('sin fechas confirmadas queda en convocatoria', () => {
    expect(resolveNationalPhase(base, new Date('2030-01-01'))).toBe('announced')
  })

  it('abre y cierra la inscripción según la ventana publicada', () => {
    const edition = {
      ...base,
      registration: { opensAt: '2030-03-01T00:00:00Z', closesAt: '2030-04-01T00:00:00Z' },
    }
    expect(resolveNationalPhase(edition, new Date('2030-02-28T12:00:00Z'))).toBe('announced')
    expect(resolveNationalPhase(edition, new Date('2030-03-10T12:00:00Z'))).toBe(
      'registration_open',
    )
    expect(resolveNationalPhase(edition, new Date('2030-04-02T12:00:00Z'))).toBe(
      'registration_closed',
    )
  })

  it('en curso durante la competencia y finalizada después del último día', () => {
    const edition = { ...base, startsAt: '2030-06-10T00:00:00Z', endsAt: '2030-06-11T00:00:00Z' }
    expect(resolveNationalPhase(edition, new Date('2030-06-11T20:00:00Z'))).toBe('in_progress')
    expect(resolveNationalPhase(edition, new Date('2030-06-12T01:00:00Z'))).toBe('finished')
  })

  it('con planilla publicada manda resultados', () => {
    expect(resolveNationalPhase({ ...base, resultsEventSlug: 'nacional-2030' })).toBe(
      'results_published',
    )
  })
})

describe('ediciones', () => {
  it('la edición vigente es la próxima sin terminar y el historial solo las terminadas', () => {
    const editions = [
      { ...base, id: 'a', year: 2028, resultsEventSlug: 'nacional-2028' },
      { ...base, id: 'b', year: 2029 },
      { ...base, id: 'c', year: 2030 },
    ]
    const now = new Date('2029-01-01')
    expect(getCurrentNationalEdition(editions, now).id).toBe('b')
    expect(getPastNationalEditions(editions, now).map((e) => e.id)).toEqual(['a'])
  })

  it('la edición publicada no inventa fechas, sede ni tabla', () => {
    const [edition] = NATIONAL_CHAMPIONSHIP_EDITIONS
    expect(edition.year).toBe(2027)
    expect(edition.startsAt).toBeNull()
    expect(edition.venue).toBeNull()
    expect(edition.qualification.minimumTotalsUrl).toBeNull()
    expect(edition.primeTime).toMatchObject({ ranking: 'DOTS', division: 'Open', slots: null })
    expect(getNationalSources(edition)).toHaveLength(1)
  })

  it('sin fecha no hay cuenta regresiva', () => {
    expect(daysUntilNational(base, new Date('2030-01-01'))).toBeNull()
    expect(
      daysUntilNational(
        { ...base, startsAt: '2030-01-11T00:00:00Z' },
        new Date('2030-01-01T00:00:00Z'),
      ),
    ).toBe(10)
  })
})
