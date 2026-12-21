// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __resetCompressionFeatureCache,
  ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES,
  COMPRESSION_PROFILES,
  compressAthleteDocumentFile,
  compressImageWithMetrics,
  compressPaymentProofFile,
  getCompressionMetrics,
} from '../src/lib/compressImageFile.js'
import { compressPdfFile } from '../src/lib/compressPdfFile.js'
import { firstImageFile } from '../src/hooks/useImageDrop.js'
import { formatBytesShort, resolveUploadFileType } from '../src/lib/uploadFileUtils.js'
import { validateAthletePaymentProofFile } from '../src/services/athleteProofService.js'
import { validateEventHeroFile, validateEventLogoFile } from '../src/services/eventAdminService.js'
import { validateShopProofFile } from '../src/services/shopOrderService.js'
import { validateShopImageFile } from '../src/services/shopService.js'
import { validateStaffApplicationFile } from '../src/services/staffApplicationService.js'

const MB = 1024 * 1024
const KB = 1024

function makeFakeFile(size, type, name) {
  const file = new File([new Uint8Array(64)], name, { type })
  Object.defineProperty(file, 'size', { value: size, configurable: true })
  return file
}

function mockCanvasEnvironment({
  bitmapWidth = 4000,
  bitmapHeight = 3000,
  bitmapFails = false,
  bitmapImpl = null,
  toBlobImpl,
} = {}) {
  const fillCalls = []
  const drawCalls = []
  const bitmapOptionsSeen = []
  let grayscaleApplied = false
  const originalCreateElement = document.createElement.bind(document)

  const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation((tag) => {
    if (String(tag).toLowerCase() !== 'canvas') return originalCreateElement(tag)
    let isGrayscaleCanvas = false
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        imageSmoothingEnabled: false,
        imageSmoothingQuality: 'low',
        fillStyle: '',
        fillRect(x, y, w, h) {
          fillCalls.push({ fillStyle: this.fillStyle, x, y, w, h })
        },
        drawImage(_src, x, y, w, h) {
          drawCalls.push({ x, y, w, h })
        },
        getImageData() {
          return { data: new Uint8ClampedArray([200, 100, 50, 255]) }
        },
        putImageData() {
          isGrayscaleCanvas = true
          grayscaleApplied = true
        },
      }),
      toBlob(callback, mimeType, quality) {
        const result = toBlobImpl({
          width: canvas.width,
          height: canvas.height,
          mimeType,
          quality,
          grayscale: isGrayscaleCanvas,
        })
        callback(result)
      },
    }
    return canvas
  })

  const originalBitmap = globalThis.createImageBitmap
  globalThis.createImageBitmap = vi.fn(async (input, options) => {
    bitmapOptionsSeen.push(options ?? null)
    if (typeof bitmapImpl === 'function') return bitmapImpl(input, options)
    if (bitmapFails) throw new Error('Out of memory decoding 48MP image')
    return {
      width: bitmapWidth,
      height: bitmapHeight,
      close: vi.fn(),
    }
  })

  return {
    fillCalls,
    drawCalls,
    bitmapOptionsSeen,
    wasGrayscaleApplied: () => grayscaleApplied,
    restore() {
      createElementSpy.mockRestore()
      globalThis.createImageBitmap = originalBitmap
    },
  }
}

beforeEach(() => {
  __resetCompressionFeatureCache()
})

afterEach(() => {
  vi.restoreAllMocks()
  __resetCompressionFeatureCache()
})

