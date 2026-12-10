import { describe, expect, it } from 'vitest'
import {
  buildEmblemDust,
  DISSOLVE_SPAN,
  heroFaceAt,
  sampleEmblem,
} from '../src/services/storyDesigns/cinematicEmblemDust.js'
import { cinematicTimeline } from '../src/services/storyDesigns/cinematicTimeline.js'

// Un escudo de prueba: un disco opaco de 120 px (a resolución 1) sobre transparente.
function disc(n) {
  const pixels = new Uint8ClampedArray(n * n * 4)
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const i = (y * n + x) * 4
      const inside = Math.hypot(x - n / 2, y - n / 2) < n * 0.45
      pixels[i] = 200
      pixels[i + 1] = 40
      pixels[i + 2] = 40
      pixels[i + 3] = inside ? 255 : 0
    }
  }
  return pixels
}

function seeded(seed) {
  let s = seed
  return () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
}

describe('Escudos hechos de luz', () => {
  const n = 120
  const points = sampleEmblem(disc(n), n, 1, n, seeded(7))

  it('muestrea solo la cara del escudo, con su color', () => {
    expect(points.length).toBeGreaterThan(400)
    for (const p of points) {
      expect(Math.hypot(p.lx, p.ly)).toBeLessThan(n * 0.46)
      expect(p.rgb).toEqual([200, 40, 40])
    }
  })

  for (const duration of [15, 20]) {
    const timeline = cinematicTimeline(duration, { athlete: true, count: true, markers: {} })
    const act = timeline.acts.intro
    const exitStart = act.impact + 0.85 * act.tempo
    const exitSpan = act.end - exitStart
    const build = (hero) =>
      buildEmblemDust({
        points,
        radius: n / 2,
        hero,
        act,
        random: seeded(11),
        exitAt: (h) => exitStart + h * DISSOLVE_SPAN * exitSpan,
        stateAt: () => ({ x: 540, y: 900, scale: 1 }),
      })

    it(`${duration} s: el del torneo termina de armarse antes del golpe`, () => {
      for (const d of build(true)) {
        expect(d.land).toBeLessThan(act.impact)
        expect(d.land).toBeGreaterThan(act.start)
        expect(d.born).toBeLessThan(d.land)
      }
      // El primer cuadro ya muestra la cara (la miniatura no queda vacía) y en
      // el golpe está entera.
      expect(heroFaceAt(act, act.start)).toBeGreaterThanOrEqual(0.4)
      expect(heroFaceAt(act, act.impact)).toBe(1)
    })

    it(`${duration} s: el de PLU se arma recién después del golpe`, () => {
      for (const d of build(false)) expect(d.born).toBeGreaterThanOrEqual(act.impact - 1e-9)
    })

    it(`${duration} s: se desarma de arriba hacia abajo en la subida, sin pasar el acto`, () => {
      const dust = build(true)
      const top = dust.filter((d) => d.ly < -n * 0.3)
      const bottom = dust.filter((d) => d.ly > n * 0.3)
      const mean = (list) => list.reduce((sum, d) => sum + d.free, 0) / list.length
      expect(mean(top)).toBeLessThan(mean(bottom))
      for (const d of dust) {
        expect(d.free).toBeGreaterThanOrEqual(exitStart - 1e-9)
        expect(d.free).toBeLessThanOrEqual(act.end)
      }
    })

    it(`${duration} s: con la misma semilla, los mismos puntos (video = vista previa)`, () => {
      expect(build(true)).toEqual(build(true))
    })
  }
})
