import { describe, expect, it } from 'vitest'
import { qrScanRegion } from '../src/lib/qrScanRegion.js'

describe('qrScanRegion', () => {
  it('pasada par: el cuadro entero reducido a 480 de ancho', () => {
    expect(qrScanRegion(1280, 720, 0)).toEqual({ sx: 0, sy: 0, sw: 1280, sh: 720, dw: 480, dh: 270 })
  })

  it('pasada impar: el centro sin reducir', () => {
    expect(qrScanRegion(1280, 720, 1)).toEqual({ sx: 400, sy: 120, sw: 480, sh: 480, dw: 480, dh: 480 })
  })

  it('con una cámara chica el centro no se sale del cuadro', () => {
    expect(qrScanRegion(640, 360, 3)).toEqual({ sx: 140, sy: 0, sw: 360, sh: 360, dw: 360, dh: 360 })
  })
})
