import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

/**
 * Orden de la página del meet según la fase. Con la inscripción abierta
 * manda la inscripción; con la inscripción cerrada y entradas a la venta, la
 * semana del meet: lo práctico primero y el estado de la inscripción al final.
 */

vi.mock('../src/hooks/useEventRegistrationCapacity.js', () => ({
  useEventRegistrationCapacity: () => ({ status: 'ready', registered: 10, slots: 80, recent: [] }),
}))

vi.mock('../src/hooks/useTicketAvailability.js', () => ({
  usePublicTicketOffer: () => ({ status: 'open' }),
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

const BASE = {
  slug: 'pitbull-classic-2026',
  title: 'Pitbull Classic',
  featured: true,
  price: 75000,
  pricing: { membership: 75000, registration: 75000, combo: 120000 },
  ticketSales: { enabled: true },
}

function sectionIds(container) {
  return [
    ...container.querySelectorAll(
      '.pitbull-dossier > [id], .pitbull-dossier section[id], .pitbull-dossier [id="entradas"]',
    ),
  ]
    .map((node) => node.id)
    .filter(
      (id, index, all) =>
        [
          'inscripcion',
          'entradas',
          'experiencia',
          'valores',
          'categorias',
          'lugar',
          'pesajes',
          'grilla',
        ].includes(id) && all.indexOf(id) === index,
    )
}

function renderWith(event) {
  return render(
    <I18nProvider>
      <PitbullPage
        events={[event]}
        onNavigate={vi.fn()}
        onSelectEvent={vi.fn()}
        registrations={[]}
      />
    </I18nProvider>,
  )
}

describe('página del meet · orden de secciones', () => {
  it('con la inscripción abierta, la inscripción va primero', () => {
    const { container } = renderWith({ ...BASE, status: 'inscripcion_abierta' })
    const ids = sectionIds(container)
    expect(ids[0]).toBe('inscripcion')
    expect(ids).toContain('categorias')
  })

  it('con la inscripción cerrada y entradas a la venta, entradas primero e inscripción al final', () => {
    const { container } = renderWith({ ...BASE, status: 'cerrado' })
    const ids = sectionIds(container)
    expect(ids[0]).toBe('entradas')
    expect(ids.at(-1)).toBe('inscripcion')
  })

  it('con el meet finalizado, abre por la experiencia y saca inscripción y espectadores', () => {
    const { container } = renderWith({ ...BASE, status: 'finalizado' })
    const ids = sectionIds(container)
    expect(ids[0]).toBe('experiencia')
    expect(ids).toContain('valores')
    expect(ids).not.toContain('categorias')
    expect(ids).not.toContain('inscripcion')
    expect(ids).not.toContain('entradas')
  })
})
