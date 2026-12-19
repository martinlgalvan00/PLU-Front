import { describe, expect, it } from 'vitest'
import {
  MEET_RESULTS_PAGE_SIZE,
  filterMeetResultRows,
  paginateMeetResultRows,
  meetResultRowGaps,
  sortMeetResultRows,
} from '../src/lib/adminMeetResultsView.js'

const rows = [
  { athleteName: 'Ana López', sex: 'F', division: 'Open', place: 2, dots: 410.2, totalKg: 400 },
  { athleteName: 'Bruno Díaz', sex: 'M', division: 'Junior', place: 1, dots: 390.1, totalKg: 520 },
  { athleteName: 'Carla Ruiz', sex: 'F', division: 'Open', place: 3, dots: 430.5, totalKg: 380 },
]

describe('vista staff de la planilla', () => {
  it('busca por nombre y filtra sexo y división', () => {
    expect(filterMeetResultRows(rows, { query: 'ana', sex: 'all', division: 'all' })).toHaveLength(1)
    expect(filterMeetResultRows(rows, { query: '', sex: 'F', division: 'Open' })).toHaveLength(2)
    expect(filterMeetResultRows(rows, { query: '', sex: 'all', division: 'Junior' })).toEqual([
      rows[1],
    ])
  })

  it('ordena por puesto, DOTS o total', () => {
    expect(sortMeetResultRows(rows, 'place').map((row) => row.athleteName)).toEqual([
      'Bruno Díaz',
      'Ana López',
      'Carla Ruiz',
    ])
    expect(sortMeetResultRows(rows, 'dots').map((row) => row.athleteName)).toEqual([
      'Carla Ruiz',
      'Ana López',
      'Bruno Díaz',
    ])
    expect(sortMeetResultRows(rows, 'total').map((row) => row.athleteName)).toEqual([
      'Bruno Díaz',
      'Ana López',
      'Carla Ruiz',
    ])
  })

  it('marca sexo, peso y máster sin edad', () => {
    expect(meetResultRowGaps({ sex: '', bodyweightKg: null, division: 'Master', age: null })).toEqual([
      'missingSex',
      'missingBodyweight',
      'mastersMissingAge',
    ])
    expect(meetResultRowGaps({ sex: 'F', bodyweightKg: 62.4, division: 'Open', age: 29 })).toEqual([])
  })

  it('pagina de a 50', () => {
    const many = Array.from({ length: 51 }, (_, index) => ({ athleteName: `A${index}` }))
    expect(MEET_RESULTS_PAGE_SIZE).toBe(50)
    expect(paginateMeetResultRows(many, 1)).toHaveLength(50)
    expect(paginateMeetResultRows(many, 2)).toHaveLength(1)
  })
})
