import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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
const edition = vi.hoisted(() => ({ comingSoon: false, venue: null }))
vi.mock('../src/services/nationalChampionshipService.js', async (importOriginal) => {
  const original = await importOriginal()
  return {
    ...original,
    getCurrentNationalEdition: (...args) => {
      const current = original.getCurrentNationalEdition(...args)
      return current
        ? { ...current, comingSoon: edition.comingSoon, venue: edition.venue ?? current.venue }
        : current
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
  edition.venue = null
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
    return { play, pause }
  }

  it('muestra solo la portada y el himno no suena solo', () => {
    edition.comingSoon = true
    const { play } = stubAudio()
    renderPage()

    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/Campeonato Nacional/)
    expect(screen.getByText('Próximamente')).toBeTruthy()
    expect(screen.queryByRole('list', { name: /El camino al Nacional/i })).toBeNull()
    expect(play).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /Escuchar/i })).toBeTruthy()
  })

  it('debajo de Próximamente explica Prime Time, que ya es oficial, y cita la fuente', () => {
    edition.comingSoon = true
    stubAudio()
    renderPage()

    expect(screen.getByRole('heading', { level: 2, name: 'Prime Time' })).toBeTruthy()
    expect(
      screen.getByRole('heading', {
        level: 3,
        name: 'No alcanza solo con clasificar al Nacional.',
      }),
    ).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Cómo se llega a Prime Time' })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Maximal · Instagram/ }).getAttribute('href')).toBe(
      'https://www.instagram.com/p/DdKb96UGEu2/',
    )
    // Lo que depende de la edición sigue fuera: ni camino ni tabla de datos.
    expect(screen.queryByRole('heading', { name: 'Datos de la edición' })).toBeNull()
  })

  it('después de Prime Time, "Próximamente" cierra con cómo empezar: afiliarse o ver estándares', () => {
    edition.comingSoon = true
    stubAudio()
    const { onNavigate } = renderPage()

    expect(
      screen.getByRole('heading', { level: 2, name: 'El escenario se gana en la temporada.' }),
    ).toBeTruthy()
    // Los pasos que no dependen de la edición, en orden.
    const path = screen.getByRole('list', { name: 'Cómo llegar al Nacional' })
    expect(within(path).getAllByRole('listitem').map((item) => item.querySelector('strong').textContent)).toEqual([
      'Afiliate a PLU Argentina',
      'Competí en la temporada',
      'Alcanzá el total mínimo',
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Afiliarme' }))
    expect(onNavigate).toHaveBeenCalledWith('members')
    fireEvent.click(screen.getByRole('button', { name: /Ver estándares/ }))
    expect(onNavigate).toHaveBeenCalledWith('standards')
  })

  it('el link de la portada lleva a Prime Time sin cambiar de página', () => {
    edition.comingSoon = true
    stubAudio()
    const scrollIntoView = vi.fn()
    const { onNavigate } = renderPage()
    document.getElementById('prime-time').scrollIntoView = scrollIntoView

    fireEvent.click(screen.getByRole('button', { name: /Qué es Prime Time/ }))
    expect(scrollIntoView).toHaveBeenCalled()
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it('el himno empieza y se pausa solo por acción de la persona', () => {
    edition.comingSoon = true
    const { play, pause } = stubAudio()
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: /Escuchar/i }))
    expect(play).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: /Pausar/i }))
    expect(pause).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /Escuchar/i })).toBeTruthy()
  })

  it('al salir de la página el himno se detiene', () => {
    edition.comingSoon = true
    const { pause } = stubAudio()
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: /Escuchar/i }))
    pause.mockClear()
    cleanup()
    expect(pause).toHaveBeenCalled()
  })

  it('si el audio no carga lo dice y deja reintentar', () => {
    edition.comingSoon = true
    stubAudio()
    renderPage()

    fireEvent.error(document.querySelector('audio'))
    expect(screen.getByRole('alert').textContent).toMatch(/No se pudo cargar el audio/)
    expect(screen.getByRole('button', { name: /Reintentar/i })).toBeTruthy()
  })

  it('expone seek y volumen con nombre accesible', () => {
    edition.comingSoon = true
    stubAudio()
    renderPage()

    expect(screen.getByRole('slider', { name: 'Posición del himno' })).toBeTruthy()
    expect(screen.getByRole('slider', { name: 'Volumen' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Silenciar' }))
    expect(screen.getByRole('button', { name: 'Activar sonido' })).toBeTruthy()
  })

  it('con la edición publicada el himno sigue en la portada de la página completa', () => {
    const { play } = stubAudio()
    renderPage()

    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/La fuerza de un país/i)
    expect(play).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /^Escuchar$/i })).toBeTruthy()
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
    vi.useFakeTimers()
    try {
      renderPage()
      fireEvent.click(screen.getByRole('button', { name: /^Escuchar$/i }))
      const dock = screen.getByRole('region', { name: 'Himno Nacional Argentino' })
      fireEvent.click(within(dock).getByRole('button', { name: /Pausar: Himno/i }))
      expect(pause).toHaveBeenCalled()
      // Pausado, el mini reproductor sigue: si no, no habría cómo retomar sin volver arriba.
      expect(within(dock).getByRole('button', { name: /Escuchar: Himno/i })).toBeTruthy()
      // Cerrarlo sí lo saca (con su animación de salida).
      fireEvent.click(within(dock).getByRole('button', { name: 'Cerrar el himno' }))
      act(() => {
        vi.advanceTimersByTime(300)
      })
      expect(screen.queryByRole('region', { name: 'Himno Nacional Argentino' })).toBeNull()
    } finally {
      vi.useRealTimers()
      globalThis.IntersectionObserver = RealObserver
    }
  })
})

