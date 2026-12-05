import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import MotionProvider from '../src/motion/MotionProvider.tsx'

beforeAll(() => {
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

afterEach(cleanup)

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
