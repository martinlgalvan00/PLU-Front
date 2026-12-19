import { describe, expect, it } from 'vitest'
import {
  emptyMeetSheetMeta,
  isMeetSheetPubliclyVisible,
  staffMeetResultRows,
} from '../server/services/eventMeetResults.js'

describe('estado de la planilla', () => {
  it('sin hoja el estado es vacío', () => {
    expect(emptyMeetSheetMeta()).toEqual({
      status: 'empty',
      rowCount: 0,
      importedAt: null,
      publishedAt: null,
      source: null,
    })
  })

  it('el público solo ve evento publicado con hoja publicada y filas', () => {
    const event = { published: true }
    expect(isMeetSheetPubliclyVisible(event, { status: 'published' }, 12)).toBe(true)
    expect(isMeetSheetPubliclyVisible(event, { status: 'draft' }, 12)).toBe(false)
    expect(isMeetSheetPubliclyVisible({ published: false }, { status: 'published' }, 12)).toBe(
      false,
    )
    expect(isMeetSheetPubliclyVisible(event, { status: 'published' }, 0)).toBe(false)
  })

  it('las filas del staff llevan DOTS y coeficiente ya calculados', () => {
    const [row] = staffMeetResultRows([
      {
        athleteName: 'Ana López',
        sex: 'F',
        age: 28,
        division: 'Open',
        category: '63',
        bodyweightKg: 62,
        equipment: 'Raw',
        teamName: 'Norte',
        place: 1,
        bestSquatKg: 140,
        bestBenchKg: 80,
        bestDeadliftKg: 160,
        totalKg: 380,
      },
    ])
    expect(row.athleteName).toBe('Ana López')
    expect(row.dots).toBeGreaterThan(0)
    expect(row.score).toBe(row.dots)
    expect(row.category).toBe('63')
    expect(row.bestSquatKg).toBe(140)
  })
})
