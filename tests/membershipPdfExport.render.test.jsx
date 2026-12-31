import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import MembershipsSection from '../src/pages/admin/MembershipsSection.jsx'

vi.mock('../src/services/platformSettingsAdminService.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    fetchPlatformFeatureToggles: vi.fn(async () => ({
      membershipValidationEnabled: true,
      registrationValidationEnabled: true,
      ticketValidationEnabled: true,
    })),
  }
})

vi.mock('../src/services/membershipExportService.js', () => ({
  downloadAffiliatesPdf: vi.fn(async () => ({
    count: 2,
    total: 2,
    truncated: false,
    empty: false,
    generatedAt: '2026-12-21T12:00:00Z',
  })),
}))

const { downloadAffiliatesPdf } = await import('../src/services/membershipExportService.js')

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

const NEXT_YEAR = new Date().getFullYear() + 1

const ITEMS = [
  {
    id: 'mem-1',
    athleteId: 'ath-1',
    athlete: {
      id: 'ath-1',
      fullName: 'Ana Torres',
      documentId: '30111222',
      gym: 'Pitbull Barbell Club',
      division: 'Open',
      category: 'Raw',
      email: 'ana@example.com',
      phone: '1155551111',
    },
    memberCode: 'PLU-ARG-2026-000014',
    year: '2026',
    status: 'activa',
    startDate: '2026-01-01',
    expirationDate: `${NEXT_YEAR}-12-31`,
  },
  {
    id: 'mem-2',
    athleteId: 'ath-2',
    athlete: {
      id: 'ath-2',
      fullName: 'Bruno Díaz',
      documentId: '31222333',
      gym: 'Power House',
      division: 'Junior',
      category: 'Raw',
      email: 'bruno@example.com',
      phone: '1155552222',
    },
    memberCode: 'PLU-ARG-2026-000015',
    year: '2026',
    status: 'cancelada',
    startDate: '2026-01-01',
    expirationDate: `${NEXT_YEAR}-12-31`,
  },
]

function renderSection(props = {}) {
  return render(
    <I18nProvider>
      <MembershipsSection memberships={ITEMS} canManage canExport {...props} />
    </I18nProvider>,
  )
}

describe('descarga PDF en MembershipsSection', () => {
  it('oculta el botón cuando el rol no tiene permiso de exportación', () => {
    renderSection({ canExport: false })
    expect(screen.queryByRole('button', { name: 'Descargar PDF' })).toBeNull()
  })

  it('sin filtros activos descarga directamente el padrón completo actualizado', async () => {
    renderSection()

    fireEvent.click(screen.getByRole('button', { name: 'Descargar PDF' }))

    await waitFor(() => expect(downloadAffiliatesPdf).toHaveBeenCalledTimes(1))
    expect(downloadAffiliatesPdf).toHaveBeenCalledWith(
      expect.objectContaining({
        locale: 'es',
        filters: null,
      }),
    )
    expect(screen.getByRole('status').textContent).toContain(
      'PDF generado con 2 afiliados actualizados.',
    )
  })

  it('con filtros activos abre el menú y permite exportar todos o solo los filtrados', async () => {
    renderSection()

    const search = screen.getByRole('searchbox')
    fireEvent.change(search, { target: { value: 'Ana' } })

    const trigger = screen.getByRole('button', { name: /Descargar PDF/i })
    fireEvent.click(trigger)

    const menu = screen.getByRole('menu')
    expect(menu).toBeTruthy()

    fireEvent.click(screen.getByRole('menuitem', { name: /Solo los filtrados \(1\)/i }))
    await waitFor(() => expect(downloadAffiliatesPdf).toHaveBeenCalledTimes(1))
    expect(downloadAffiliatesPdf).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: expect.objectContaining({ query: 'Ana' }),
      }),
    )

    // También puede elegir todos sin limpiar los filtros.
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: /Todos los afiliados/i }))
    await waitFor(() => expect(downloadAffiliatesPdf).toHaveBeenCalledTimes(2))
    expect(downloadAffiliatesPdf).toHaveBeenLastCalledWith(
      expect.objectContaining({
        filters: null,
      }),
    )
  })

  it('cierra el menú con Escape y devuelve el foco al botón', () => {
    renderSection()

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Ana' } })
    const trigger = screen.getByRole('button', { name: /Descargar PDF/i })
    fireEvent.click(trigger)
    expect(screen.getByRole('menu')).toBeTruthy()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })
})
