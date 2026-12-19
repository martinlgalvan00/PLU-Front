import { cleanup, render, screen, waitFor } from '@testing-library/react'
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
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

afterEach(cleanup)

const fetchPublishedRecordsRegister = vi.fn()

vi.mock('../src/services/recordsService.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    fetchPublishedRecordsRegister: (...args) => fetchPublishedRecordsRegister(...args),
  }
})

const RecordsPage = (await import('../src/pages/RecordsPage.jsx')).default

function renderPage() {
  return render(
    <I18nProvider>
      <MotionProvider>
        <RecordsPage onNavigate={() => {}} />
      </MotionProvider>
    </I18nProvider>,
  )
}

describe('padrón público de récords', () => {
  it('no pinta próximamente mientras carga', async () => {
    let resolveRegister
    fetchPublishedRecordsRegister.mockReturnValue(
      new Promise((resolve) => {
        resolveRegister = resolve
      }),
    )
    renderPage()
    expect(screen.getByRole('status').textContent).toMatch(/Cargando el padrón/)
    expect(document.querySelector('.list-skeleton')).toBeTruthy()
    expect(screen.queryByText('Todavía no hay marcas homologadas')).toBeNull()
    resolveRegister({ entries: [], meetCount: 0, sourceMeets: [] })
    expect(await screen.findByText('Todavía no hay marcas homologadas')).toBeTruthy()
    expect(screen.queryByRole('tab', { name: 'Vigentes' })).toBeNull()
    expect(screen.queryByText('Próximamente')).toBeNull()
  })

  it('muestra el error si la API falla', async () => {
    fetchPublishedRecordsRegister.mockRejectedValue(new Error('sin red'))
    renderPage()
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByText('No pudimos cargar el padrón de récords.')).toBeTruthy()
    expect(screen.queryByText('Todavía no hay marcas homologadas')).toBeNull()
  })

  it('abre el padrón con título y conteo cuando hay marcas', async () => {
    fetchPublishedRecordsRegister.mockResolvedValue({
      entries: [
        {
          id: 'r1',
          lift: 'squat',
          athlete: 'Ana López',
          meet: 'Open 2026',
          dateISO: '2026-03-06',
          markLabel: '145',
          sex: 'women',
          group: 'open',
          weightClass: '67,5 kg',
          equipment: 'Raw',
          category: 'Open 67,5',
        },
      ],
      meetCount: 1,
      sourceMeets: ['Open 2026'],
    })
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Padrón de récords' })).toBeTruthy()
    await waitFor(() => {
      expect(screen.getByText('1 marcas · 1 meets publicados')).toBeTruthy()
    })
    expect(screen.getByText(/El staff homologa cada marca/)).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Vigentes' })).toBeTruthy()
  })
})
