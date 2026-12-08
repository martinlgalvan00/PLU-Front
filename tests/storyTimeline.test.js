import { describe, expect, it } from 'vitest'
import { STORY_STILL_TIME, STORY_TIMELINE } from '../src/services/storyCardService.js'

describe('línea de tiempo del video de historias', () => {
  it('la imagen fija es exactamente el último cuadro del video', () => {
    const frames = Math.round(STORY_TIMELINE.fps * STORY_TIMELINE.duration)
    // El video dibuja los cuadros 0..frames-1 en frame / fps: el último cae en
    // STORY_STILL_TIME, que es el instante que usa el PNG.
    expect((frames - 1) / STORY_TIMELINE.fps).toBeCloseTo(STORY_STILL_TIME, 10)
    expect(STORY_STILL_TIME).toBeLessThan(STORY_TIMELINE.duration)
  })

  it('dura lo suficiente para la apertura, el cartel y un tramo armado', () => {
    // Sello 0–2,2 s, cartel hasta ~4,6 s y al menos dos segundos quieto.
    expect(STORY_TIMELINE.duration).toBeGreaterThanOrEqual(6.5)
    expect(STORY_TIMELINE.duration).toBeLessThanOrEqual(8)
  })
})