describe('motor de compresión adaptativa y métricas', () => {
  it('detecta el bug de Safari/iOS (toBlob webp devuelve PNG) y cae a JPEG real con fondo blanco', async () => {
    const env = mockCanvasEnvironment({
      bitmapWidth: 4032,
      bitmapHeight: 3024,
      toBlobImpl: ({ width, height, mimeType, quality }) => {
        // Safari/iOS ignora image/webp y devuelve un PNG gigante.
        if (mimeType === 'image/webp') {
          return new Blob([new Uint8Array(1800 * KB)], { type: 'image/png' })
        }
        const bytes = Math.max(25 * KB, Math.round((width * height * quality) / 7))
        return new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' })
      },
    })

    try {
      const source = makeFakeFile(6 * MB, 'image/jpeg', 'dni-frente.jpg')
      const prepared = await compressAthleteDocumentFile(source)
      const metrics = getCompressionMetrics(prepared)

      expect(prepared.type).toBe('image/jpeg')
      expect(prepared.name).toBe('dni-frente.jpg')
      expect(prepared.size).toBeLessThanOrEqual(ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES)
      expect(metrics).toMatchObject({
        profile: 'athlete_document',
        originalBytes: 6 * MB,
        outputType: 'image/jpeg',
        webpSupported: false,
        decoder: 'bitmap',
        withinHardLimit: true,
      })
      expect(metrics.savedPercent).toBeGreaterThan(90)
      expect(env.fillCalls.some((call) => call.fillStyle === '#ffffff')).toBe(true)
    } finally {
      env.restore()
    }
  })

  it('usa búsqueda binaria para conservar la máxima calidad dentro del target de bytes', async () => {
    const env = mockCanvasEnvironment({
      bitmapWidth: 2000,
      bitmapHeight: 1500,
      toBlobImpl: ({ mimeType, quality }) => {
        // A q=0.72 pesa 210 KB (>140 KB); a q=0.24 pesa 70 KB; punto dulce ~0.48 (138 KB).
        const bytes = Math.round(quality * 290 * KB)
        return new Blob([new Uint8Array(bytes)], { type: mimeType })
      },
    })

    try {
      const source = makeFakeFile(4 * MB, 'image/jpeg', 'dni.jpg')
      const { file, metrics } = await compressImageWithMetrics(
        source,
        COMPRESSION_PROFILES.athlete_document,
      )

      expect(file.type).toBe('image/webp')
      expect(file.size).toBeLessThanOrEqual(COMPRESSION_PROFILES.athlete_document.targetMaxBytes)
      // Con búsqueda binaria queda cerca del máximo posible (~0.42–0.48), no tirado en 0.24.
      expect(metrics.quality).toBeGreaterThanOrEqual(0.4)
      expect(metrics.outputWidth).toBe(1280)
      expect(metrics.withinTarget).toBe(true)
      expect(metrics.withinHardLimit).toBe(true)
    } finally {
      env.restore()
    }
  })

  it('escala progresivamente fotos muy complejas hasta entrar debajo del tope duro de 400 KB', async () => {
    const env = mockCanvasEnvironment({
      bitmapWidth: 8000,
      bitmapHeight: 6000,
      toBlobImpl: ({ width, height, mimeType, quality }) => {
        // Foto muy ruidosa: a 1280px incluso en q=0.24 supera 400 KB, pero a 680px/540px entra.
        const bytes = Math.round(width * height * (0.65 + quality) * 0.55)
        return new Blob([new Uint8Array(bytes)], { type: mimeType })
      },
    })

    try {
      const source = makeFakeFile(14 * MB, 'image/jpeg', 'dni-48mp.jpg')
      const prepared = await compressAthleteDocumentFile(source)
      const metrics = getCompressionMetrics(prepared)

      expect(prepared.size).toBeLessThanOrEqual(ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES)
      expect(metrics.outputWidth).toBeLessThan(1280)
      expect(metrics.withinHardLimit).toBe(true)
    } finally {
      env.restore()
    }
  })

  it('usa HTMLImageElement como fallback cuando createImageBitmap falla por memoria', async () => {
    const env = mockCanvasEnvironment({
      bitmapFails: true,
      toBlobImpl: ({ mimeType }) => new Blob([new Uint8Array(90 * KB)], { type: mimeType }),
    })

    const originalImage = globalThis.Image
    const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fallback-dni')
    const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    class FakeImage {
      constructor() {
        this.naturalWidth = 3000
        this.naturalHeight = 2000
      }
      set src(_value) {
        queueMicrotask(() => this.onload?.())
      }
      async decode() {}
    }
    globalThis.Image = FakeImage

    try {
      const source = makeFakeFile(7 * MB, 'image/jpeg', 'dni-fallback.jpg')
      const { file, metrics } = await compressImageWithMetrics(
        source,
        COMPRESSION_PROFILES.athlete_document,
      )

      expect(file.size).toBe(90 * KB)
      expect(metrics.decoder).toBe('img')
      expect(metrics.originalWidth).toBe(3000)
      expect(createObjectURLSpy).toHaveBeenCalledTimes(1)
      expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:fallback-dni')
    } finally {
      globalThis.Image = originalImage
      env.restore()
    }
  })

  it('convierte un HEIC chico aunque el archivo convertido pese unos bytes más que el HEIC', async () => {
    const env = mockCanvasEnvironment({
      bitmapWidth: 1000,
      bitmapHeight: 750,
      toBlobImpl: ({ mimeType }) => new Blob([new Uint8Array(65 * KB)], { type: mimeType }),
    })

    try {
      const heic = makeFakeFile(45 * KB, 'image/heic', 'dni-iphone.heic')
      const prepared = await compressAthleteDocumentFile(heic)

      expect(prepared.type).toBe('image/webp')
      expect(prepared.name).toBe('dni-iphone.webp')
      expect(prepared.size).toBe(65 * KB)
    } finally {
      env.restore()
    }
  })

  it('evita recomprimir dos veces el mismo archivo ya preparado para el mismo perfil', async () => {
    let calls = 0
    const env = mockCanvasEnvironment({
      bitmapWidth: 2000,
      bitmapHeight: 1500,
      toBlobImpl: ({ mimeType }) => {
        calls += 1
        return new Blob([new Uint8Array(95 * KB)], { type: mimeType })
      },
    })

    try {
      const source = makeFakeFile(5 * MB, 'image/jpeg', 'dni.jpg')
      const first = await compressImageWithMetrics(source, COMPRESSION_PROFILES.athlete_document)
      const callsAfterFirst = calls
      const second = await compressImageWithMetrics(
        first.file,
        COMPRESSION_PROFILES.athlete_document,
      )

      expect(second.file).toBe(first.file)
      expect(calls).toBe(callsAfterFirst)
    } finally {
      env.restore()
    }
  })

  it('decodifica fotos gigantes (> 6 MB) con downscale nativo para cuidar la RAM del celular', async () => {
    const env = mockCanvasEnvironment({
      bitmapWidth: 2560,
      bitmapHeight: 1920,
      toBlobImpl: ({ mimeType }) => new Blob([new Uint8Array(110 * KB)], { type: mimeType }),
    })

    try {
      const giant = makeFakeFile(42 * MB, 'image/jpeg', 'foto-200mp.jpg')
      const { file, metrics } = await compressImageWithMetrics(
        giant,
        COMPRESSION_PROFILES.athlete_document,
      )

      expect(file.size).toBe(110 * KB)
      expect(env.bitmapOptionsSeen[0]).toMatchObject({ resizeWidth: 2560 })
      expect(metrics.decoder).toBe('bitmap-scaled')
    } finally {
      env.restore()
    }
  })

  it('convierte un HEIC usando el decodificador lazy cuando el navegador no lo soporta nativamente', async () => {
    const env = mockCanvasEnvironment({
      bitmapImpl: async (input) => {
        // El browser nativo (Chrome Windows/Android) falla al abrir HEIC, pero sí abre el JPEG convertido.
        if (input?.type === 'image/heic') throw new Error('HEIC unsupported natively')
        return { width: 3000, height: 2250, close: vi.fn() }
      },
      toBlobImpl: ({ mimeType }) => new Blob([new Uint8Array(120 * KB)], { type: mimeType }),
    })

    try {
      const heic = makeFakeFile(8 * MB, 'image/heic', 'dni-iphone.heic')
      const heicConverter = vi.fn(async () => new Blob([new Uint8Array(100 * KB)], { type: 'image/jpeg' }))
      const { file, metrics } = await compressImageWithMetrics(heic, {
        ...COMPRESSION_PROFILES.athlete_document,
        heicConverter,
      })

      expect(heicConverter).toHaveBeenCalledTimes(1)
      expect(file.type).toBe('image/webp')
      expect(file.size).toBe(120 * KB)
      expect(metrics.decoder).toBe('heic')
    } finally {
      env.restore()
    }
  })

  it('aplica rescate en escala de grises en documentos antes de destruir la resolución', async () => {
    const env = mockCanvasEnvironment({
      bitmapWidth: 3000,
      bitmapHeight: 2000,
      toBlobImpl: ({ mimeType, grayscale }) => {
        // En color siempre excede 400 KB; en escala de grises baja cómodamente a 210 KB.
        const bytes = grayscale ? 210 * KB : 450 * KB
        return new Blob([new Uint8Array(bytes)], { type: mimeType })
      },
    })

    try {
      const noisyDoc = makeFakeFile(12 * MB, 'image/jpeg', 'certificado-ruidoso.jpg')
      const { file, metrics } = await compressImageWithMetrics(
        noisyDoc,
        COMPRESSION_PROFILES.athlete_document,
      )

      expect(env.wasGrayscaleApplied()).toBe(true)
      expect(file.size).toBeLessThanOrEqual(ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES)
      expect(metrics.grayscale).toBe(true)
      expect(metrics.outputWidth).toBeGreaterThanOrEqual(540)
    } finally {
      env.restore()
    }
  })

  it('comprime automáticamente un PDF pesado de 1 página (certificado/DNI) a imagen liviana', async () => {
    const env = mockCanvasEnvironment({
      bitmapWidth: 1400,
      bitmapHeight: 1980,
      toBlobImpl: ({ mimeType }) => new Blob([new Uint8Array(115 * KB)], { type: mimeType }),
    })

    try {
      const heavyPdf = makeFakeFile(5 * MB, 'application/pdf', 'certificado-medico.pdf')
      const pageFile = makeFakeFile(800 * KB, 'image/png', 'certificado-p1.png')
      const outcome = await compressPdfFile(heavyPdf, {
        profile: 'athlete_document',
        maxBytes: ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES,
        hardMaxBytes: 380 * KB,
        targetMaxBytes: 140 * KB,
        preferImageForSinglePage: true,
        pageRenderer: async () => [{ file: pageFile, widthPt: 595, heightPt: 842 }],
      })

      expect(outcome.file).toBeInstanceOf(File)
      expect(outcome.file.type).toBe('image/webp')
      expect(outcome.file.name).toBe('certificado-medico.webp')
      expect(outcome.file.size).toBeLessThanOrEqual(ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES)
      expect(outcome.metrics).toMatchObject({
        pages: 1,
        withinHardLimit: true,
      })
      expect(outcome.metrics.savedPercent).toBeGreaterThan(95)
    } finally {
      env.restore()
    }
  })

  it('comprime automáticamente un PDF multi-página y lo reensambla como PDF liviano con jsPDF', async () => {
    // JPEG real 1x1 mínimo para que jsPDF lo embeba sin errores de parser.
    const tinyJpegBytes = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00,
      0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0x08, 0x06, 0x06, 0x07, 0x06,
      0x05, 0x08, 0x07, 0x07, 0x07, 0x09, 0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d, 0x0c, 0x0b, 0x0b,
      0x0c, 0x19, 0x12, 0x13, 0x0f, 0x14, 0x1d, 0x1a, 0x1f, 0x1e, 0x1d, 0x1a, 0x1c, 0x1c, 0x20,
      0x24, 0x2e, 0x27, 0x20, 0x22, 0x2c, 0x23, 0x1c, 0x1c, 0x28, 0x37, 0x29, 0x2c, 0x30, 0x31,
      0x34, 0x34, 0x34, 0x1f, 0x27, 0x39, 0x3d, 0x38, 0x32, 0x3c, 0x2e, 0x33, 0x34, 0x32, 0xff,
      0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00,
      0x14, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x09, 0xff, 0xc4, 0x00, 0x14, 0x10, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xda, 0x00, 0x08,
      0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x7f, 0x00, 0xff, 0xd9,
    ])
    const env = mockCanvasEnvironment({
      bitmapWidth: 1000,
      bitmapHeight: 1400,
      toBlobImpl: () => new Blob([tinyJpegBytes], { type: 'image/jpeg' }),
    })

    try {
      const heavyMultiPdf = makeFakeFile(7 * MB, 'application/pdf', 'autorizacion-tutor.pdf')
      const p1 = makeFakeFile(600 * KB, 'image/png', 'p1.png')
      const p2 = makeFakeFile(600 * KB, 'image/png', 'p2.png')
      const outcome = await compressPdfFile(heavyMultiPdf, {
        profile: 'athlete_document',
        maxBytes: ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES,
        hardMaxBytes: 380 * KB,
        targetMaxBytes: 160 * KB,
        preferImageForSinglePage: true,
        pageRenderer: async () => [
          { file: p1, widthPt: 595, heightPt: 842 },
          { file: p2, widthPt: 595, heightPt: 842 },
        ],
      })

      expect(outcome.file).toBeInstanceOf(File)
      expect(outcome.file.type).toBe('application/pdf')
      expect(outcome.file.name).toBe('autorizacion-tutor.pdf')
      expect(outcome.file.size).toBeLessThanOrEqual(ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES)
      expect(outcome.metrics).toMatchObject({
        pages: 2,
        outputType: 'application/pdf',
        withinHardLimit: true,
      })
    } finally {
      env.restore()
    }
  })

  it('compressPaymentProofFile y compressAthleteDocumentFile delegan PDFs pesados al compresor', async () => {
    const compressedResult = makeFakeFile(140 * KB, 'image/webp', 'doc.webp')
    const heavyDocPdf = makeFakeFile(3 * MB, 'application/pdf', 'dni.pdf')
    const heavyProofPdf = makeFakeFile(4 * MB, 'application/pdf', 'comprobante.pdf')

    const docOut = await compressAthleteDocumentFile(heavyDocPdf, {
      pdfCompressor: async () => ({ file: compressedResult, metrics: null }),
    })
    const proofOut = await compressPaymentProofFile(heavyProofPdf, {
      pdfCompressor: async () => ({ file: compressedResult, metrics: null }),
    })

    expect(docOut).toBe(compressedResult)
    expect(proofOut).toBe(compressedResult)
  })
})

