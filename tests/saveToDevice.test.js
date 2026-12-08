import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/eventCardService.js', () => ({ downloadCard: vi.fn() }))

const { downloadCard } = await import('../src/services/eventCardService.js')
const { isAppleMobile, resolveSaveTarget, saveToDevice } =
  await import('../src/services/saveToDeviceService.js')

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const IPAD_DESKTOP =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'
const ANDROID =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36'

const video = { blob: new Blob(['x'], { type: 'video/mp4' }), filename: 'historia.mp4' }

function setDevice({ ua, touch = 0, share = null, canShare = null }) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua)
  Object.defineProperty(navigator, 'maxTouchPoints', { value: touch, configurable: true })
  Object.defineProperty(navigator, 'share', { value: share ?? undefined, configurable: true })
  Object.defineProperty(navigator, 'canShare', { value: canShare ?? undefined, configurable: true })
}

beforeEach(() => vi.mocked(downloadCard).mockClear())
afterEach(() => vi.restoreAllMocks())

describe('isAppleMobile', () => {
  it('reconoce iPhone y el iPad que se presenta como Mac', () => {
    expect(isAppleMobile(IPHONE, 5)).toBe(true)
    expect(isAppleMobile(IPAD_DESKTOP, 5)).toBe(true)
    expect(isAppleMobile(IPAD_DESKTOP, 0)).toBe(false)
    expect(isAppleMobile(ANDROID, 5)).toBe(false)
  })
})

describe('saveToDevice', () => {
  it('en iPhone abre la hoja nativa con el archivo solo, sin texto (así aparece «Guardar video»)', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    setDevice({ ua: IPHONE, touch: 5, share, canShare: () => true })

    expect(resolveSaveTarget()).toBe('photos')
    const result = await saveToDevice(video)

    expect(result).toEqual({ target: 'photos', outcome: 'opened' })
    expect(share).toHaveBeenCalledTimes(1)
    const payload = share.mock.calls[0][0]
    expect(Object.keys(payload)).toEqual(['files'])
    expect(payload.files[0].name).toBe('historia.mp4')
    expect(payload.files[0].type).toBe('video/mp4')
    expect(downloadCard).not.toHaveBeenCalled()
  })

  it('en iPhone, cerrar la hoja no descarga nada', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('cancel', 'AbortError'))
    setDevice({ ua: IPHONE, touch: 5, share, canShare: () => true })

    expect(await saveToDevice(video)).toEqual({ target: 'photos', outcome: 'cancelled' })
    expect(downloadCard).not.toHaveBeenCalled()
  })

  it('en iPhone, si la hoja falla, cae en la descarga', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('nope', 'NotAllowedError'))
    setDevice({ ua: IPHONE, touch: 5, share, canShare: () => true })

    expect(await saveToDevice(video)).toEqual({ target: 'download', outcome: 'saved' })
    expect(downloadCard).toHaveBeenCalledWith(video.blob, 'historia.mp4')
  })

  it('en un iOS que no comparte el archivo, descarga', async () => {
    setDevice({ ua: IPHONE, touch: 5, share: vi.fn(), canShare: () => false })

    expect(resolveSaveTarget(new File(['x'], 'h.mp4', { type: 'video/mp4' }))).toBe('download')
    expect((await saveToDevice(video)).target).toBe('download')
    expect(downloadCard).toHaveBeenCalledTimes(1)
  })

  it('en Android descarga directo (queda en la galería, álbum Descargas)', async () => {
    const share = vi.fn()
    setDevice({ ua: ANDROID, touch: 5, share, canShare: () => true })

    expect(await saveToDevice(video)).toEqual({ target: 'gallery', outcome: 'saved' })
    expect(share).not.toHaveBeenCalled()
    expect(downloadCard).toHaveBeenCalledWith(video.blob, 'historia.mp4')
  })

  it('en la computadora es una descarga común', async () => {
    setDevice({ ua: WINDOWS })

    expect(await saveToDevice(video)).toEqual({ target: 'download', outcome: 'saved' })
    expect(downloadCard).toHaveBeenCalledTimes(1)
  })
})

describe('saveToDevice con retryOnGesture', () => {
  it('iOS rechaza la hoja por tiempo: pide un segundo toque en vez de mandar a Archivos', async () => {
    const share = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('gesto'), { name: 'NotAllowedError' }))
    setDevice({ ua: IPHONE, touch: 5, share, canShare: () => true })
    const result = await saveToDevice(video, { retryOnGesture: true })
    expect(result).toEqual({ target: 'photos', outcome: 'needs-gesture' })
    expect(downloadCard).not.toHaveBeenCalled()
  })

  it('sin la opción conserva el comportamiento de siempre: descarga a Archivos', async () => {
    const share = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('gesto'), { name: 'NotAllowedError' }))
    setDevice({ ua: IPHONE, touch: 5, share, canShare: () => true })
    const result = await saveToDevice(video)
    expect(result).toEqual({ target: 'download', outcome: 'saved' })
    expect(downloadCard).toHaveBeenCalledTimes(1)
  })
})
