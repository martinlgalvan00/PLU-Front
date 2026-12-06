import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import MotionProvider from '../src/motion/MotionProvider.tsx'

beforeAll(() => {
  // jsdom no implementa medios y la portada siempre monta el himno: base muda,
  // los tests del reproductor la reemplazan con stubAudio().
  window.HTMLMediaElement.prototype.play = () => Promise.resolve()
  window.HTMLMediaElement.prototype.pause = () => {}
  window.matchMedia ??= (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })
  globalThis.IntersectionObserver ??= class {
    constructor(callback) {
      this.callback = callback
    }

    observe() {
      this.callback?.([{ isIntersecting: true, target: document.body }], this)
    }

    unobserve() {}
    disconnect() {}
  }
})

// La edición vigente se publica como "Próximamente"; el resto de la suite
// cubre la página completa forzando comingSoon en false.
const edition = vi.hoisted(() => ({ comingSoon: false }))
vi.mock('../src/services/nationalChampionshipService.js', async (importOriginal) => {
  const original = await importOriginal()
  return {
    ...original,
    getCurrentNationalEdition: (...args) => {
      const current = original.getCurrentNationalEdition(...args)
      return current ? { ...current, comingSoon: edition.comingSoon } : current
    },
  }
})

const NationalChampionshipPage = (await import('../src/pages/NationalChampionshipPage.jsx')).default

function renderPage() {
  const onNavigate = vi.fn()
  render(
    <I18nProvider>
      <MotionProvider>
        <NationalChampionshipPage onNavigate={onNavigate} events={[]} />
      </MotionProvider>
    </I18nProvider>,
  )
  return { onNavigate }
}

afterEach(() => {
  cleanup()
  edition.comingSoon = false
  window.sessionStorage.clear()
  vi.restoreAllMocks()
})

describe('Campeonato Nacional · Próximamente', () => {
  function stubAudio() {
    // jsdom no reproduce medios: el doble lleva el estado y emite los eventos reales.
    const media = window.HTMLMediaElement.prototype
    vi.spyOn(media, 'paused', 'get').mockImplementation(function () {
      return !this.__playing
    })
    const play = vi.spyOn(media, 'play').mockImplementation(function () {
      this.__playing = true
      this.dispatchEvent(new Event('play'))
      return Promise.resolve()
    })
    const pause = vi.spyOn(media, 'pause').mockImplementation(function () {
      this.__playing = false
      this.dispatchEvent(new Event('pause'))
    })
    // La bandera de la portada también es un <video> que corre: acá cuenta el himno.
    const anthemPlays = () => play.mock.contexts.filter((el) => el.tagName === 'AUDIO').length
    return { play, pause, anthemPlays }
  }

  it('muestra solo la portada y el himno suena con la pausa a la vista', () => {
    edition.comingSoon = true
    const { anthemPlays } = stubAudio()
    renderPage()

    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/Próximamente/)
    expect(screen.queryByRole('list', { name: /El camino al Nacional/i })).toBeNull()
    expect(anthemPlays()).toBe(1)
    expect(screen.getByRole('button', { name: /Pausar/i })).toBeTruthy()
  })

  it('pausar se respeta: no vuelve a sonar solo en la misma sesión', () => {
    edition.comingSoon = true
    const { play, pause, anthemPlays } = stubAudio()
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: /Pausar/i }))
    expect(pause).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /Escuchar/i })).toBeTruthy()

    cleanup()
    play.mockClear()
    renderPage()
    expect(anthemPlays()).toBe(0)
    expect(screen.getByRole('button', { name: /Escuchar/i })).toBeTruthy()
  })

  it('con la edición publicada el himno sigue en la portada de la página completa', () => {
    const { anthemPlays } = stubAudio()
    renderPage()

    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/La fuerza de un país/i)
    expect(anthemPlays()).toBe(1)
    expect(screen.getByRole('button', { name: /^Pausar$/i })).toBeTruthy()
  })

  it('si suena y el reproductor quedó fuera de pantalla, la pausa sigue a mano', () => {
    const { pause } = stubAudio()
    const RealObserver = globalThis.IntersectionObserver
    // Todo fuera de pantalla: la persona bajó por la página con el himno sonando.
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
    try {
      renderPage()
      const dock = screen.getByRole('region', { name: 'Himno Nacional Argentino' })
      fireEvent.click(within(dock).getByRole('button', { name: /Pausar: Himno/i }))
      expect(pause).toHaveBeenCalled()
      expect(screen.queryByRole('region', { name: 'Himno Nacional Argentino' })).toBeNull()
    } finally {
      globalThis.IntersectionObserver = RealObserver
    }
  })
})

describe('Campeonato Nacional', () => {
  it('muestra lo no confirmado como "A confirmar" y no ofrece inscripción sin evento', () => {
    renderPage()

    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/La fuerza de un país/i)
    expect(screen.getAllByText('A confirmar').length).toBeGreaterThanOrEqual(4)
    expect(screen.queryByRole('button', { name: /Inscribirme/i })).toBeNull()
    expect(screen.getByRole('button', { name: /Cómo participar/i })).toBeTruthy()
  })

  it('cita la publicación oficial como fuente', () => {
    renderPage()

    const source = screen.getByRole('link', { name: /Maximal · Instagram/ })
    expect(source.getAttribute('href')).toBe('https://www.instagram.com/p/DdKb96UGEu2/')
    expect(source.getAttribute('target')).toBe('_blank')
    expect(source.getAttribute('rel')).toContain('noreferrer')
  })

  it('cada paso del recorrido lleva a su sección', () => {
    const { onNavigate } = renderPage()

    const steps = screen.getByRole('list', { name: /El camino al Nacional/i })
    const [toMembers, toStandards] = steps.querySelectorAll('.national-road__action')
    fireEvent.click(toMembers)
    fireEvent.click(toStandards)
    expect(onNavigate.mock.calls.map(([view]) => view)).toEqual(['members', 'standards'])
  })
})
