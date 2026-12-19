import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

vi.mock('../src/hooks/useEventRegistrationCapacity.js', () => ({
  useEventRegistrationCapacity: () => ({
    status: 'ready',
    registered: 10,
    slots: 80,
    recent: [],
  }),
}))

vi.mock('../src/components/ui/EventVenueMap.jsx', () => ({
  default: () => <div data-testid="venue-map" />,
}))

const PitbullPage = (await import('../src/pages/PitbullPage.jsx')).default

beforeAll(() => {
  window.matchMedia = (query) => ({
    matches: true,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })
  window.IntersectionObserver = class IntersectionObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.IntersectionObserver = window.IntersectionObserver
})

afterEach(cleanup)

describe('Pitbull · hero del meet finalizado', () => {
  it('cuenta que el torneo ya se compitió y deja ver el recorrido', () => {
    const onNavigate = vi.fn()
    const scrollIntoView = vi.fn()
    const { container } = render(
      <I18nProvider>
        <PitbullPage
          events={[
            {
              slug: 'pitbull-classic-2026',
              title: 'Pitbull Classic',
              featured: true,
              status: 'finalizado',
              dateISO: '2026-12-12',
              startsAt: '2026-12-12T09:00:00-03:00',
              endsAt: '2026-12-13T20:00:00-03:00',
              venue: 'La Troupé multieventos',
              location: 'Banfield',
              price: 115000,
              manualPrice: 100000,
              pricing: { membership: 85000, registration: 115000 },
            },
          ]}
          onNavigate={onNavigate}
          onSelectEvent={vi.fn()}
        />
      </I18nProvider>,
    )

    const hero = container.querySelector('.pitbull-hero-masthead--finished')
    expect(hero).toBeTruthy()
    expect(container.querySelector('.pitbull-hero-masthead__lead')?.textContent).toMatch(
      /ya se compitió/i,
    )
    expect(container.querySelector('.pitbull-hero-masthead__lead')?.textContent).not.toMatch(
      /estándar PLU USA/i,
    )
    expect(container.querySelector('#pitbull-experience-title')?.textContent).toMatch(
      /Así se vivió el Classic/i,
    )
    expect(container.textContent).not.toMatch(/no para el show/i)
    expect(container.querySelector('#inscripcion')).toBeNull()
    expect(container.querySelector('#entradas')).toBeNull()
    expect(container.querySelector('.pitbull-inscription-shell')).toBeNull()
    expect(container.textContent).not.toMatch(/Inscripción al meet/i)
    expect(container.querySelector('#experiencia')).toBeTruthy()
    expect(container.querySelector('#categorias')).toBeNull()
    expect(container.textContent).not.toMatch(/Lo que se compitió/i)
    expect(container.querySelector('#valores')).toBeTruthy()
    expect(container.querySelector('#valores')?.textContent).toMatch(/100\.000/)
    expect(container.querySelector('#valores')?.textContent).toMatch(/Antes/)
    expect(container.querySelector('#valores')?.textContent).toMatch(/85\.000/)
    expect(container.querySelector('#valores')?.textContent).toMatch(/Atletas inscriptos/)
    expect(container.querySelector('#valores')?.textContent).toMatch(/Jueces certificados/)
    expect(
      [...container.querySelectorAll('.pitbull-section-nav__item')].map((node) => node.textContent),
    ).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/Experiencia/i),
        expect.stringMatching(/Valores/i),
        'Ver resultados',
      ]),
    )
    expect(container.querySelector('.pitbull-experience--finished')).toBeTruthy()
    expect(container.querySelector('.pitbull-experience__gallery')).toBeTruthy()
    expect(container.querySelector('.pitbull-experience__pillar')).toBeNull()
    expect(container.textContent).not.toMatch(/La plataforma/)
    expect(container.textContent).not.toMatch(/tu mejor total/i)
    expect(container.textContent).not.toMatch(/documentar tus marcas/i)
    expect(container.querySelector('.pitbull-hero-masthead__meet-facts')?.textContent).toMatch(
      /12–13/,
    )
    expect(container.querySelector('.pitbull-hero-masthead__meet-facts')?.textContent).toMatch(
      /Banfield/,
    )

    const primary = container.querySelector('.pitbull-hero-masthead__cta--primary')
    expect(primary?.textContent).toMatch(/Ver resultados/i)
    fireEvent.click(primary)
    expect(onNavigate).toHaveBeenCalledWith('results', { meet: 'pitbull-classic-2026' })

    const show = [...container.querySelectorAll('.pitbull-hero-masthead__text-link')].find((node) =>
      /Cómo estuvo/i.test(node.textContent),
    )
    expect(show).toBeTruthy()
    const experience = container.querySelector('#experiencia')
    experience.scrollIntoView = scrollIntoView
    fireEvent.click(show)
    expect(scrollIntoView).toHaveBeenCalled()
  })
})
