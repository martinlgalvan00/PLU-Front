import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import NationalFlagVideo from '../src/components/ui/NationalFlagVideo.jsx'

/**
 * La bandera de la portada del Nacional es la única animación en loop del
 * sitio público (excepción pedida por el usuario). Estos tests fijan sus
 * frenos: reducir movimiento y ahorro de datos dejan el cuadro quieto, y el
 * video corre solo en pantalla y con la pestaña visible.
 */

let media
let observers

function stubMedia({ reducedMotion = false, portrait = false } = {}) {
  media = { reducedMotion, portrait }
  window.matchMedia = (query) => ({
    matches: query.includes('reduced-motion') ? media.reducedMotion : media.portrait,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })
}

beforeEach(() => {
  observers = []
  stubMedia()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback) {
        this.callback = callback
        observers.push(this)
      }

      observe() {}
      disconnect() {}
    },
  )
  window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve())
  window.HTMLMediaElement.prototype.pause = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete navigator.connection
})

describe('NationalFlagVideo', () => {
  it('pinta el cuadro quieto y, sin frenos, monta el loop mudo', () => {
    const { container } = render(<NationalFlagVideo />)
    expect(container.querySelector('.national-flag__still')).not.toBeNull()
    const video = container.querySelector('video')
    expect(video).not.toBeNull()
    expect(video.muted).toBe(true)
    expect(video.loop).toBe(true)
    expect(video.querySelector('source[type="video/mp4"]').getAttribute('src')).toMatch(
      /landscape\.mp4/,
    )
    expect(container.firstChild.getAttribute('aria-hidden')).toBe('true')
  })

  it('en vertical usa el corte 9:16', () => {
    stubMedia({ portrait: true })
    const { container } = render(<NationalFlagVideo />)
    expect(container.querySelector('source[type="video/mp4"]').getAttribute('src')).toMatch(
      /portrait\.mp4/,
    )
  })

  it('con reducir movimiento queda solo el cuadro quieto', () => {
    stubMedia({ reducedMotion: true })
    const { container } = render(<NationalFlagVideo />)
    expect(container.querySelector('.national-flag__still')).not.toBeNull()
    expect(container.querySelector('video')).toBeNull()
  })

  it('con ahorro de datos tampoco baja el video', () => {
    navigator.connection = { saveData: true }
    const { container } = render(<NationalFlagVideo />)
    expect(container.querySelector('video')).toBeNull()
  })

  it('corre solo en pantalla y con la pestaña visible', () => {
    const { container } = render(<NationalFlagVideo />)
    const video = container.querySelector('video')
    const play = window.HTMLMediaElement.prototype.play
    const pause = window.HTMLMediaElement.prototype.pause

    act(() => observers[0].callback([{ isIntersecting: true }]))
    expect(play).toHaveBeenCalledTimes(1)

    act(() => observers[0].callback([{ isIntersecting: false }]))
    expect(pause).toHaveBeenCalled()

    act(() => observers[0].callback([{ isIntersecting: true }]))
    pause.mockClear()
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    fireEvent(document, new Event('visibilitychange'))
    expect(pause).toHaveBeenCalled()
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })

    fireEvent.playing(video)
    expect(container.firstChild.hasAttribute('data-live')).toBe(true)
  })
})