describe('normalización de tipos y topes de entrada en todos los flujos de subida', () => {
  it('resuelve cualquier imagen (MIME image/*, extensiones sin MIME y aliases móviles)', () => {
    expect(resolveUploadFileType({ type: '', name: 'IMG_1024.JPG' })).toBe('image/jpeg')
    expect(resolveUploadFileType({ type: '', name: 'foto.jfif' })).toBe('image/jpeg')
    expect(resolveUploadFileType({ type: '', name: 'scan.tiff' })).toBe('image/tiff')
    expect(resolveUploadFileType({ type: 'image/jxl', name: 'foto.jxl' })).toBe('image/jxl')
    expect(resolveUploadFileType({ type: 'image/jpg', name: 'foto' })).toBe('image/jpeg')
    expect(resolveUploadFileType({ type: 'image/x-png', name: 'captura' })).toBe('image/png')
    expect(resolveUploadFileType({ type: '', name: 'comprobante.PDF' })).toBe('application/pdf')
    expect(resolveUploadFileType({ type: '', name: 'comprobante.PDF' }, { allowPdf: false })).toBe(
      '',
    )
    expect(firstImageFile({ files: [{ type: '', name: 'logo.webp' }] })?.name).toBe('logo.webp')
    expect(
      validateEventLogoFile(makeFakeFile(18 * MB, 'image/tiff', 'logo-imprenta.tiff')),
    ).toMatchObject({ ok: true, contentType: 'image/tiff' })
    expect(
      validateEventHeroFile(makeFakeFile(22 * MB, 'image/heic', 'portada.heic')),
    ).toMatchObject({ ok: true, contentType: 'image/heic' })
    expect(formatBytesShort(92 * KB)).toBe('92 KB')
    expect(formatBytesShort(4.2 * MB)).toBe('4,2 MB')
  })

  it('athleteProofService acepta fotos y PDFs pesados para comprimir y corta > 100 MB PDF', () => {
    expect(
      validateAthletePaymentProofFile(makeFakeFile(6 * MB, 'image/jpeg', 'transferencia.jpg')),
    ).toMatchObject({ ok: true, contentType: 'image/jpeg' })
    expect(
      validateAthletePaymentProofFile(makeFakeFile(4 * MB, '', 'captura.PNG')),
    ).toMatchObject({ ok: true, contentType: 'image/png' })
    expect(
      validateAthletePaymentProofFile(makeFakeFile(6 * MB, 'application/pdf', 'recibo.pdf')),
    ).toMatchObject({ ok: true, contentType: 'application/pdf' })
    expect(
      validateAthletePaymentProofFile(makeFakeFile(101 * MB, 'application/pdf', 'gigante.pdf'))
        .error,
    ).toMatch(/100 MB/)
  })

  it('staffApplicationService acepta fotos y PDFs pesados para comprimir y corta > 100 MB PDF', () => {
    expect(
      validateStaffApplicationFile(makeFakeFile(9 * MB, 'image/jpeg', 'selfie.jpg')),
    ).toMatchObject({ ok: true, contentType: 'image/jpeg' })
    expect(
      validateStaffApplicationFile(makeFakeFile(12 * MB, 'application/pdf', 'antecedentes.pdf')),
    ).toMatchObject({ ok: true, contentType: 'application/pdf' })
    expect(
      validateStaffApplicationFile(makeFakeFile(101 * MB, 'application/pdf', 'antecedentes.pdf'))
        .error,
    ).toMatch(/100 MB/)
  })

  it('shopOrderService y shopService aceptan imágenes y PDFs grandes antes de comprimir', () => {
    expect(
      validateShopProofFile(makeFakeFile(7 * MB, 'image/jpeg', 'comp.jpg')),
    ).toMatchObject({ ok: true, contentType: 'image/jpeg' })
    expect(
      validateShopProofFile(makeFakeFile(6 * MB, 'application/pdf', 'comp.pdf')),
    ).toMatchObject({ ok: true, contentType: 'application/pdf' })
    expect(
      validateShopProofFile(makeFakeFile(101 * MB, 'application/pdf', 'comp.pdf')).error,
    ).toMatch(/100 MB/)
    expect(
      validateShopImageFile(makeFakeFile(35 * MB, 'image/png', 'remera.png')),
    ).toMatchObject({ ok: true, contentType: 'image/png' })
  })
})