describe('Campeonato Nacional', () => {
  it('muestra lo no confirmado como "A confirmar" y no ofrece inscripción sin evento', () => {
    renderPage()

    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/La fuerza de un país/i)
    // Sin fecha ni sede, la portada las junta en una casilla y muestra la clasificación.
    const ledger = document.querySelector('.national-hero__ledger')
    expect([...ledger.querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual([
      'Edición',
      'Estado',
      'Clasificación',
      'Fecha y sede',
    ])
    expect(ledger.querySelector('dd.is-pending').textContent).toBe('A confirmar')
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

    // Con la edición publicada el recorrido es el de la página: el cierre no lo repite.
    expect(screen.queryByRole('list', { name: 'Cómo llegar al Nacional' })).toBeNull()

    const steps = screen.getByRole('list', { name: /El camino al Nacional/i })
    const [toMembers, toStandards] = steps.querySelectorAll('.national-road__action')
    fireEvent.click(toMembers)
    fireEvent.click(toStandards)
    expect(onNavigate.mock.calls.map(([view]) => view)).toEqual(['members', 'standards'])
  })

  it('Prime Time: escalera de tres niveles con los dos filtros entre medio', () => {
    renderPage()

    const ladder = screen.getByRole('list', { name: 'Cómo se llega a Prime Time' })
    const tiers = within(ladder).getAllByRole('listitem')
    expect(
      tiers.map((tier) => tier.querySelector('.national-prime__tier-label').textContent),
    ).toEqual(['Temporada', 'Nacional', 'Prime Time'])
    expect(tiers[0].textContent).toMatch(
      /Clasificar al Nacional.*Totales Mínimos por categoría de peso/,
    )
    expect(tiers[1].textContent).toMatch(
      /Entrar a Prime Time.*Ranking DOTS entre los clasificados Open/,
    )
    // La cima no tiene filtro debajo y el cupo no se inventa.
    expect(tiers[2].querySelector('.national-prime__gate')).toBeNull()
    expect(tiers[2].textContent).toMatch(/Cupo: A confirmar/)

    expect(
      screen.getByRole('heading', { level: 3, name: 'No es una categoría diferente' }),
    ).toBeTruthy()
    expect(screen.getByRole('heading', { level: 4, name: 'No cambia' })).toBeTruthy()
    expect(screen.getByText('Disputás tu título de Campeón Nacional.')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 4, name: 'Cambia' })).toBeTruthy()

    const reasons = within(screen.getByRole('list', { name: '¿Por qué Prime Time?' })).getAllByRole(
      'listitem',
    )
    expect(reasons.map((reason) => reason.querySelector('strong').textContent)).toEqual([
      'Jerarquizar',
      'Premiar',
      'Reunir',
      'Generar',
      'Crear',
      'Identificar',
    ])
  })

  it('datos de la edición: lo confirmado en la tabla y lo pendiente en una sola lista', () => {
    renderPage()

    const table = document.querySelector('.national-info__table')
    expect([...table.querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual([
      'Clasificación',
      'Prime Time',
      'Reglamento',
    ])
    const pending = screen.getByRole('list', { name: /Se publica con la convocatoria/ })
    expect(
      within(pending)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Fechas',
      'Sede',
      'Inscripciones',
      'Tabla de Totales Mínimos',
      'Competencias clasificatorias',
      'Cupo de Prime Time',
    ])
  })

  it('el paso de Prime Time del camino lleva a su explicación, sin cambiar de página', () => {
    const scrollIntoView = vi.fn()
    window.HTMLElement.prototype.scrollIntoView = scrollIntoView
    const { onNavigate } = renderPage()

    fireEvent.click(screen.getByRole('button', { name: /Cómo funciona/ }))
    expect(onNavigate).not.toHaveBeenCalled()
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(scrollIntoView.mock.contexts[0].id).toBe('prime-time')
  })

  it('con la sede publicada, la portada vuelve a mostrar fecha y sede por separado', () => {
    edition.venue = 'Sede de prueba'
    renderPage()

    const ledger = document.querySelector('.national-hero__ledger')
    expect([...ledger.querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual([
      'Edición',
      'Estado',
      'Fecha',
      'Sede',
    ])
    expect(ledger.textContent).toContain('Sede de prueba')
  })

  it('el camino marca Prime Time como desvío opcional y el título como la meta', () => {
    renderPage()

    const steps = within(screen.getByRole('list', { name: /El camino al Nacional/i })).getAllByRole(
      'listitem',
    )
    expect(steps).toHaveLength(5)
    expect(steps[3].className).toContain('national-road__step--branch')
    expect(steps[3].textContent).toMatch(/Opcional · los mejores Open por DOTS/)
    expect(steps[4].className).toContain('national-road__step--goal')
    expect(steps[4].textContent).toMatch(/La meta/)
  })
})
