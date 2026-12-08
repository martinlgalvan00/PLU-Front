import { describe, expect, it } from 'vitest'
import { STORY_TIMELINE, storySceneTime } from '../src/services/storyCardService.js'

describe('línea de tiempo del video de historias', () => {
  it('arranca con la apertura ya armada y termina en la pieza quieta', () => {
    // El primer cuadro cae después de la apertura (logos y titular completos).
    expect(storySceneTime(0)).toBeCloseTo(1.9)
    // El último cuadro es el final de la escena: el mismo dibujo que el PNG.
    expect(storySceneTime(STORY_TIMELINE.duration)).toBeCloseTo(8)
  })

  it('avanza siempre hacia adelante', () => {
    let previous = -Infinity
    for (let t = 0; t <= STORY_TIMELINE.duration; t += 1 / STORY_TIMELINE.fps) {
      const scene = storySceneTime(t)
      expect(scene).toBeGreaterThan(previous)
      previous = scene
    }
  })
})
