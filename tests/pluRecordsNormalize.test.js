import { describe, expect, it } from 'vitest'
import { HttpError } from '../server/lib/errors.js'
import { mapPublicRecord, normalizeRecordDraft } from '../server/services/pluRecords.js'

describe('normalizeRecordDraft', () => {
  it('acepta clases y divisiones del reglamento PLU', () => {
    expect(
      normalizeRecordDraft({
        sex: 'femenino',
        division: 'junior',
        weightClass: '67.5',
        equipment: 'raw',
        lift: 'squat',
        markKg: 140,
        athleteName: 'Ana Pérez',
      }),
    ).toMatchObject({
      sex: 'Female',
      division: 'Junior',
      weightClass: '67,5',
      equipment: 'Raw',
      lift: 'squat',
      markKg: 140,
    })
  })

  it('rechaza una clase que no es PLU', () => {
    expect(() =>
      normalizeRecordDraft({
        sex: 'Male',
        division: 'Open',
        weightClass: '83',
        equipment: 'Raw',
        lift: 'total',
        markKg: 700,
        athleteName: 'Juan',
      }),
    ).toThrow(HttpError)
  })
})

describe('mapPublicRecord', () => {
  it('traduce el sexo al filtro público sin exponer datos internos', () => {
    expect(
      mapPublicRecord({
        id: 'rec-1',
        sex: 'Female',
        division: 'Open',
        weight_class: '67,5',
        equipment: 'Raw',
        lift: 'bench',
        mark_kg: 90,
        athlete_name: 'Ana Pérez',
        event_title: 'Open PLU',
        event_slug: 'open-plu',
        achieved_on: '2026-11-02',
        status: 'published',
      }),
    ).toMatchObject({
      sex: 'women',
      group: 'open',
      weightClass: '67,5 kg',
      athlete: 'Ana Pérez',
    })
  })
})
