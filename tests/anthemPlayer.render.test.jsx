import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import AnthemPlayer from '../src/components/ui/AnthemPlayer.jsx'
import { ANTHEM_PEAKS } from '../src/components/ui/anthemPeaks.js'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

/** El reproductor vive dentro de la app: sus textos del mini reproductor salen de i18n. */
function renderPlayer(ui) {
  return render(<I18nProvider>{ui}</I18nProvider>)
}

const COPY = {
  title: 'Himno Nacional Argentino',
  credit: 'Versión instrumental',
  playLabel: 'Reproducir himno',
  pauseLabel: 'Pausar himno',
  seekLabel: 'Posición',
  volumeLabel: 'Volumen',
  muteLabel: 'Silenciar',
  unmuteLabel: 'Activar sonido',
  errorLabel: 'No se pudo cargar',
  retryLabel: 'Reintentar',
}

beforeAll(() => {
  window.matchMedia ??= (query) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })
})

// jsdom no implementa pause(): el reproductor lo llama al desmontar.
beforeEach(() => {
  vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('AnthemPlayer', () => {
  it('con peaks dibuja la forma del himno: una barra por tramo, base y escuchado', () => {
    const { container } = renderPlayer(<AnthemPlayer src="/himno.mp3" peaks={ANTHEM_PEAKS} {...COPY} />)

    const wave = container.querySelector('.anthem-player__wave')
    expect(wave).toBeTruthy()
    const [base, played] = wave.querySelectorAll('path')
    expect(base.getAttribute('d').match(/M/g)).toHaveLength(ANTHEM_PEAKS.length)
    expect(played.getAttribute('d')).toBe(base.getAttribute('d'))
    // Sin reproducir, lo escuchado está recortado entero.
    expect(container.querySelector('.anthem-player__wave-played').style.clipPath).toBe('inset(0 100.00% 0 0)')
    // El seek nativo sigue arriba de la forma, con nombre accesible.
    expect(screen.getByRole('slider', { name: COPY.seekLabel })).toBeTruthy()
  })

  it('sin peaks queda la pista simple', () => {
    const { container } = renderPlayer(<AnthemPlayer src="/himno.mp3" {...COPY} />)

    expect(container.querySelector('.anthem-player__wave')).toBeNull()
    expect(container.querySelector('.anthem-player__track')).toBeTruthy()
  })

  it('sin Web Audio la pausa es inmediata (no hay ganancia que fundir)', () => {
    const play = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(function play() {
      Object.defineProperty(this, 'paused', { configurable: true, value: false })
      this.dispatchEvent(new Event('play'))
      return Promise.resolve()
    })
    const pause = vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(function pause() {
      Object.defineProperty(this, 'paused', { configurable: true, value: true })
      this.dispatchEvent(new Event('pause'))
    })
    const { container } = renderPlayer(<AnthemPlayer src="/himno.mp3" peaks={ANTHEM_PEAKS} {...COPY} />)

    fireEvent.click(screen.getByRole('button', { name: COPY.playLabel }))
    expect(play).toHaveBeenCalled()
    expect(container.querySelector('.anthem-player').hasAttribute('data-playing')).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: COPY.pauseLabel }))
    expect(pause).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.anthem-player').hasAttribute('data-playing')).toBe(false)
  })

  describe('mini reproductor', () => {
    let RealObserver
    beforeEach(() => {
      RealObserver = globalThis.IntersectionObserver
      // La persona bajó por la página: el reproductor quedó fuera de pantalla.
      globalThis.IntersectionObserver = class {
        constructor(callback) {
          this.callback = callback
        }

        observe() {
          this.callback([{ isIntersecting: false }], this)
        }

        unobserve() {}
        disconnect() {}
      }
      vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(function play() {
        Object.defineProperty(this, 'paused', { configurable: true, value: false })
        this.dispatchEvent(new Event('play'))
        return Promise.resolve()
      })
      vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(function pause() {
        Object.defineProperty(this, 'paused', { configurable: true, value: true })
        this.dispatchEvent(new Event('pause'))
      })
    })

    afterEach(() => {
      globalThis.IntersectionObserver = RealObserver
    })

    it('no aparece hasta que la persona le da play', () => {
      renderPlayer(<AnthemPlayer src="/himno.mp3" {...COPY} />)
      expect(screen.queryByRole('region', { name: COPY.title })).toBeNull()
    })

    it('trae ecualizador y un atajo que vuelve al reproductor con el foco', () => {
      const scrollIntoView = vi.fn()
      window.HTMLElement.prototype.scrollIntoView = scrollIntoView
      renderPlayer(<AnthemPlayer src="/himno.mp3" {...COPY} />)
      fireEvent.click(screen.getByRole('button', { name: COPY.playLabel }))

      const dock = screen.getByRole('region', { name: COPY.title })
      expect(dock.querySelectorAll('.anthem-dock__eq span')).toHaveLength(4)
      fireEvent.click(within(dock).getByRole('button', { name: /Volver al himno/ }))
      expect(scrollIntoView).toHaveBeenCalled()
      expect(document.activeElement.classList.contains('anthem-player__toggle')).toBe(true)
    })

    it('se va cuando el himno termina', () => {
      vi.useFakeTimers()
      try {
        const { container } = renderPlayer(<AnthemPlayer src="/himno.mp3" {...COPY} />)
        fireEvent.click(screen.getByRole('button', { name: COPY.playLabel }))
        expect(screen.getByRole('region', { name: COPY.title })).toBeTruthy()
        fireEvent(container.querySelector('audio'), new Event('ended'))
        act(() => {
          vi.advanceTimersByTime(300)
        })
        expect(screen.queryByRole('region', { name: COPY.title })).toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })
  })
})
