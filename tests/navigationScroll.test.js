import { afterEach, describe, expect, it, vi } from 'vitest'
import { getTransitionDirection, restoreScrollWhenReady, scrollWindowTo } from '../src/lib/navigation.js'

/**
 * Cambio de ruta: el scroll sube en seco, nunca suave. El documento tiene
 * `scroll-behavior: smooth` y Chrome lo usaba aunque se pisara con un estilo
 * inline justo antes: ~700ms de scroll arrastraban la página saliente y la
 * entrante. Al volver atrás, la posición guardada se restaura aunque la
 * página que vuelve todavía no tenga altura.
 */

function setScrollHeight(value) {
  Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value })
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  delete document.documentElement.scrollHeight
})

describe('scrollWindowTo', () => {
  it('pide un salto instantáneo explícito y deja el estilo como estaba', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    document.documentElement.style.scrollBehavior = 'smooth'
    scrollWindowTo(320)
    expect(scrollTo).toHaveBeenCalledWith({ top: 320, left: 0, behavior: 'instant' })
    expect(document.documentElement.style.scrollBehavior).toBe('smooth')
    document.documentElement.style.scrollBehavior = ''
  })
})

describe('restoreScrollWhenReady', () => {
  it('reintenta por cuadro hasta que la página que vuelve alcanza la posición', () => {
    const frames = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })

    // La saliente todavía montada: el documento es corto.
    setScrollHeight(1800)
    restoreScrollWhenReady(1400)
    expect(scrollTo).toHaveBeenCalledTimes(1)
    expect(frames).toHaveLength(1)

    // Montó la que vuelve: alcanza y deja de reintentar.
    setScrollHeight(7800)
    frames.shift()()
    expect(scrollTo).toHaveBeenCalledTimes(2)
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 1400, left: 0, behavior: 'instant' })
    expect(frames).toHaveLength(0)
  })

  it('si la persona scrollea, no le pelea la posición', () => {
    const frames = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
    setScrollHeight(1200)

    restoreScrollWhenReady(1400)
    window.dispatchEvent(new Event('wheel'))
    frames.shift()?.()
    expect(scrollTo).toHaveBeenCalledTimes(1)
  })

  it('la cancelación (nueva navegación) corta la espera', () => {
    const frames = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
    setScrollHeight(1200)

    const cancel = restoreScrollWhenReady(1400)
    cancel()
    frames.shift()?.()
    expect(scrollTo).toHaveBeenCalledTimes(1)
  })
})

describe('getTransitionDirection', () => {
  it('sigue el orden de las pestañas mobile: Calendario (Nacional) → Resultados → Tienda', () => {
    expect(getTransitionDirection('national', 'results')).toBe('forward')
    expect(getTransitionDirection('results', 'national')).toBe('back')
    expect(getTransitionDirection('results', 'shop')).toBe('forward')
    expect(getTransitionDirection('shop', 'home')).toBe('back')
  })
})
