import { describe, expect, it } from 'vitest'
import { summarizePublishedCompetition } from '../shared/publishedMeetCompetition.js'

describe('competencia publicada', () => {
  it('suma solo planillas publicadas y elige el mejor coeficiente', () => {
    const summary = summarizePublishedCompetition([
      {
        slug: 'draft-meet',
        title: 'Borrador',
        status: 'draft',
        athletes: 40,
        bestCoefficient: { athleteName: 'No', score: 900 },
      },
      {
        slug: 'barbell',
        title: 'Barbell',
        status: 'published',
        athletes: 6,
        bestCoefficient: { athleteName: 'Ana López', score: 411.1, totalKg: 380 },
      },
      {
        slug: 'pitbull',
        title: 'Pitbull',
        status: 'published',
        athletes: 4,
        bestCoefficient: { athleteName: 'Bruno Díaz', score: 535.2, totalKg: 610 },
      },
    ])

    expect(summary.publishedMeets).toBe(2)
    expect(summary.athletes).toBe(10)
    expect(summary.bestCoefficient).toMatchObject({
      athleteName: 'Bruno Díaz',
      score: 535.2,
      eventSlug: 'pitbull',
    })
  })
})
