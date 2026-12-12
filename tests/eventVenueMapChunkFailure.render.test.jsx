import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { ThemeProvider } from '../src/providers/ThemeProvider.jsx'
import EventVenueMap from '../src/components/ui/EventVenueMap.jsx'

// El chunk del mapa no baja (señal floja en la sede, o un deploy lo borró):
// el import dinámico se rechaza, como en el teléfono del 11/12.
vi.mock('../src/components/ui/OpenMapCanvas.jsx', () => {
  throw new Error('Failed to fetch dynamically imported module: OpenMapCanvas-x.js')
})

beforeAll(() => {
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  window.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback
    }
    observe(node) {
      this.callback([{ isIntersecting: true, target: node }])
    }
    unobserve() {}
    disconnect() {}
  }
  HTMLCanvasElement.prototype.getContext = () => ({})
})

afterEach(cleanup)

describe('mapa de la sede sin el chunk de MapLibre', () => {
  it('no tira la página: cae al embed de OSM con el botón de reintento', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const { container } = render(
        <ThemeProvider>
          <I18nProvider>
            <div>
              <h1>Pitbull Classic</h1>
              <EventVenueMap
                event={{ slug: 'pitbull-classic-2026', title: 'Pitbull Classic', status: 'cerrado' }}
                role="Sede oficial"
                venue={{
                  name: 'La Troupe Multiespacio',
                  locality: 'Banfield',
                  address: 'Gallo 148, B1832 Banfield',
                  latitude: -34.7425,
                  longitude: -58.3928,
                  mapsUrl: 'https://maps.example/venue',
                }}
              />
            </div>
          </I18nProvider>
        </ThemeProvider>,
      )

      await vi.waitFor(() => {
        expect(container.querySelector('[data-venue-embed="true"]')).toBeTruthy()
      })
      // El resto de la página sigue ahí.
      expect(screen.getByRole('heading', { name: 'Pitbull Classic' })).toBeTruthy()
      expect(container.querySelector('iframe.competition-map__embed')).toBeTruthy()
      expect(container.querySelector('.competition-map__embed-retry')).toBeTruthy()
    } finally {
      quiet.mockRestore()
    }
  })
})
