import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const createChalkFieldScene = vi.fn()
vi.mock('../src/components/layout/chalkField/chalkFieldScene.js', () => ({
  createChalkFieldScene,
}))

const ChalkField = (await import('../src/components/layout/chalkField/ChalkField.jsx')).default

const originalMatchMedia = window.matchMedia
const originalIntersectionObserver = globalThis.IntersectionObserver
const originalGetContext = HTMLCanvasElement.prototype.getContext
let observers = []

class IntersectionObserverStub {
  constructor(callback, options) {
    this.callback = callback
    this.options = options
    observers.push(this)
  }
  observe(element) {
    this.element = element
  }
  disconnect() {
    this.disconnected = true
  }
}

function stubReducedMotion(reduce) {
  window.matchMedia = (query) => ({
    matches: query.includes('reduce') ? reduce : false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })
}

function renderInCta() {
  const utils = render(
    <div className="institutional-footer__cta" data-testid="cta">
      <ChalkField />
      <h2 className="institutional-footer__cta-title">Empezá tu recorrido.</h2>
    </div>,
  )
  const host = utils.getByTestId('cta')
  // jsdom no tiene layout: el cierre "está" en pantalla y renderizado.
  host.getClientRects = () => [{}]
  host.getBoundingClientRect = () => ({ top: 100, bottom: 500 })
  return { ...utils, host }
}

function intersect(isIntersecting) {
  act(() => {
    observers
      .filter((observer) => !observer.disconnected)
      .forEach((observer) => observer.callback([{ isIntersecting }]))
  })
}

beforeEach(() => {
  observers = []
  vi.useFakeTimers()
  globalThis.IntersectionObserver = IntersectionObserverStub
  // jsdom no tiene WebGL: getContext devuelve null como un equipo sin soporte.
  HTMLCanvasElement.prototype.getContext = () => null
  stubReducedMotion(false)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  window.matchMedia = originalMatchMedia
  globalThis.IntersectionObserver = originalIntersectionObserver
  HTMLCanvasElement.prototype.getContext = originalGetContext
  createChalkFieldScene.mockClear()
})

describe('ChalkField', () => {
  it('la entrada del texto espera a que el cierre quede en pantalla, no un paso fugaz', () => {
    const { host } = renderInCta()
    expect(host.dataset.reveal).toBe('pending')

    // El footer pasa por la pantalla mientras la ruta monta sus secciones.
    intersect(true)
    act(() => vi.advanceTimersByTime(100))
    intersect(false)
    act(() => vi.advanceTimersByTime(400))
    expect(host.dataset.reveal).toBe('pending')

    intersect(true)
    act(() => vi.advanceTimersByTime(300))
    expect(host.dataset.reveal).toBe('in')
  })

  it('oculto (Nacional lo esconde con display: none) no cuenta como visto', () => {
    const { host } = renderInCta()
    host.getClientRects = () => []
    intersect(true)
    act(() => vi.advanceTimersByTime(400))
    expect(host.dataset.reveal).toBe('pending')
  })

  it('con "reducir movimiento" el texto nunca se oculta y no hay escena', () => {
    stubReducedMotion(true)
    const { host } = renderInCta()
    expect(host.dataset.reveal).toBeUndefined()
    expect(host.dataset.scene).toBeUndefined()
    intersect(true)
    act(() => vi.advanceTimersByTime(400))
    expect(createChalkFieldScene).not.toHaveBeenCalled()
  })

  it('sin WebGL no pide Three.js: queda la foto del magnesio', () => {
    const { host } = renderInCta()
    intersect(true)
    act(() => vi.advanceTimersByTime(400))
    expect(createChalkFieldScene).not.toHaveBeenCalled()
    expect(host.dataset.scene).toBeUndefined()
  })
})
