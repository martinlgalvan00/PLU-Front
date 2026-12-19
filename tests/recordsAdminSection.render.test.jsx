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

const apiGet = vi.fn()
const apiPost = vi.fn()

vi.mock('../src/lib/api.js', () => ({
  apiGet: (...args) => apiGet(...args),
  apiPost: (...args) => apiPost(...args),
}))

vi.mock('../src/components/admin/ManualEntryFields.jsx', () => ({
  AdminAthletePicker: () => <div>picker</div>,
}))

const RecordsAdminSection = (await import('../src/pages/admin/RecordsAdminSection.jsx')).default

describe('mesa de homologación de récords', () => {
  it('pone la cola antes de la propuesta y traduce la clase', async () => {
    apiGet.mockResolvedValue({
      records: [
        {
          id: 'rec-1',
          athleteName: 'Ana López',
          eventTitle: 'Open 2026',
          sex: 'Female',
          division: 'Open',
          weightClass: '67,5',
          equipment: 'Raw',
          lift: 'squat',
          markKg: 145,
          status: 'pending',
        },
      ],
    })
    render(
      <I18nProvider>
        <RecordsAdminSection canWrite adminEvents={[{ slug: 'open-2026', title: 'Open 2026' }]} />
      </I18nProvider>,
    )

    expect(await screen.findByText('Ana López')).toBeTruthy()
    const headings = screen.getAllByRole('heading').map((node) => node.textContent)
    expect(headings.indexOf('Revisión')).toBeLessThan(headings.indexOf('Nueva propuesta'))
    expect(screen.getByText(/Femenino · Open · 67,5 kg · Raw/)).toBeTruthy()
    expect(screen.getByText('145 kg')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Homologar' })).toBeTruthy()
  })

  it('pide una nota antes de observar', async () => {
    apiGet.mockResolvedValue({
      records: [
        {
          id: 'rec-1',
          athleteName: 'Ana López',
          eventTitle: 'Open 2026',
          sex: 'Female',
          division: 'Open',
          weightClass: '67,5',
          equipment: 'Raw',
          lift: 'squat',
          markKg: 145,
          status: 'pending',
        },
      ],
    })
    apiPost.mockResolvedValue({ record: { id: 'rec-1' } })
    render(
      <I18nProvider>
        <RecordsAdminSection canWrite />
      </I18nProvider>,
    )
    await screen.findByText('Ana López')
    fireEvent.click(screen.getByRole('button', { name: 'Observar' }))
    expect(screen.getByText('Nota de revisión')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Nota de revisión'), { target: { value: 'Falta el video' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith('/api/records/admin/rec-1/review', {
        decision: 'observe',
        notes: 'Falta el video',
      })
    })
  })
})
