import { describe, expect, it } from 'vitest'
import { CINEMATIC_PROFILES } from '../src/services/storyDesigns/cinematic.js'
import { cinematicTimeline } from '../src/services/storyDesigns/cinematicTimeline.js'
import {
  CAMERA_PASSES,
  cameraMoveAt,
  cameraPassTimes,
} from '../src/services/storyDesigns/cinematicTransitions.js'
import { storyStillTime } from '../src/services/storyCardService.js'

const FPS = 30

function sceneOf(duration = 15, { profile = 'cinematico', count = true, impact = 1 } = {}) {
  const timeline = cinematicTimeline(duration, { count })
  return {
    timeline,
    end: storyStillTime(duration),
    profile: CINEMATIC_PROFILES[profile],
    options: { impact },
    focus: {
      intro: { x: 540, y: 900 },
      athlete: { x: 540, y: 1150 },
      count: { x: 540, y: 1000 },
      finale: { x: 540, y: 1080 },
    },
  }
}

function framesOf(scene, duration) {
  const total = Math.round(FPS * duration)
  return Array.from({ length: total }, (_, frame) => cameraMoveAt(scene, frame / FPS))
}

describe('gala estética: pases de cámara', () => {
  it('hay un pase por cada acto que entra, con el pico después del cruce', () => {
    for (const duration of [15, 20]) {
      const { timeline } = sceneOf(duration)
      const peaks = cameraPassTimes(timeline)
      const entering = timeline.order.filter((name) => CAMERA_PASSES[name])
      expect(peaks).toHaveLength(entering.length)
      entering.forEach((name, index) => {
        expect(peaks[index]).toBeGreaterThanOrEqual(timeline.acts[name].start)
        expect(peaks[index]).toBeLessThan(timeline.acts[name].impact)
      })
    }
  })

  it('en el pico la cámara empuja y arrastra; lejos de los pases no se mueve', () => {
    const scene = sceneOf()
    for (const peak of cameraPassTimes(scene.timeline)) {
      const move = cameraMoveAt(scene, peak)
      expect(move.active).toBe(true)
      // El pase de la apertura empuja menos (los escudos suben y se tienen
      // que ver subir); los demás, más.
      expect(move.scale).toBeGreaterThan(1.2)
      expect(move.flash).toBeGreaterThan(0.05)
    }
    // A mitad del acto del atleta (entre el aterrizaje y su golpe) no hay pase.
    const { athlete } = scene.timeline.acts
    const quiet = cameraMoveAt(scene, (athlete.start + athlete.impact) / 2 + 0.3)
    expect(quiet.active).toBe(false)
  })

  it('el tramo quieto del final y la imagen fija no se mueven', () => {
    for (const duration of [15, 20]) {
      const scene = sceneOf(duration)
      const still = storyStillTime(duration)
      for (let t = still - 0.6; t <= still + 1e-9; t += 1 / FPS) {
        expect(cameraMoveAt(scene, t).active, `t=${t}`).toBe(false)
      }
    }
  })

  it('el cuadro nunca muestra el borde: la escala no baja de 1 y cubre la sacudida', () => {
    for (const profile of Object.keys(CINEMATIC_PROFILES)) {
      const scene = sceneOf(15, { profile })
      for (const move of framesOf(scene, 15)) {
        expect(move.scale).toBeGreaterThanOrEqual(1)
        if (!move.active) continue
        const margin = ((move.scale - 1) * 1080) / 2
        expect(Math.abs(move.dx)).toBeLessThanOrEqual(margin + 1e-6)
        expect(move.smear).toBeLessThanOrEqual(0.11 + 1e-9)
      }
    }
  })

  it('sin saltos: la escala cambia poco de un cuadro al siguiente', () => {
    const scene = sceneOf(15, { profile: 'intenso' })
    const frames = framesOf(scene, 15)
    for (let i = 1; i < frames.length; i += 1) {
      expect(Math.abs(frames[i].scale - frames[i - 1].scale), `cuadro ${i}`).toBeLessThan(0.2)
    }
  })

  it('el perfil elegante mueve menos que el intenso, y es determinista', () => {
    const peak = cameraPassTimes(sceneOf().timeline)[0]
    const soft = cameraMoveAt(sceneOf(15, { profile: 'elegante' }), peak)
    const hard = cameraMoveAt(sceneOf(15, { profile: 'intenso' }), peak)
    expect(soft.scale).toBeLessThan(hard.scale)
    expect(cameraMoveAt(sceneOf(), 7.4)).toEqual(cameraMoveAt(sceneOf(), 7.4))
  })

  it('sin cuenta, el cierre entra con su pase igual', () => {
    const scene = sceneOf(15, { count: false })
    expect(scene.timeline.acts.count).toBeUndefined()
    expect(cameraPassTimes(scene.timeline)).toHaveLength(2)
  })
})
