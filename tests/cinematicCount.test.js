import { describe, expect, it } from 'vitest'
import {
  actProfile,
  countActTimes,
  posterDateParts,
} from '../src/services/storyDesigns/cinematicActs.js'

// Los tramos de la cuenta en los guiones de 7, 15 y 20 s (start, golpe, fin).
const ACTS = {
  7: { start: 3, impact: 3.4, end: 4.4 },
  15: { start: 6.2, impact: 6.95, end: 9.5 },
  20: { start: 8, impact: 8.8, end: 12 },
}
const PROFILES = ['elegante', 'cinematico', 'intenso']

describe('Acto III: tiempos de la cuenta regresiva', () => {
  for (const [duration, act] of Object.entries(ACTS)) {
    for (const profile of PROFILES) {
      it(`${duration} s, ${profile}: todo pasa dentro del acto y el número aterriza en el golpe`, () => {
        const times = countActTimes(act, profile)
        // Anticipación: la línea se cierra desde el comienzo hasta el golpe.
        expect(times.line).toEqual({ start: act.start, end: act.impact })
        // El número termina de aterrizar exactamente en el golpe, y entra después del comienzo.
        expect(times.land.end).toBe(act.impact)
        expect(times.land.start).toBeGreaterThanOrEqual(act.start)
        // FALTAN se asienta antes del golpe; DÍAS, después.
        expect(times.words.start + times.words.duration).toBeLessThanOrEqual(act.impact)
        expect(times.after.start).toBeGreaterThan(act.impact)
        // DÍAS y el pulso del golpe terminan antes de que la cámara atraviese el número.
        expect(times.after.start + times.after.duration).toBeLessThanOrEqual(times.exit.start)
        expect(times.echo.start + times.echo.duration).toBeLessThanOrEqual(times.exit.start)
        // La salida cierra el acto.
        expect(times.exit.end).toBe(act.end)
        expect(times.exit.start).toBeGreaterThan(act.impact)
      })
    }
  }

  it('el número queda quieto y legible al menos medio segundo en todas las duraciones', () => {
    for (const act of Object.values(ACTS)) {
      for (const profile of PROFILES) {
        const times = countActTimes(act, profile)
        expect(times.exit.start - act.impact).toBeGreaterThanOrEqual(0.5)
      }
    }
  })
})

describe('Acto III: perfiles', () => {
  it('cada perfil tiene su coreografía, no solo otra velocidad', () => {
    const [elegant, cinematic, intense] = PROFILES.map((id) => actProfile({ id }).count)
    // Más fuerza = el número entra desde más lejos, aterriza más rápido y se
    // pliega en la línea con un pliegue más acelerado y un destello mayor.
    expect(elegant.from).toBeLessThan(cinematic.from)
    expect(cinematic.from).toBeLessThan(intense.from)
    expect(elegant.land).toBeGreaterThan(intense.land)
    expect(elegant.collapse).toBeLessThan(intense.collapse)
    expect(elegant.fold).toBeLessThan(intense.fold)
    // Gestos propios: solo el intenso se pasa al aterrizar.
    expect(intense.overshoot).toBeGreaterThan(0)
    expect(elegant.overshoot).toBe(0)
    expect(cinematic.overshoot).toBe(0)
  })

  it('un perfil desconocido o ausente cae en cinemático', () => {
    expect(actProfile({ id: 'otro' })).toBe(actProfile('cinematico'))
    expect(actProfile(undefined)).toBe(actProfile('cinematico'))
    expect(actProfile({ id: 'intenso' })).toBe(actProfile('intenso'))
  })
})

describe('fecha del póster', () => {
  it('separa el rango del año y usa la raya larga entre días', () => {
    expect(posterDateParts('12–13 dic 2026')).toEqual({ range: '12—13 DIC', year: '2026' })
    expect(posterDateParts('12 dic 2026')).toEqual({ range: '12 DIC', year: '2026' })
  })

  it('entre meses deja la raya con aire', () => {
    expect(posterDateParts('28 nov – 2 dic 2026')).toEqual({
      range: '28 NOV — 2 DIC',
      year: '2026',
    })
  })

  it('sin año en la fecha usa el del título; sin fecha no inventa nada', () => {
    expect(posterDateParts('12–13 dic', '2026')).toEqual({ range: '12—13 DIC', year: '2026' })
    expect(posterDateParts('', '')).toEqual({ range: '', year: '' })
    expect(posterDateParts(null)).toEqual({ range: '', year: '' })
  })
})
