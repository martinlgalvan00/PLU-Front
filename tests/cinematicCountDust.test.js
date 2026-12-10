import { describe, expect, it } from 'vitest'
import {
  COUNT_DUST,
  countDustAlpha,
  countDustAt,
  planCountDust,
  sampleOpaque,
} from '../src/services/storyDesigns/cinematicCountDust.js'

function seeded(seed = 7) {
  let s = seed
  return () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
}

const from = [
  [120, 1440],
  [300, 1420],
  [520, 1450],
  [760, 1430],
]
const to = [
  [470, 820],
  [540, 900],
  [610, 980],
]
const gather = { at: 6.0, duration: 1.0 }
const impact = 7.55

describe('cinematicCountDust', () => {
  it('sampleOpaque devuelve solo los puntos opacos de la grilla', () => {
    const width = 12
    const height = 12
    const data = new Uint8ClampedArray(width * height * 4)
    data[(6 * width + 6) * 4 + 3] = 255
    data[6 * 4 + 3] = 100
    expect(sampleOpaque(data, width, height, 6)).toEqual([[6, 6]])
  })

  it('sin apellido, sin cifra o sin recogida no planea nada', () => {
    const random = seeded()
    expect(planCountDust({ from: [], to, gather, impact, random })).toEqual([])
    expect(planCountDust({ from, to: [], gather, impact, random })).toEqual([])
    expect(planCountDust({ from, to, gather: null, impact, random })).toEqual([])
  })

  it('las motas salen durante la recogida y llegan antes del golpe', () => {
    const dust = planCountDust({ from, to, gather, impact, random: seeded() })
    expect(dust).toHaveLength(COUNT_DUST.count)
    for (const d of dust) {
      expect(d.born).toBeGreaterThanOrEqual(gather.at - 1e-9)
      expect(d.born).toBeLessThanOrEqual(gather.at + gather.duration * COUNT_DUST.shed + 1e-9)
      expect(d.arrive).toBeLessThan(impact)
      expect(d.arrive - d.born).toBeGreaterThanOrEqual(0.35 - 1e-9)
    }
  })

  it('con una recogida tardía igual dejan tiempo de viaje', () => {
    const late = planCountDust({
      from,
      to,
      gather: { at: 7.3, duration: 0.5 },
      impact,
      random: seeded(3),
    })
    for (const d of late) expect(d.arrive - d.born).toBeGreaterThanOrEqual(0.35 - 1e-9)
  })

  it('cada mota sale de su letra y termina en su punto de la cifra', () => {
    const [d] = planCountDust({ from, to, gather, impact, random: seeded(11) })
    expect(countDustAt(0, d)).toEqual({ x: d.x0, y: d.y0 })
    const end = countDustAt(1, d)
    expect(end.x).toBeCloseTo(d.tx, 6)
    expect(end.y).toBeCloseTo(d.ty, 6)
  })

  it('fuera de su vida no se ve: la imagen fija queda limpia', () => {
    const dust = planCountDust({ from, to, gather, impact, random: seeded(5) })
    for (const d of dust) {
      expect(countDustAlpha(d.born - 0.01, d)).toBe(0)
      expect(countDustAlpha(d.arrive + COUNT_DUST.settle + 0.01, d)).toBe(0)
      expect(countDustAlpha(15, d)).toBe(0)
    }
    expect(dust.some((d) => countDustAlpha((d.born + d.arrive) / 2, d) > 0.1)).toBe(true)
  })

  it('es determinista con la misma semilla', () => {
    const a = planCountDust({ from, to, gather, impact, random: seeded(9) })
    const b = planCountDust({ from, to, gather, impact, random: seeded(9) })
    expect(a).toEqual(b)
  })
})
