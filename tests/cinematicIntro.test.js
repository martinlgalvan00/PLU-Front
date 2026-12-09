import { describe, expect, it } from 'vitest'
import {
  emblemAt,
  introAirAt,
  lensAt,
  LOGO_Y,
} from '../src/services/storyDesigns/cinematicIntro.js'
import { cinematicTimeline } from '../src/services/storyDesigns/cinematicTimeline.js'

// Una escena mínima: lo que la apertura lee para calcular sus tiempos y
// posiciones (sin lienzos: eso lo cubre el render).
function sceneFor(duration) {
  const timeline = cinematicTimeline(duration, { athlete: true, count: true, markers: {} })
  return {
    timeline,
    options: { impact: 1 },
    profile: { impact: 1, bloom: 1, blur: 1 },
    introAct: { detail: { x: 230, y: 800 } },
  }
}
const MARKS = [
  { x: 314, y: LOGO_Y, scale: 1 },
  { x: 766, y: LOGO_Y, scale: 0.93 },
]
const emblems = MARKS.map((mark, index) => ({ mark, index }))

describe('Acto I: la firma de titanio', () => {
  for (const duration of [15, 20]) {
    const scene = sceneFor(duration)
    const act = scene.timeline.acts.intro
    const samples = (from, to, fps = 60) => {
      const out = []
      for (let t = from; t <= to + 1e-9; t += 1 / fps) out.push(t)
      return out
    }

    it(`${duration} s: en el golpe cada escudo está en su lugar, de frente`, () => {
      for (const emblem of emblems) {
        const s = emblemAt(scene, emblem, act.impact)
        expect(s.x).toBeCloseTo(emblem.mark.x, 0)
        expect(s.y).toBeCloseTo(emblem.mark.y, 0)
        expect(Math.abs(s.rotY)).toBeLessThan(0.01)
        // La anticipación los recoge apenas (nunca más de un 2 %).
        expect(Math.abs(s.scale / emblem.mark.scale - 1)).toBeLessThan(0.025)
        expect(s.alpha).toBe(1)
      }
    })

    it(`${duration} s: la llegada gira entre 8° y 18°, sin vueltas`, () => {
      const deg = (rad) => (Math.abs(rad) * 180) / Math.PI
      for (const emblem of emblems) {
        const turns = samples(act.start, act.impact).map((t) =>
          deg(emblemAt(scene, emblem, t).rotY),
        )
        expect(Math.max(...turns)).toBeGreaterThanOrEqual(8)
        expect(Math.max(...turns)).toBeLessThanOrEqual(18)
        // En toda la apertura (portal incluido) nunca llega a ponerse de canto.
        const all = samples(act.start, act.end + act.tempo).map((t) =>
          deg(emblemAt(scene, emblem, t).rotY),
        )
        expect(Math.max(...all)).toBeLessThan(30)
      }
    })

    it(`${duration} s: el segundo escudo llega después que el primero`, () => {
      const firstSeen = (emblem) =>
        samples(act.start, act.impact).find((t) => emblemAt(scene, emblem, t).alpha > 0.05)
      expect(firstSeen(emblems[1]) - firstSeen(emblems[0])).toBeGreaterThanOrEqual(0.1)
    })

    it(`${duration} s: sin saltos de un cuadro a otro (a 60 fps)`, () => {
      for (const emblem of emblems) {
        let before = emblemAt(scene, emblem, act.start)
        for (const t of samples(act.start + 1 / 60, act.end + act.tempo)) {
          const s = emblemAt(scene, emblem, t)
          // Hasta en el portal, que es lo más rápido, menos de 30 px por cuadro.
          expect(Math.abs(s.x - before.x)).toBeLessThan(30)
          expect(Math.abs(s.scale - before.scale)).toBeLessThan(0.03)
          expect(Math.abs(s.alpha - before.alpha)).toBeLessThan(0.12)
          before = s
        }
      }
    })

    it(`${duration} s: el macro arranca cerca y termina en el plano entero antes del golpe`, () => {
      const first = lensAt(scene, act.start)
      expect(first.zoom).toBeGreaterThan(3)
      expect(first.fx).toBe(scene.introAct.detail.x)
      const open = lensAt(scene, act.impact)
      expect(open.zoom).toBe(1)
      expect(open.fx).toBe(540)
      expect(open.fy).toBe(LOGO_Y)
      // Se abre siempre (nunca vuelve a acercarse).
      let zoom = first.zoom
      for (const t of samples(act.start, act.impact)) {
        const next = lensAt(scene, t).zoom
        expect(next).toBeLessThanOrEqual(zoom + 1e-12)
        zoom = next
      }
    })

    it(`${duration} s: los escudos se van del todo poco después del acto`, () => {
      for (const emblem of emblems) {
        expect(emblemAt(scene, emblem, act.end + 0.5 * act.tempo).alpha).toBe(0)
      }
      // El aire de la apertura (macro, carga y portal) tampoco queda pegado al acto siguiente.
      expect(introAirAt(scene, act.end + 1.1)).toBeNull()
    })
  }
})
