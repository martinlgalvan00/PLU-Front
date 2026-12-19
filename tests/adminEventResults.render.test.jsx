import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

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
})

afterEach(cleanup)

const getEventResults = vi.fn()
const importEventResults = vi.fn()
const listOpenPowerliftingMeets = vi.fn()

vi.mock('../src/services/meetResultsService.js', () => ({
  getEventResults: (...args) => getEventResults(...args),
  importEventResults: (...args) => importEventResults(...args),
  importOpenPowerliftingResults: vi.fn(),
  listOpenPowerliftingMeets: (...args) => listOpenPowerliftingMeets(...args),
  proposeRecordsFromPublishedSheet: vi.fn(),
  publishEventResults: vi.fn(),
  unpublishEventResults: vi.fn(),
}))

const AdminEventResults = (await import('../src/components/admin/AdminEventResults.jsx')).default

function renderResults() {
  return render(
    <I18nProvider>
      <AdminEventResults event={{ slug: 'open-2026', title: 'Open 2026' }} canWrite />
    </I18nProvider>,
  )
}

describe('carga de la planilla del meet', () => {
  it('muestra el estado vacío y el puesto de carga', async () => {
    getEventResults.mockResolvedValue({ sheet: null, rows: [] })
    listOpenPowerliftingMeets.mockResolvedValue({ meets: [] })
    renderResults()
    expect(await screen.findByText('Todavía no hay una planilla de este torneo.')).toBeTruthy()
    expect(screen.getByText('Soltá el CSV acá')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/Sin planilla/)
  })

  it('lista todos los errores de fila de la vista previa', async () => {
    getEventResults.mockResolvedValue({ sheet: null, rows: [] })
    listOpenPowerliftingMeets.mockResolvedValue({ meets: [] })
    importEventResults.mockResolvedValue({
      sheet: { status: 'draft', rowCount: 1 },
      rows: [
        {
          athleteName: 'Ana López',
          division: 'Open',
          place: 1,
          bestSquatKg: 120,
          bestBenchKg: 70,
          bestDeadliftKg: 140,
          totalKg: 330,
          dots: 380.2,
          score: 380.2,
        },
      ],
      errors: Array.from({ length: 9 }, (_, index) => ({
        row: index + 2,
        message: `Falta el total ${index + 1}`,
      })),
    })
    renderResults()
    await screen.findByText('Soltá el CSV acá')
    const input = document.querySelector('input[type="file"]')
    const file = new File(['nombre,total\nAna,330'], 'planilla.csv', { type: 'text/csv' })
    file.text = async () => 'nombre,total\nAna,330'
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() => {
      expect(screen.getByText(/Falta el total 9/)).toBeTruthy()
    })
    expect(screen.getByText('Ana López')).toBeTruthy()
    expect(screen.getByText('120 kg')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Descartar vista previa' })).toBeTruthy()
  })
})
