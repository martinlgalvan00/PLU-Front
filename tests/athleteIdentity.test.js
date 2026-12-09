import { describe, expect, it } from 'vitest'
import {
  athleteNameParts,
  signaturePlan,
  signatureStateAt,
  signatureStyle,
  SIGNATURE_DEFAULT_STYLE,
} from '../src/services/storyDesigns/athleteIdentity.js'
import { cinematicTimeline } from '../src/services/storyDesigns/cinematicTimeline.js'

describe('gala estética: la firma persistente del atleta', () => {
  it('parte el nombre en nombre(s) y apellido(s), en mayúsculas', () => {
    expect(athleteNameParts('Agustín  Di Santo ')).toEqual({
      full: 'AGUSTÍN DI SANTO',
      first: 'AGUSTÍN',
      last: 'DI SANTO',
    })
    expect(athleteNameParts('María de los Ángeles Pérez del Río')).toMatchObject({
      first: 'MARÍA DE LOS ÁNGELES',
      last: 'PÉREZ DEL RÍO',
    })
    // Una sola palabra es el apellido; sin nombre no hay firma.
    expect(athleteNameParts('Ana')).toEqual({ full: 'ANA', first: '', last: 'ANA' })
    expect(athleteNameParts('   ')).toBeNull()
  })

  it('el estilo por defecto es luxury y uno desconocido vuelve a él', () => {
    expect(SIGNATURE_DEFAULT_STYLE).toBe('luxury')
    expect(signatureStyle('bold')).toBe('bold')
    expect(signatureStyle('neón')).toBe('luxury')
    expect(signatureStyle(undefined)).toBe('luxury')
  })

  it('recorre firma → protagonista → firma de la cuenta → firma del cierre', () => {
    for (const duration of [15, 20]) {
      const { acts } = cinematicTimeline(duration)
      const plan = signaturePlan(acts)
      expect(plan.map((move) => move.to)).toEqual([
        'hero-row',
        'hero',
        'hero-row',
        'countdown',
        'finale',
      ])
      expect(signatureStateAt(plan, 0)).toBe('opening')
      expect(signatureStateAt(plan, acts.athlete.impact + 0.7 * acts.athlete.tempo)).toBe('hero')
      expect(signatureStateAt(plan, acts.count.impact)).toBe('countdown')
      // Asentada antes del último cuadro (la imagen fija).
      expect(signatureStateAt(plan, acts.finale.end)).toBe('finale')
      const last = plan[plan.length - 1]
      expect(last.at + last.duration).toBeLessThan(acts.finale.end)
      // Los viajes van en orden y no se pisan.
      plan.slice(1).forEach((move, index) => {
        expect(move.at).toBeGreaterThanOrEqual(plan[index].at)
      })
    }
  })

  it('sin atleta ni cuenta va de la apertura al cierre', () => {
    const { acts } = cinematicTimeline(15, { athlete: false, count: false })
    const plan = signaturePlan(acts)
    expect(plan.map((move) => move.to)).toEqual(['finale'])
    expect(signatureStateAt(plan, 0)).toBe('opening')
    expect(signatureStateAt(plan, acts.finale.end)).toBe('finale')
  })
})
