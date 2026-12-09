import { describe, expect, it } from 'vitest'
import {
  STORY_DEFAULT_DURATION,
  STORY_DURATIONS,
  STORY_STILL_TIME,
  STORY_TIMELINE,
  storyCountdown,
  storyDaysUntil,
  storyDuration,
  storyScript,
  storyStillTime,
} from '../src/services/storyCardService.js'

describe('línea de tiempo del video de historias', () => {
  it('la imagen fija es exactamente el último cuadro del video', () => {
    const frames = Math.round(STORY_TIMELINE.fps * STORY_TIMELINE.duration)
    // El video dibuja los cuadros 0..frames-1 en frame / fps: el último cae en
    // STORY_STILL_TIME, que es el instante que usa el PNG.
    expect((frames - 1) / STORY_TIMELINE.fps).toBeCloseTo(STORY_STILL_TIME, 10)
    expect(STORY_STILL_TIME).toBeLessThan(STORY_TIMELINE.duration)
  })

  it('se elige entre 5, 7, 15 y 20 segundos; se ofrece 20 y la pieza completa es la de 15', () => {
    expect(STORY_DURATIONS).toEqual([5, 7, 15, 20])
    expect(STORY_DEFAULT_DURATION).toBe(20)
    expect(STORY_TIMELINE.duration).toBe(15)
    expect(storyDuration(20)).toBe(20)
    expect(storyDuration('7')).toBe(7)
    // Cualquier otra cosa cae en la de base (no se genera un video de 3 s).
    expect(storyDuration(3)).toBe(15)
    expect(storyDuration(undefined)).toBe(15)
  })

  it('cada duración termina en su último cuadro', () => {
    expect(storyStillTime(15)).toBeCloseTo(449 / 30, 10)
    expect(storyStillTime(20)).toBeCloseTo(599 / 30, 10)
    expect(storyStillTime()).toBe(STORY_STILL_TIME)
  })
})

describe('guion de cada duración', () => {
  it('el de 20 s no es el de 15 con más cartel quieto: el atleta, el número y el horario duran más', () => {
    const short = storyScript(15, { schedule: true })
    const long = storyScript(20, { schedule: true })
    expect(long.name.out - long.name.lit).toBeGreaterThan(short.name.out - short.name.lit)
    expect(long.count.leave - long.count.land).toBeGreaterThan(short.count.leave - short.count.land)
    expect(long.schedule.out - long.schedule.lit).toBeGreaterThan(short.schedule.out - short.schedule.lit)
    // Con la misma lectura del cartel al final: el tiempo extra va a la historia.
    expect(storyStillTime(20) - long.handoff).toBeLessThan(storyStillTime(15) - short.handoff + 2.5)
    // Las entradas van a la misma velocidad.
    expect(long.count.land - long.count.start).toBeCloseTo(short.count.land - short.count.start, 10)
  })

  it('en orden: el nombre, el número y el cartel, que entra cuando el número se va', () => {
    for (const duration of [15, 20]) {
      const script = storyScript(duration)
      expect(script.count.start).toBeGreaterThan(script.name.out)
      // Sin hueco: el cartel arranca justo cuando la cuenta termina de salir.
      expect(script.block).toBe(script.count.leave)
      expect(script.handoff).toBeGreaterThan(script.block)
      // Queda tiempo de sobra para leer el cartel armado.
      expect(storyStillTime(duration) - script.handoff).toBeGreaterThan(5)
    }
  })

  it('el golpe grande cae en el tramo de la cuenta de cada duración, con la subida antes', () => {
    // 7 s: entre 2 y 3,5 · 15 s: entre 4,5 y 7,5 · 20 s: entre 6 y 10.
    const windows = { 7: [2, 3.5], 15: [4.5, 7.5], 20: [6, 10] }
    for (const [duration, [from, to]] of Object.entries(windows)) {
      for (const options of [{}, { schedule: true }]) {
        const script = storyScript(Number(duration), options)
        expect(script.drop).toBe(script.count.land)
        expect(script.drop).toBeGreaterThanOrEqual(from)
        expect(script.drop).toBeLessThanOrEqual(to)
        expect(script.rise).toBe(script.name.out)
      }
    }
  })

  it('el horario va después del golpe y el número vuela cuando se apaga', () => {
    for (const duration of [15, 20]) {
      const script = storyScript(duration, { schedule: true })
      expect(script.schedule.start).toBeGreaterThanOrEqual(script.count.land + 0.85)
      expect(script.schedule.out - script.schedule.start).toBeGreaterThanOrEqual(2)
      expect(script.count.leave).toBe(script.schedule.out)
      expect(script.hits).toContain(script.schedule.lit)
      expect(storyStillTime(duration) - script.handoff).toBeGreaterThan(4)
    }
    // Sin pedirlo, no hay tramo de horario.
    expect(storyScript(15).schedule).toBeNull()
  })

  it('los cortos explotan de entrada y dejan el cartel armado para leerlo', () => {
    const five = storyScript(5, { schedule: true })
    expect(five.name).toBeNull()
    expect(five.count).toBeNull()
    expect(five.schedule).toBeNull()
    expect(five.tempo).toBeGreaterThan(1)
    expect(five.block).toBeLessThan(1.5)
    const seven = storyScript(7, { schedule: true })
    // El atleta aparece en el primer segundo y se va antes de los 2 s.
    expect(seven.name.start).toBeLessThan(1)
    expect(seven.name.out).toBeLessThanOrEqual(2)
    expect(seven.schedule).toBeNull()
    // El número aterriza con el golpe enseguida y llega al cartel con tiempo.
    expect(seven.drop).toBeLessThan(3)
    expect(storyStillTime(7) - seven.handoff).toBeGreaterThan(2.5)
    for (const script of [five, seven]) expect(script.intro).toBeLessThan(1)
  })

  it('explota casi de entrada y cada llegada cae en el pulso de 120 BPM', () => {
    // La canción la pone el atleta en Instagram, casi siempre desde el
    // estribillo: el video no puede tardar en arrancar.
    const impact = 0.2
    const onBeat = (at) => Math.abs(((at - impact) / 0.5) - Math.round((at - impact) / 0.5)) < 1e-9
    for (const duration of STORY_DURATIONS) {
      for (const options of [{}, { name: false }, { count: false }, { schedule: true }]) {
        const script = storyScript(duration, options)
        expect(script.hits.length).toBeGreaterThan(0)
        expect(script.hits.every(onBeat)).toBe(true)
      }
    }
    for (const duration of [15, 20]) {
      const script = storyScript(duration)
      expect(script.hits).toEqual([script.name.lit, script.count.land, script.handoff])
      // El nombre entra apenas sube el sello: nada de intro lenta.
      expect(script.name.start).toBeLessThan(3)
    }
  })

  it('sin nombre o sin cuenta regresiva el tramo que falta no deja hueco', () => {
    const noName = storyScript(15, { name: false })
    expect(noName.name).toBeNull()
    expect(noName.count.start).toBeLessThan(storyScript(15).count.start)
    const noCount = storyScript(15, { count: false })
    expect(noCount.count).toBeNull()
    expect(noCount.handoff).toBeNull()
    expect(noCount.block).toBeLessThan(storyScript(15).block)
  })
})

