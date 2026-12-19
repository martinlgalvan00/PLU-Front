import { describe, expect, it } from 'vitest'
import {
  buildSheetRecordProposals,
  candidateBeatsRecord,
  selectRecordCandidates,
} from '../server/services/pluRecordCandidates.js'

describe('candidateBeatsRecord', () => {
  it('exige 0,5 kg sobre el récord vigente y no publica sola', () => {
    expect(candidateBeatsRecord(200.5, 200)).toBe(true)
    expect(candidateBeatsRecord(200.4, 200)).toBe(false)
    expect(candidateBeatsRecord(180, null)).toBe(true)
    expect(candidateBeatsRecord(0, null)).toBe(false)
  })
})

describe('selectRecordCandidates', () => {
  const rows = [
    {
      athleteName: 'Ana Pérez',
      sex: 'Female',
      division: 'Open',
      category: '67,5',
      equipment: 'Raw',
      bestSquatKg: 140,
      bestBenchKg: 80,
      bestDeadliftKg: 160,
      totalKg: 380,
    },
    {
      athleteName: 'Lucía Gómez',
      sex: 'Female',
      division: 'Open',
      category: '67.5 kg',
      equipment: 'Raw',
      bestSquatKg: 145,
      bestBenchKg: 70,
      bestDeadliftKg: 150,
      totalKg: 365,
    },
  ]

  it('propone solo la mejor marca de la clase y omite clases que no son PLU', () => {
    const { proposals, skipped } = buildSheetRecordProposals(
      [...rows, { athleteName: 'Otra', sex: 'Female', division: 'Open', category: '83', equipment: 'Raw', totalKg: 400 }],
      { slug: 'open-2026', title: 'Open' },
    )
    expect(skipped).toHaveLength(1)
    const selected = selectRecordCandidates(proposals, [
      { sex: 'Female', division: 'Open', weightClass: '67,5', equipment: 'Raw', lift: 'squat', markKg: 144 },
    ])
    const squat = selected.find((item) => item.lift === 'squat')
    expect(squat?.athleteName).toBe('Lucía Gómez')
    expect(squat?.markKg).toBe(145)
    expect(selected.every((item) => item.source === 'meet_sheet')).toBe(true)
  })
})
