import { describe, expect, it } from 'vitest'
import {
  bestMeetStandard,
  classifyLifter,
  officialClassificationTable,
} from '../shared/classificationStandards.js'

describe('gancho de estándares de clasificación', () => {
  it('no carga una tabla oficial inventada', () => {
    expect(officialClassificationTable()).toBeNull()
  })

  it('no clasifica a nadie sin tabla oficial', () => {
    expect(
      classifyLifter({
        athleteName: 'Ana',
        sex: 'F',
        division: 'Open',
        category: '63',
        equipment: 'Raw',
        totalKg: 400,
      }),
    ).toBeNull()
  })

  it('el mejor estándar del meet queda pendiente', () => {
    expect(bestMeetStandard([{ athleteName: 'Ana', totalKg: 400 }])).toEqual({
      available: false,
      reason: 'official_table_pending',
      best: null,
    })
  })
})