describe('cuenta regresiva de la historia', () => {
  const at = (iso) => Date.parse(iso)
  const start = '2026-12-12T09:00:00-03:00'
  const end = '2026-12-13T20:00:00-03:00'

  it('cuenta días de calendario de Argentina desde el día en que se genera', () => {
    expect(storyDaysUntil(start, end, at('2026-12-08T12:00:00-03:00'))).toBe(4)
    expect(storyDaysUntil(start, end, at('2026-12-09T00:30:00-03:00'))).toBe(3)
    // 23:30 en Argentina ya es el día siguiente en UTC: igual cuenta el 8/12.
    expect(storyDaysUntil(start, end, at('2026-12-08T23:30:00-03:00'))).toBe(4)
    expect(storyDaysUntil('2026-12-12', null, at('2026-12-10T08:00:00-03:00'))).toBe(2)
  })

  it('el día del torneo y mientras dura es hoy; terminado o sin fecha, nada', () => {
    expect(storyDaysUntil(start, end, at('2026-12-12T07:00:00-03:00'))).toBe(0)
    expect(storyDaysUntil(start, end, at('2026-12-13T21:00:00-03:00'))).toBe(0)
    expect(storyDaysUntil(start, end, at('2026-12-14T08:00:00-03:00'))).toBeNull()
    expect(storyDaysUntil(null, null, at('2026-12-08T12:00:00-03:00'))).toBeNull()
    expect(storyDaysUntil('no-es-fecha')).toBeNull()
  })

  it('arma el texto con el número aparte para el rodillo', () => {
    const t = (key, params) => (params ? `${key}:${params.count}` : key)
    const now = at('2026-12-08T12:00:00-03:00')
    expect(storyCountdown(start, end, { t, now })).toEqual({
      text: 'shareStory.countdownDays:4',
      value: '4',
    })
    expect(storyCountdown(start, end, { t, now: at('2026-12-11T12:00:00-03:00') })).toEqual({
      text: 'shareStory.countdownTomorrow',
      value: '',
    })
    expect(storyCountdown(start, end, { t, now: at('2026-12-12T12:00:00-03:00') })).toEqual({
      text: 'shareStory.countdownToday',
      value: '',
    })
    expect(storyCountdown(null, null, { t, now })).toBeNull()
  })
})
