import { describe, expect, it } from 'vitest'
import { createNativeQrDetector } from '../src/lib/nativeQrDetector.js'

function fakeDetector(formats, { throws = false } = {}) {
  return class {
    static async getSupportedFormats() {
      if (throws) throw new Error('sin servicio')
      return formats
    }
    constructor(options) {
      this.options = options
    }
  }
}

describe('detector nativo de QR', () => {
  it('sin BarcodeDetector usa jsQR', async () => {
    expect(await createNativeQrDetector({})).toBeUndefined()
  })
  it('lo usa si declara qr_code', async () => {
    const detector = await createNativeQrDetector({ BarcodeDetector: fakeDetector(['qr_code', 'ean_13']) })
    expect(detector.options).toEqual({ formats: ['qr_code'] })
  })
  it('no lo usa si no declara qr_code (Android sin el modelo)', async () => {
    expect(await createNativeQrDetector({ BarcodeDetector: fakeDetector(['ean_13']) })).toBeUndefined()
    expect(await createNativeQrDetector({ BarcodeDetector: fakeDetector([]) })).toBeUndefined()
  })
  it('si preguntar los formatos falla, usa jsQR', async () => {
    expect(await createNativeQrDetector({ BarcodeDetector: fakeDetector([], { throws: true }) })).toBeUndefined()
  })
})
