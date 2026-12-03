import { describe, expect, it } from 'vitest'
import {
  coachAnswerFromAthlete,
  coachAnswerPayload,
  isCoachAnswerComplete,
  isCoachQuestionPending,
  sameCoachAnswer,
} from '../src/lib/athleteCoach.js'
import { toCamelAthlete } from '../src/services/athleteApi.js'

describe('pregunta del entrenador en el perfil', () => {
  it('sólo se pide cuando la base ya tiene la pregunta', () => {
    // Sin la migración la fila no trae `coach_answered_at`: no hay aviso.
    expect(isCoachQuestionPending(toCamelAthlete({ id: 'a', full_name: 'Agus' }))).toBe(false)
    expect(
      isCoachQuestionPending(toCamelAthlete({ id: 'a', full_name: 'Agus', coach_answered_at: null })),
    ).toBe(true)
  })

  it('una respuesta cierra el aviso: persona, nombre o "me entreno solo/a"', () => {
    const base = { coachQuestionEnabled: true, coachAnsweredAt: null }
    expect(isCoachQuestionPending({ ...base, coachName: 'Emanuel Castelli' })).toBe(false)
    expect(isCoachQuestionPending({ ...base, coachSelfCoached: true })).toBe(false)
    expect(isCoachQuestionPending({ ...base, coachAnsweredAt: '2026-12-03T10:00:00Z' })).toBe(false)
    expect(isCoachQuestionPending({ ...base, coachName: '' })).toBe(true)
  })

  it('una sola letra no es una respuesta', () => {
    expect(isCoachAnswerComplete({ name: 'E' })).toBe(false)
    expect(isCoachAnswerComplete({ name: 'Em' })).toBe(true)
    expect(isCoachAnswerComplete({ athleteId: 'x', name: '' })).toBe(true)
  })

  it('"solo/a" no viaja con un nombre colgado', () => {
    expect(coachAnswerPayload({ athleteId: 'x', name: 'Emma', selfCoached: true })).toEqual({
      athleteId: null,
      name: null,
      selfCoached: true,
    })
    expect(coachAnswerPayload({ athleteId: null, name: '  Profe  ' })).toEqual({
      athleteId: null,
      name: 'Profe',
      selfCoached: false,
    })
  })

  it('detecta si cambió para no reescribir en cada guardado', () => {
    const athlete = { coachAthleteId: 'x', coachName: 'Emanuel', coachSelfCoached: false }
    expect(sameCoachAnswer(coachAnswerFromAthlete(athlete), { athleteId: 'x', name: 'Emanuel ' })).toBe(true)
    expect(sameCoachAnswer(coachAnswerFromAthlete(athlete), { selfCoached: true })).toBe(false)
  })
})
