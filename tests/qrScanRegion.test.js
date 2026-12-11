import { describe, expect, it } from 'vitest'
import { QR_SCAN_CYCLE, qrScanInversion, qrScanRegion } from '../src/lib/qrScanRegion.js'

describe('qrScanRegion', () => {
  it('pasada 0: el cuadro entero, lado largo a 480', () => {
    expect(qrScanRegion(1280, 720, 0)).toEqual({ sx: 0, sy: 0, sw: 1280, sh: 720, dw: 480, dh: 270 })
  })

  it('pasada 1: el centro de 360 sin reducir (QR lejano)', () => {
    expect(qrScanRegion(1280, 720, 1)).toEqual({ sx: 460, sy: 180, sw: 360, sh: 360, dw: 360, dh: 360 })
  })

  it('pasada 2: el cuadro entero a 640', () => {
    expect(qrScanRegion(1280, 720, 2)).toEqual({ sx: 0, sy: 0, sw: 1280, sh: 720, dw: 640, dh: 360 })
  })

  it('pasada 3: el centro de 720 reducido a 480', () => {
    expect(qrScanRegion(1280, 720, 3)).toEqual({ sx: 280, sy: 0, sw: 720, sh: 720, dw: 480, dh: 480 })
  })

  it('el ciclo se repite', () => {
    expect(qrScanRegion(1280, 720, QR_SCAN_CYCLE + 1)).toEqual(qrScanRegion(1280, 720, 1))
  })

  it('cuadro vertical: mismo costo, medido sobre el lado largo', () => {
    expect(qrScanRegion(720, 1280, 0)).toEqual({ sx: 0, sy: 0, sw: 720, sh: 1280, dw: 270, dh: 480 })
    expect(qrScanRegion(720, 1280, 3)).toEqual({ sx: 0, sy: 280, sw: 720, sh: 720, dw: 480, dh: 480 })
  })

  it('con una cámara chica nada se sale del cuadro ni se agranda', () => {
    expect(qrScanRegion(640, 360, 2)).toEqual({ sx: 0, sy: 0, sw: 640, sh: 360, dw: 640, dh: 360 })
    expect(qrScanRegion(640, 360, 3)).toEqual({ sx: 140, sy: 0, sw: 360, sh: 360, dw: 360, dh: 360 })
  })
})

describe('qrScanInversion', () => {
  it('uno de cada cuatro ciclos busca el QR invertido', () => {
    const modes = Array.from({ length: QR_SCAN_CYCLE * 4 }, (_, pass) => qrScanInversion(pass))
    expect(modes.filter((mode) => mode === 'onlyInvert')).toHaveLength(QR_SCAN_CYCLE)
    expect(modes.slice(0, QR_SCAN_CYCLE * 3).every((mode) => mode === 'dontInvert')).toBe(true)
  })
})
