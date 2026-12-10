import { describe, expect, it } from 'vitest'
import {
  storyPosterDate,
  storyStillTime,
  STORY_DEFAULT_MODE,
  storyMode,
} from '../src/services/storyCardService.js'
import { cinematicTimeline } from '../src/services/storyDesigns/cinematicTimeline.js'

describe('gala estética: el guion de cuatro actos', () => {
  it('los actos van uno detrás del otro y cubren todo el video', () => {
    for (const duration of [15, 20]) {
      const { acts, order } = cinematicTimeline(duration)
      expect(order).toEqual(['intro', 'athlete', 'count', 'finale'])
      expect(acts.intro.start).toBe(0)
      order.slice(1).forEach((name, index) => {
        expect(acts[name].start).toBeCloseTo(acts[order[index]].end, 10)
      })
      // El cierre termina en el último cuadro: la imagen fija.
      expect(acts.finale.end).toBeCloseTo(storyStillTime(duration), 10)
      for (const name of order) {
        expect(acts[name].impact).toBeGreaterThan(acts[name].start)
        expect(acts[name].impact).toBeLessThan(acts[name].end)
      }
    }
  })

  it('el de 20 s no es el de 15 estirado: el cierre arranca después y su golpe tiene más anticipación', () => {
    const long = cinematicTimeline(20).acts
    const short = cinematicTimeline(15).acts
    expect(long.finale.start).toBeCloseTo(13.6, 10)
    expect(short.finale.start).toBeCloseTo(9.3, 10)
    // Y no es solo aire: en 20 s cada acto va más lento (11/12: la apertura y
    // la cuenta, las que más; el cierre, apenas, para no quedarse quieto).
    for (const name of ['intro', 'athlete', 'count', 'finale']) {
      expect(short[name].tempo).toBe(1)
      expect(long[name].tempo).toBeGreaterThanOrEqual(1.1)
      expect(long[name].tempo).toBeLessThanOrEqual(1.65)
    }
    expect(long.intro.tempo).toBeGreaterThan(1.5)
    expect(long.count.tempo).toBeGreaterThan(long.finale.tempo)
    expect(long.finale.impact - long.finale.start).toBeGreaterThan(
      short.finale.impact - short.finale.start,
    )
    expect(long.intro.impact - long.intro.start).toBeGreaterThan(
      short.intro.impact - short.intro.start,
    )
  })

  it('en 15 s el atleta tiene tiempo para que el apellido monumental se quede quieto', () => {
    const { athlete } = cinematicTimeline(15).acts
    expect(athlete.end - athlete.start).toBeGreaterThanOrEqual(3.9)
    expect(athlete.end - athlete.impact).toBeGreaterThanOrEqual(2.6)
  })

  it('sin cuenta (torneo sin fecha) su tiempo pasa a los otros actos', () => {
    const { order, acts } = cinematicTimeline(15, { count: false })
    expect(order).toEqual(['intro', 'athlete', 'finale'])
    expect(acts.finale.end).toBeCloseTo(storyStillTime(15), 10)
    expect(acts.athlete.end - acts.athlete.start).toBeGreaterThan(3.8)
  })

  it('los golpes se pueden correr con marcadores, sin salirse de lo que se puede leer', () => {
    const { acts, impacts, climax } = cinematicTimeline(15, {
      markers: { finale: 12.4, intro: 40 },
    })
    expect(acts.finale.impact).toBeCloseTo(12.4, 9)
    expect(climax).toBe(acts.finale.impact)
    // El marcador corre el acto entero: uno imposible queda donde más lejos
    // llega la anticipación (1,05 s del guion × 1,8).
    expect(acts.intro.impact).toBeCloseTo(1.89, 10)
    expect(impacts).toEqual([
      acts.intro.impact,
      acts.athlete.impact,
      acts.count.impact,
      acts.finale.impact,
    ])
  })

  it('una duración desconocida usa el guion de 15 s', () => {
    expect(cinematicTimeline(9).order).toEqual(cinematicTimeline(15).order)
  })
})

describe('gala estética: modo y fecha de afiche', () => {
  it('el modo por defecto es el estético', () => {
    expect(STORY_DEFAULT_MODE).toBe('estetico')
    expect(storyMode('informativo')).toBe('informativo')
    expect(storyMode('otro')).toBe('estetico')
  })

  it('la fecha en números: un día, un fin de semana, un cambio de mes y de año', () => {
    expect(storyPosterDate('2026-12-12')).toBe('12.12.26')
    expect(storyPosterDate('2026-12-12T12:00:00Z', '2026-12-13T22:00:00Z')).toBe('12–13.12.26')
    expect(storyPosterDate('2026-11-30', '2026-12-01')).toBe('30.11–01.12.26')
    expect(storyPosterDate('2026-12-30', '2027-01-02')).toBe('30.12.26–02.01.27')
    expect(storyPosterDate(null)).toBeNull()
  })
})
