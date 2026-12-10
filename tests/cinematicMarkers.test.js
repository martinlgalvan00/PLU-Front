import { describe, expect, it } from 'vitest'
import { storyStillTime } from '../src/services/storyCardService.js'
import { cinematicTimeline } from '../src/services/storyDesigns/cinematicTimeline.js'

const DURATIONS = [15, 20]
const VARIANTS = [{}, { count: false }, { athlete: false }, { athlete: false, count: false }]
// Lo mínimo antes y después del golpe de cada acto (si el guion trae menos,
// manda el guion).
const READ = { intro: [0.6, 0.6], athlete: [0.6, 0.8], count: [0.4, 0.7], finale: [1.0, 1.6] }

function expectPlayable({ acts, order, impacts, climax }, duration, plan) {
  expect(acts[order[0]].start).toBe(0)
  order.slice(1).forEach((name, index) => {
    expect(acts[name].start).toBeCloseTo(acts[order[index]].end, 9)
  })
  expect(acts.finale.end).toBeCloseTo(storyStillTime(duration), 9)
  for (const name of order) {
    const act = acts[name]
    const planned = plan.acts[name]
    const [pre, post] = READ[name]
    expect(act.impact - act.start).toBeGreaterThanOrEqual(
      Math.min(pre, planned.impact - planned.start) - 1e-9,
    )
    expect(act.end - act.impact).toBeGreaterThanOrEqual(
      Math.min(post, planned.end - planned.impact) - 1e-9,
    )
    expect(act.tempo).toBeGreaterThanOrEqual(0.45)
    expect(act.tempo).toBeLessThanOrEqual(1.65)
  }
  expect(impacts).toEqual(order.map((name) => acts[name].impact))
  expect(climax).toBe(acts.finale.impact)
}

// Números al azar pero siempre los mismos (mulberry32).
function seeded(seed) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('gala estética: marcadores de golpe', () => {
  it('sin marcadores (o con marcadores que no son números) el guion es exactamente el de siempre', () => {
    const { acts } = cinematicTimeline(15)
    // Guion del 11/12: apertura de 2,8 s (la coreografía del video viejo).
    expect(acts.intro).toMatchObject({ start: 0, impact: 1.05, tempo: 1 })
    expect(acts.intro.end).toBeCloseTo(2.8, 10)
    expect(acts.athlete.start).toBeCloseTo(2.8, 10)
    expect(acts.athlete.impact).toBeCloseTo(3.85, 10)
    expect(acts.count.start).toBeCloseTo(6.8, 10)
    expect(acts.count.impact).toBeCloseTo(7.55, 10)
    expect(acts.finale.start).toBeCloseTo(9.3, 10)
    expect(acts.finale.impact).toBeCloseTo(11.05, 10)
    for (const duration of DURATIONS) {
      for (const variant of VARIANTS) {
        const plan = cinematicTimeline(duration, variant)
        expect(cinematicTimeline(duration, { ...variant, markers: {} })).toEqual(plan)
        expect(
          cinematicTimeline(duration, {
            ...variant,
            markers: { finale: Number.NaN, intro: '2', count: null },
          }),
        ).toEqual(plan)
      }
    }
  })

  it('el golpe del cierre cae donde se lo pide en todo el tramo 9–13 s del de 15 s', () => {
    const plan = cinematicTimeline(15)
    for (let at = 9; at <= 13; at += 0.25) {
      const timeline = cinematicTimeline(15, { markers: { finale: at } })
      expect(timeline.climax).toBeCloseTo(at, 9)
      expectPlayable(timeline, 15, plan)
    }
  })

  it('un marcador antes del comienzo del acto corre el acto entero y achica los de antes', () => {
    const plan = cinematicTimeline(15)
    const { acts } = cinematicTimeline(15, { markers: { finale: 9.3 } })
    // Antes el golpe quedaba atrapado dentro del cierre (≥ 9,7 s).
    expect(acts.finale.impact).toBeCloseTo(9.3, 9)
    expect(acts.finale.start).toBeLessThan(plan.acts.finale.start)
    // Lo que se achica va más rápido; lo que se estira no va más lento.
    expect(acts.count.tempo).toBeLessThan(plan.acts.count.tempo)
    expect(acts.finale.tempo).toBe(plan.acts.finale.tempo)
  })

  it('varios marcadores en orden se respetan todos', () => {
    const markers = { intro: 1.2, athlete: 3.5, count: 7, finale: 10.5 }
    const timeline = cinematicTimeline(15, { markers })
    expect(timeline.impacts.map((at) => Number(at.toFixed(9)))).toEqual([1.2, 3.5, 7, 10.5])
    expectPlayable(timeline, 15, cinematicTimeline(15))
  })

  it('un marcador imposible queda en el segundo posible más cercano', () => {
    const still = storyStillTime(15)
    // El tramo previo al golpe de los escudos se estira hasta 1,8 veces (1,05 → 1,89 s)
    // y se achica hasta su mínimo de lectura (0,6 s).
    expect(cinematicTimeline(15, { markers: { intro: 40 } }).acts.intro.impact).toBeCloseTo(1.89, 9)
    expect(cinematicTimeline(15, { markers: { intro: -5 } }).acts.intro.impact).toBeCloseTo(0.6, 9)
    // Después del golpe del cierre quedan al menos 1,6 s para asentarse.
    expect(cinematicTimeline(15, { markers: { finale: 14.9 } }).climax).toBeCloseTo(still - 1.6, 9)
    // Y no puede caer tan temprano que el cierre quede eterno (más de 1,8 veces su tramo final).
    const early = cinematicTimeline(15, { markers: { finale: 2 } })
    expect(early.acts.finale.end - early.climax).toBeCloseTo((still - 11.05) * 1.8, 9)
  })

  it('cualquier combinación sigue siendo un video posible, determinista y monótono', () => {
    const random = seeded(20261209)
    for (let round = 0; round < 300; round += 1) {
      const duration = DURATIONS[Math.floor(random() * DURATIONS.length)]
      const variant = VARIANTS[Math.floor(random() * VARIANTS.length)]
      const markers = {}
      for (const name of ['intro', 'athlete', 'count', 'finale']) {
        if (random() < 0.5) markers[name] = random() * (duration + 4) - 2
      }
      const options = { ...variant, markers }
      const timeline = cinematicTimeline(duration, options)
      expectPlayable(timeline, duration, cinematicTimeline(duration, variant))
      expect(cinematicTimeline(duration, options)).toEqual(timeline)
      // Pedir el golpe del cierre más tarde nunca lo adelanta.
      if (Number.isFinite(markers.finale)) {
        const later = cinematicTimeline(duration, {
          ...variant,
          markers: { ...markers, finale: markers.finale + 0.4 },
        })
        expect(later.climax).toBeGreaterThanOrEqual(timeline.climax - 1e-9)
      }
    }
  })

  it('marcadores fuera de orden no desordenan los actos', () => {
    const timeline = cinematicTimeline(15, { markers: { intro: 12, finale: 3 } })
    expectPlayable(timeline, 15, cinematicTimeline(15))
    expect([...timeline.impacts].sort((a, b) => a - b)).toEqual(timeline.impacts)
  })

  it('se ignoran los marcadores de actos que la pieza no tiene', () => {
    const bare = { athlete: false, count: false }
    expect(cinematicTimeline(15, { ...bare, markers: { athlete: 2, count: 3 } })).toEqual(
      cinematicTimeline(15, bare),
    )
  })
})
