import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MotionProvider from '../src/motion/MotionProvider.tsx'
import { installMotionPreferenceMedia, MOTION_PREFERENCE_KEY } from '../src/lib/motionPreference.js'

// Las dos escenas se reemplazan: acá importa qué camino elige la bandera según
// la preferencia y lo que ofrece el navegador, no el dibujo.
const scenes = vi.hoisted(() => ({ webgl: vi.fn(), canvas: vi.fn() }))
vi.mock('../src/components/ui/nationalFlagScene.js', () => ({ createNationalFlagScene: scenes.webgl }))
vi.mock('../src/components/ui/nationalFlagCanvas.js', () => ({ createNationalFlagCanvas: scenes.canvas }))

const NationalFlag = (await import('../src/components/ui/NationalFlag.jsx')).default

const fakeHandle = () => ({
  play: vi.fn(),
  pause: vi.fn(),
  resize: vi.fn(),
  setScroll: vi.fn(),
  setTier: vi.fn(),
  dispose: vi.fn(),
})

const nativeMatchMedia = window.matchMedia
let webglAvailable = true

beforeEach(() => {
  window.localStorage.clear()
  scenes.webgl.mockReset().mockImplementation(async () => fakeHandle())
  scenes.canvas.mockReset().mockImplementation(async () => fakeHandle())
  webglAvailable = true
  // Base: el sistema no pide reducir movimiento. La envoltura de la preferencia
  // se instala encima, como en main.jsx.
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })
  installMotionPreferenceMedia(window)
  window.WebGLRenderingContext = function WebGLRenderingContext() {}
  window.CanvasRenderingContext2D = function CanvasRenderingContext2D() {}
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((type) =>
    String(type).startsWith('webgl') && webglAvailable ? {} : null,
  )
  window.requestIdleCallback = (callback) => {
    callback()
    return 1
  }
  window.cancelIdleCallback = () => {}
  globalThis.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback
    }

    observe() {
      this.callback([{ isIntersecting: true }])
    }

    disconnect() {}
  }
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  }
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.matchMedia = nativeMatchMedia
  delete window.WebGLRenderingContext
  delete window.CanvasRenderingContext2D
  delete window.requestIdleCallback
  delete window.cancelIdleCallback
  delete globalThis.IntersectionObserver
  delete globalThis.ResizeObserver
  delete navigator.connection
})

function renderFlag(preference) {
  if (preference !== 'auto') window.localStorage.setItem(MOTION_PREFERENCE_KEY, preference)
  const view = render(
    <MotionProvider>
      <NationalFlag />
    </MotionProvider>,
  )
  return view.container.querySelector('.national-flag')
}

describe('NationalFlag según la preferencia de animaciones', () => {
  it('en Estética flamea en canvas 2D cuando el navegador no tiene WebGL', async () => {
    webglAvailable = false
    const flag = renderFlag('aesthetic')
    await waitFor(() => expect(flag.dataset.mode).toBe('canvas'))
    expect(scenes.webgl).not.toHaveBeenCalled()
    expect(flag.hasAttribute('data-live')).toBe(true)
  })

  it('en Estética pasa al canvas 2D si la escena WebGL no arranca', async () => {
    scenes.webgl.mockRejectedValue(new Error('sin GPU'))
    const flag = renderFlag('aesthetic')
    await waitFor(() => expect(flag.dataset.mode).toBe('canvas'))
    expect(scenes.webgl).toHaveBeenCalledTimes(1)
  })

  it('en Estética el ahorro de datos no la deja quieta y la escena se ajusta sola', async () => {
    Object.defineProperty(navigator, 'connection', { value: { saveData: true }, configurable: true })
    const flag = renderFlag('aesthetic')
    await waitFor(() => expect(flag.dataset.mode).toBe('webgl'))
    expect(scenes.webgl.mock.calls[0][0]).toMatchObject({ adaptive: true })
  })

  it('en Estética, si la GPU pierde el contexto, sigue flameando en 2D', async () => {
    const flag = renderFlag('aesthetic')
    await waitFor(() => expect(flag.dataset.mode).toBe('webgl'))
    const { onLost } = scenes.webgl.mock.calls[0][0]
    await act(async () => onLost())
    await waitFor(() => expect(flag.dataset.mode).toBe('canvas'))
  })

  it('en Rendimiento queda el cuadro quieto y no carga ninguna escena', async () => {
    const flag = renderFlag('performance')
    await act(async () => {})
    expect(flag.dataset.mode).toBe('still')
    expect(scenes.webgl).not.toHaveBeenCalled()
    expect(scenes.canvas).not.toHaveBeenCalled()
  })

  it('en Automático sin WebGL queda el cuadro quieto (el canvas 2D es solo de Estética)', async () => {
    webglAvailable = false
    const flag = renderFlag('auto')
    await act(async () => {})
    expect(flag.dataset.mode).toBe('still')
    expect(scenes.canvas).not.toHaveBeenCalled()
  })

  it('en Automático con ahorro de datos queda quieta', async () => {
    Object.defineProperty(navigator, 'connection', { value: { saveData: true }, configurable: true })
    const flag = renderFlag('auto')
    await act(async () => {})
    expect(flag.dataset.mode).toBe('still')
    expect(scenes.webgl).not.toHaveBeenCalled()
  })
})
