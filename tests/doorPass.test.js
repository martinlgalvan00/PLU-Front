import { describe, expect, it } from 'vitest'
import {
  DOOR_PASS_TONE,
  athleteInitials,
  competitorFacts,
  doorPassTone,
  formatWeightClass,
  initialDoorPassIndex,
} from '../src/lib/doorPass.js'

describe('categoría de peso', () => {
  it('se lee como en la plataforma', () => {
    expect(formatWeightClass('60')).toBe('−60 kg')
    expect(formatWeightClass('67,5')).toBe('−67,5 kg')
    expect(formatWeightClass('140+')).toBe('+140 kg')
    expect(formatWeightClass('')).toBe('')
    expect(formatWeightClass(null)).toBe('')
  })
})

describe('hechos de competencia', () => {
  const registration = {
    division: 'Open',
    secondaryDivision: 'Masters',
    category: 'Raw',
    categories: ['Raw', 'Single-Ply'],
    declaredWeightClass: '60',
    officialWeightClass: '',
    modalities: ['full_power'],
    schedule: {
      dayId: 'd1',
      dayLabel: 'Día 1',
      dayDate: '2026-12-12',
      sessionId: 's1',
      sessionName: 'Tanda 1',
      weighInAt: '2026-12-12T11:30:00.000Z',
      platform: 'Plataforma 1',
    },
  }

  it('junta división, categorías, peso, modalidad y tanda', () => {
    const facts = competitorFacts(registration)
    expect(facts.division).toBe('Open')
    expect(facts.secondaryDivision).toBe('Masters')
    expect(facts.categories).toEqual(['Raw', 'Single-Ply'])
    expect(facts.weightClass).toEqual({ label: '−60 kg', official: false })
    expect(facts.modalities).toEqual(['full_power'])
    expect(facts.schedule).toContain('Tanda 1')
    expect(facts.sessionDetail).toContain('Plataforma 1')
  })

  it('la categoría oficial del pesaje gana a la declarada', () => {
    const facts = competitorFacts({ ...registration, officialWeightClass: '67,5' })
    expect(facts.weightClass).toEqual({ label: '−67,5 kg', official: true })
  })

  it('sin categorías múltiples usa la principal', () => {
    expect(competitorFacts({ ...registration, categories: [] }).categories).toEqual(['Raw'])
  })

  it('el pesaje sólo cuenta si quedó registrado', () => {
    expect(competitorFacts(registration).weighedInKg).toBeNull()
    expect(
      competitorFacts({
        ...registration,
        weighInBodyweight: '59.8',
        weighInRecordedAt: '2026-12-12T11:40:00.000Z',
      }).weighedInKg,
    ).toBe(59.8)
  })

  it('sin grilla armada no inventa día ni tanda', () => {
    const facts = competitorFacts({ ...registration, schedule: null })
    expect(facts.schedule).toBe('')
    expect(facts.sessionDetail).toBe('')
  })

  it('sin inscripción no hay hechos', () => {
    expect(competitorFacts(null)).toBeNull()
  })
})

describe('tono del pase', () => {
  it('habilitado y usado son marca; el resto, aviso sobrio (nunca rojo)', () => {
    expect(doorPassTone('ready')).toBe(DOOR_PASS_TONE.READY)
    expect(doorPassTone('checked_in')).toBe(DOOR_PASS_TONE.USED)
    expect(doorPassTone('needs_membership')).toBe(DOOR_PASS_TONE.BLOCKED)
    expect(doorPassTone('payment_pending')).toBe(DOOR_PASS_TONE.PENDING)
    expect(doorPassTone('observed')).toBe(DOOR_PASS_TONE.PENDING)
  })
})

describe('monograma y pase inicial', () => {
  it('toma la primera letra del nombre y del apellido', () => {
    expect(athleteInitials('Camila Cambio')).toBe('CC')
    expect(athleteInitials('Ana María de los Ángeles Pérez')).toBe('AP')
    expect(athleteInitials('Madonna')).toBe('M')
    expect(athleteInitials('')).toBe('')
  })

  it('abre en el primer pase habilitado', () => {
    expect(
      initialDoorPassIndex([{ state: 'payment_pending' }, { state: 'ready' }, { state: 'ready' }]),
    ).toBe(1)
    expect(initialDoorPassIndex([{ state: 'payment_pending' }])).toBe(0)
    expect(initialDoorPassIndex([])).toBe(0)
  })
})
