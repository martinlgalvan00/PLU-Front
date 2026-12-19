import { describe, expect, it } from 'vitest'
import { dotsScore } from '../shared/meetAwards.js'
import { computeMeetAnalytics } from '../shared/meetAnalytics.js'

function lifter(overrides) {
  return {
    athleteName: 'Atleta',
    sex: 'M',
    age: 28,
    division: 'Open',
    category: '82,5',
    bodyweightKg: 100,
    equipment: 'Raw',
    teamName: '',
    place: null,
    bestSquatKg: 200,
    bestBenchKg: 140,
    bestDeadliftKg: 160,
    totalKg: 500,
    ...overrides,
  }
}

describe('analítica de un meet', () => {
  it('elige el mejor coeficiente con McCulloch y deja el DOTS crudo aparte', () => {
    const open = lifter({ athleteName: 'Abierta', totalKg: 500, age: 30 })
    const master = lifter({
      athleteName: 'Máster',
      totalKg: 490,
      age: 60,
      division: 'Master',
    })
    const analytics = computeMeetAnalytics([open, master])
    expect(analytics.bestCoefficient.athleteName).toBe('Máster')
    expect(analytics.bestCoefficient.score).toBeCloseTo(dotsScore('M', 100, 490) * 1.34, 1)
    expect(analytics.bestDots.athleteName).toBe('Abierta')
    expect(analytics.bestDots.dots).toBeCloseTo(dotsScore('M', 100, 500), 1)
  })

  it('marca las mejores levantadas y cuenta sexo, división y equipo', () => {
    const analytics = computeMeetAnalytics([
      lifter({
        athleteName: 'Ana',
        sex: 'F',
        division: 'Open',
        equipment: 'Raw',
        bestSquatKg: 180,
        bestBenchKg: 90,
        bestDeadliftKg: 200,
        totalKg: 470,
        bodyweightKg: 63,
      }),
      lifter({
        athleteName: 'Bruno',
        sex: 'M',
        division: 'Junior',
        equipment: 'Raw',
        bestSquatKg: 250,
        bestBenchKg: 160,
        bestDeadliftKg: 270,
        totalKg: 680,
      }),
    ])
    expect(analytics.bestTotal.athleteName).toBe('Bruno')
    expect(analytics.bestSquat.markKg).toBe(250)
    expect(analytics.bestBench.markKg).toBe(160)
    expect(analytics.bestDeadlift.markKg).toBe(270)
    expect(analytics.counts.lifters).toBe(2)
    expect(analytics.counts.bySex).toEqual({ M: 1, F: 1 })
    expect(analytics.counts.byDivision.Open).toBe(1)
    expect(analytics.counts.byDivision.Junior).toBe(1)
    expect(analytics.counts.byEquipment.Raw).toBe(2)
  })

  it('cuenta filas sin sexo, sin peso y máster sin edad', () => {
    const analytics = computeMeetAnalytics([
      lifter({ athleteName: 'Sin sexo', sex: null }),
      lifter({ athleteName: 'Sin peso', bodyweightKg: null }),
      lifter({ athleteName: 'Máster', division: 'Master', age: null }),
    ])
    expect(analytics.quality.missingSex).toBe(1)
    expect(analytics.quality.missingBodyweight).toBe(1)
    expect(analytics.quality.mastersMissingAge).toBe(1)
  })

  it('no inventa un estándar mientras no haya tabla oficial', () => {
    const analytics = computeMeetAnalytics([lifter({ athleteName: 'Ana' })])
    expect(analytics.standards).toEqual({
      available: false,
      reason: 'official_table_pending',
      best: null,
    })
  })
})
