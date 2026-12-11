import { describe, expect, it } from 'vitest'
import {
  CURVES,
  cubicBezier,
  envelope,
  smootherstep,
  speedOf,
} from '../src/services/storyDesigns/cinematicMotion.js'

describe('gala estética: curvas de movimiento', () => {
  it('cada curva va de 0 a 1 sin retroceder', () => {
    for (const [name, curve] of Object.entries(CURVES)) {
      expect(curve(0), name).toBe(0)
      expect(curve(1), name).toBe(1)
      let previous = 0
      for (let p = 0; p <= 1.0001; p += 0.01) {
        const value = curve(p)
        expect(value, `${name} en ${p}`).toBeGreaterThanOrEqual(previous - 1e-9)
        previous = value
      }
    }
  })

  it('la cubic-bezier coincide con la de CSS en los puntos conocidos', () => {
    // ease-in-out de CSS: simétrica alrededor del centro.
    const easeInOut = cubicBezier(0.42, 0, 0.58, 1)
    expect(easeInOut(0.5)).toBeCloseTo(0.5, 6)
    expect(easeInOut(0.25) + easeInOut(0.75)).toBeCloseTo(1, 6)
    // linear
    expect(cubicBezier(0, 0, 1, 1)(0.3)).toBeCloseTo(0.3, 6)
  })

  it('el elemento compartido arranca y llega quieto', () => {
    expect(speedOf(smootherstep, 0)).toBeCloseTo(0, 2)
    expect(speedOf(smootherstep, 1)).toBeCloseTo(0, 2)
    expect(speedOf(smootherstep, 0.5)).toBeCloseTo(1, 2)
    // El viaje de cámara también: nunca termina a toda velocidad.
    expect(speedOf(CURVES.move, 1)).toBeLessThan(0.05)
  })

  it('la envolvente sube, se sostiene y se apaga sin saltos', () => {
    const shape = { attack: 0.14, hold: 0.1, decay: 0.6 }
    expect(envelope(0.99, 1, shape)).toBe(0)
    expect(envelope(1.14, 1, shape)).toBeCloseTo(1, 9)
    expect(envelope(1.2, 1, shape)).toBe(1)
    expect(envelope(1.9, 1, shape)).toBe(0)
    // Entre cuadros de 30 fps nunca cambia más de lo que permite su ataque.
    let previous = 0
    for (let t = 1; t <= 2; t += 1 / 30) {
      const value = envelope(t, 1, shape)
      expect(Math.abs(value - previous)).toBeLessThan(0.5)
      previous = value
    }
  })
})
