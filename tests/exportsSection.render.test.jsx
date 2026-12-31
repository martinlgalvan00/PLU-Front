import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import ExportsSection from '../src/pages/admin/ExportsSection.jsx'

vi.mock('../src/services/membershipExportService.js', () => ({
  downloadAffiliatesPdf: vi.fn(async () => ({ count: 12, empty: false })),
  downloadAffiliatesExcel: vi.fn(async () => ({ count: 12, empty: false })),
  downloadAffiliatesCsv: vi.fn(async () => ({ count: 12, empty: false })),
  downloadExecutiveReportPdf: vi.fn(async () => ({ ok: true, period: '30d' })),
  fetchExportHistory: vi.fn(async () => ({ entries: [] })),
}))

const {
  downloadAffiliatesExcel,
  downloadAffiliatesPdf,
  downloadExecutiveReportPdf,
} = await import('../src/services/membershipExportService.js')

beforeAll(() => {
  if (typeof window.matchMedia === 'function') return
  window.matchMedia = () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('ExportsSection (Centro de Exportaciones)', () => {
  it('aplica el preset elegido al descargar afiliados en PDF y Excel y permite bajar el reporte ejecutivo', async () => {
    render(
      <I18nProvider>
        <ExportsSection
          events={[{ id: 'e1', slug: 'pitbull', title: 'Pitbull Classic' }]}
          canExportAdmin
          canExportPluUsa
          initialHistory={[
            {
              id: 'h1',
              action: 'memberships.roster_exported',
              actor: 'admin',
              createdAt: '2026-12-21T12:00:00Z',
              format: 'pdf',
              rows: 75,
            },
          ]}
        />
      </I18nProvider>,
    )

    fireEvent.click(screen.getByRole('radio', { name: 'Por vencer (30 d)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Descargar PDF' }))
    await waitFor(() => expect(downloadAffiliatesPdf).toHaveBeenCalledTimes(1))
    expect(downloadAffiliatesPdf).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: { status: 'activa', expiring: 'soon' },
      }),
    )

    fireEvent.click(screen.getByRole('radio', { name: 'Legajo DNI pendiente' }))
    fireEvent.click(screen.getByRole('button', { name: 'Excel (.xlsx)' }))
    await waitFor(() => expect(downloadAffiliatesExcel).toHaveBeenCalledTimes(1))
    expect(downloadAffiliatesExcel).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: { documentsPending: true },
      }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Descargar reporte PDF' }))
    await waitFor(() => expect(downloadExecutiveReportPdf).toHaveBeenCalledTimes(1))
    expect(screen.getByText('Padrón de afiliados')).toBeTruthy()
  })
})
