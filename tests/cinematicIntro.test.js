import { describe, expect, it } from 'vitest'
import {
  emblemAt,
  introAirAt,
  LOGO_Y,
  orbitPoint,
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
    stage: { size: 372 },
    introAct: {},
  }
}
const MARKS = [
  { x: 314, y: LOGO_Y, scale: 1 },
  { x: 766, y: LOGO_Y, scale: 0.93 },
]
const emblems = MARKS.map((mark, index) => ({ mark, index }))
const CX = 540

describe('Acto I: la co-marca', () => {
  for (const duration of [15, 20]) {
    const scene = sceneFor(duration)
    const act = scene.timeline.acts.intro
    const samples = (from, to, fps = 60) => {
      const out = []
      for (let t = from; t <= to + 1e-9; t += 1 / fps) out.push(t)
      return out
    }

    it(`${duration} s: el escudo del torneo abre solo, en el centro y en foco; PLU espera atrás`, () => {
      const [plu, event] = emblems
      const first = emblemAt(scene, event, act.start)
      // El primer cuadro ya lo muestra (la miniatura no es un cuadro negro).
      expect(first.alpha).toBeGreaterThanOrEqual(0.35)
      expect(first.x).toBeCloseTo(CX, 6)
      const atHit = emblemAt(scene, event, act.impact)
      expect(atHit.x).toBeCloseTo(CX, 6)
      expect(atHit.alpha).toBe(1)
      expect(atHit.blur).toBeLessThan(0.02)
      // Más grande que en la lámina: es el protagonista.
      expect(atHit.scale / event.mark.scale).toBeGreaterThan(1.1)
      for (const t of samples(act.start, act.impact)) {
        expect(emblemAt(scene, plu, t).alpha).toBeLessThan(0.01)
      }
    })

    it(`${duration} s: después del golpe se separan y quedan cada uno en su lugar, de frente`, () => {
      const settled = act.impact + 0.62 * act.tempo
      for (const emblem of emblems) {
        const s = emblemAt(scene, emblem, settled)
        expect(s.x).toBeCloseTo(emblem.mark.x, 0)
        expect(s.y).toBeCloseTo(emblem.mark.y, -1)
        expect(Math.abs(s.scale / emblem.mark.scale - 1)).toBeLessThan(0.025)
        expect(s.alpha).toBe(1)
      }
      // PLU sale de atrás: arranca en el centro, del lado contrario.
      const leaving = emblemAt(scene, emblems[0], act.impact + 0.1 * act.tempo)
      expect(leaving.x).toBeLessThanOrEqual(CX)
      expect(leaving.x).toBeGreaterThan(emblems[0].mark.x)
    })

    it(`${duration} s: las partículas llegan de lejos, se cierran y el golpe las despide sin saltos`, () => {
      // Una órbita circular (tilt 1): la distancia al escudo es el radio.
      const emblem = { ...emblems[0], logo: { size: 300 } }
      const p = { r: 0.8, w: 0.5, dir: 1, a0: 0, tilt: 1, roll: 0 }
      const radius = (t, release = 0) => {
        const s = emblemAt(scene, emblems[0], t)
        const at = orbitPoint(scene, emblem, s, p, t, release)
        return Math.hypot(at.x - s.x, at.y - s.y) / s.scale
      }
      const born = act.start + 0.4 * (act.impact - act.start)
      // Atracción: al nacer están bastante más lejos que en el golpe.
      expect(radius(born)).toBeGreaterThan(1.5 * radius(act.impact))
      // Sin saltos a 60 fps: nunca más de un 8 % del escudo por cuadro.
      const steps = samples(born, act.impact).map((t) => radius(t))
      const jumps = steps.slice(1).map((r, i) => Math.abs(r - steps[i]))
      expect(Math.max(...jumps)).toBeLessThan(0.08 * emblem.logo.size)
      // El golpe las despide y, ya asentadas, la turbulencia se calmó.
      expect(radius(act.impact + 0.4, 0.5)).toBeGreaterThan(radius(act.impact + 0.4, 0))
      expect(radius(act.impact + 1, 1)).toBeCloseTo(radius(act.impact + 1.3, 1), 6)
    })

    it(`${duration} s: giran en 2.5D sin dar vueltas y quedan de frente en la vitrina`, () => {
      const deg = (rad) => (Math.abs(rad) * 180) / Math.PI
      for (const emblem of emblems) {
        // Viajan girando (PLU se despliega desde el canto), pero nunca tanto
        // que deje de leerse el escudo.
        const all = samples(act.start, act.end + act.tempo).map((t) =>
          deg(emblemAt(scene, emblem, t).rotY),
        )
        expect(Math.max(...all)).toBeLessThan(60)
        // Asentados, de frente: solo respiran unos grados.
        const showcase = deg(emblemAt(scene, emblem, act.impact + 0.75 * act.tempo).rotY)
        expect(showcase).toBeLessThan(4)
      }
    })

    it(`${duration} s: sin saltos de un cuadro a otro (a 60 fps)`, () => {
      for (const emblem of emblems) {
        let before = emblemAt(scene, emblem, act.start)
        for (const t of samples(act.start + 1 / 60, act.end + act.tempo)) {
          const s = emblemAt(scene, emblem, t)
          // Hasta en la separación y la salida (pasan junto a la cámara:
          // crecen), menos de 30 px y de 4 % de escala por cuadro.
          expect(Math.abs(s.x - before.x)).toBeLessThan(30)
          expect(Math.abs(s.scale - before.scale)).toBeLessThan(0.04)
          expect(Math.abs(s.alpha - before.alpha)).toBeLessThan(0.12)
          before = s
        }
      }
    })

    it(`${duration} s: los escudos se van del todo poco después del acto`, () => {
      for (const emblem of emblems) {
        expect(emblemAt(scene, emblem, act.end + 0.5 * act.tempo).alpha).toBe(0)
      }
      // El aire de la apertura (carga y portal) tampoco queda pegado al acto siguiente.
      expect(introAirAt(scene, act.end + 1.1)).toBeNull()
    })
  }
})
