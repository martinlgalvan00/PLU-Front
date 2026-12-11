import { describe, expect, it } from 'vitest'
import {
  actProfile,
  countActTimes,
  posterDateParts,
} from '../src/services/storyDesigns/cinematicActs.js'
import { cinematicTimeline } from '../src/services/storyDesigns/cinematicTimeline.js'

// Los tramos de la cuenta en los guiones de 15 y 20 s (start, golpe, fin, tempo).
const ACTS = {
  15: { start: 6.8, impact: 7.55, end: 9.3, tempo: 1 },
  20: { start: 10, impact: 11.6, end: 13.6, tempo: 1.44 },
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
        // La salida es una transición de escena: nunca en pocos cuadros.
        expect(times.exit.end - times.exit.start).toBeGreaterThanOrEqual(0.65)
        // El barrido satinado pasa una sola vez, con el pulso del golpe ya apagado
        // y, como mucho, en el primer tramo de la salida (la cifra apenas se aleja).
        expect(times.sheen).not.toBeNull()
        expect(times.sheen.start).toBeGreaterThanOrEqual(
          times.echo.start + times.echo.duration - 1e-9,
        )
        const exitSpan = times.exit.end - times.exit.start
        expect(times.sheen.start + times.sheen.duration).toBeLessThanOrEqual(
          times.exit.start + 0.4 * exitSpan + 1e-9,
        )
        expect(times.sheen.duration).toBeGreaterThanOrEqual(0.45)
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
    // aleja más al salir, con un destello mayor en la línea. Ninguno lo
    // deforma: la salida es en profundidad, con escala pareja.
    expect(elegant.from).toBeLessThan(cinematic.from)
    expect(cinematic.from).toBeLessThan(intense.from)
    expect(elegant.land).toBeGreaterThan(intense.land)
    expect(elegant.collapse).toBeLessThan(intense.collapse)
    expect(elegant.recede).toBeLessThan(cinematic.recede)
    expect(cinematic.recede).toBeLessThan(intense.recede)
    for (const profile of [elegant, cinematic, intense]) expect(profile.fold).toBeUndefined()
    // Gestos propios: solo el intenso se pasa al aterrizar.
    expect(intense.overshoot).toBeGreaterThan(0)
    expect(elegant.overshoot).toBe(0)
    expect(cinematic.overshoot).toBe(0)
    // El brillo satinado es la firma del elegante; en el intenso apenas se ve.
    expect(elegant.sheen).toBeGreaterThan(cinematic.sheen)
    expect(cinematic.sheen).toBeGreaterThan(intense.sheen)
  })

  it('el barrido satinado aparece cuando hay pausa y no en la cuenta comprimida', () => {
    expect(
      countActTimes({ start: 8.6, impact: 9.6, end: 12.5 }, 'elegante').sheen.duration,
    ).toBeCloseTo(1.2, 9)
    expect(countActTimes({ start: 5, impact: 5.4, end: 6.1 }, 'elegante').sheen).toBeNull()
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

  it('en la de 20 s los números ruedan desde que FALTAN va por la mitad y el último cae en el golpe', () => {
    const act = cinematicTimeline(20).acts.count
    const times = countActTimes(act)
    expect(times.reveal.end).toBe(act.impact)
    expect(times.reveal.start).toBeGreaterThan(times.words.start)
    expect(times.reveal.start).toBeLessThan(times.words.start + times.words.duration)
    // Tiempo para leer varios números, no un parpadeo.
    expect(times.reveal.end - times.reveal.start).toBeGreaterThan(1)
  })
})
