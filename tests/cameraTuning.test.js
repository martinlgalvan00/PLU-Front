import { describe, expect, it } from 'vitest'
import {
  doorCameraConstraints,
  doorZoomRange,
  supportsContinuousFocus,
} from '../src/lib/cameraTuning.js'

describe('doorZoomRange', () => {
  it('ofrece 2× cuando la cámara llega', () => {
    expect(doorZoomRange({ zoom: { min: 1, max: 8, step: 0.1 } })).toEqual({ min: 1, target: 2 })
  })

  it('se queda en el máximo de la cámara si no llega a 2×', () => {
    expect(doorZoomRange({ zoom: { min: 1, max: 1.6 } })).toEqual({ min: 1, target: 1.6 })
  })

  it('sin zoom real (o sin declararlo) no hay botón', () => {
    expect(doorZoomRange({ zoom: { min: 1, max: 1.1 } })).toBeNull()
    expect(doorZoomRange({})).toBeNull()
    expect(doorZoomRange(undefined)).toBeNull()
    expect(doorZoomRange({ zoom: { min: 1 } })).toBeNull()
  })

  it('cae en un paso que la cámara acepta', () => {
    expect(doorZoomRange({ zoom: { min: 1, max: 10, step: 0.3 } })).toEqual({ min: 1, target: 1.9 })
    expect(doorZoomRange({ zoom: { min: 1, max: 10, step: 0.5 } })).toEqual({ min: 1, target: 2 })
  })

  it('respeta un mínimo distinto de 1', () => {
    expect(doorZoomRange({ zoom: { min: 0.5, max: 10 } })).toEqual({ min: 0.5, target: 2 })
  })
})

describe('doorCameraConstraints', () => {
  it('manda linterna, enfoque y zoom juntos, cada uno en su conjunto', () => {
    expect(doorCameraConstraints({ torch: true, focusContinuous: true, zoom: 2 })).toEqual([
      { torch: true },
      { focusMode: 'continuous' },
      { zoom: 2 },
    ])
  })

  it('no pide lo que no se pasó', () => {
    expect(doorCameraConstraints({ zoom: 1 })).toEqual([{ zoom: 1 }])
    expect(doorCameraConstraints({ torch: false })).toEqual([{ torch: false }])
    expect(doorCameraConstraints()).toEqual([])
  })
})

describe('supportsContinuousFocus', () => {
  it('lee focusMode de las capacidades', () => {
    expect(supportsContinuousFocus({ focusMode: ['manual', 'continuous'] })).toBe(true)
    expect(supportsContinuousFocus({ focusMode: ['manual'] })).toBe(false)
    expect(supportsContinuousFocus(undefined)).toBe(false)
  })
})
