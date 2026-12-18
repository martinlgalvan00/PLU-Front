import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

const { loadSecurityPdf } = vi.hoisted(() => ({ loadSecurityPdf: vi.fn() }))
vi.mock('../src/services/checkinExport.js', () => ({ loadSecurityPdf }))
vi.mock('../src/services/officialDocumentService.js', () => ({ registerContingencyList: vi.fn() }))
vi.mock('../src/lib/credentialQr.js', () => ({ generateCredentialQr: vi.fn() }))

const { default: SecurityPdfButton } = await import('../src/components/admin/SecurityPdfButton.jsx')

function renderButton() {
  return render(
    <I18nProvider>
      <SecurityPdfButton kind="team" options={{ rows: [] }} />
    </I18nProvider>,
  )
}

// El mensaje real de Chrome cuando el chunk de un deploy anterior ya no existe.
// Objeto plano y no un Error: vitest marca fallido el test con un Error real
// rechazado aunque el componente lo capture (tests/emailVerificationNotice).
const staleChunk = () => ({
  name: 'TypeError',
  message: 'Failed to fetch dynamically imported module: https://x/assets/securityPdfExport-Old1.js',
})

beforeEach(() => loadSecurityPdf.mockReset())
afterEach(cleanup)

describe('SecurityPdfButton', () => {
  it('baja el módulo del PDF al montar, antes de que haya un deploy nuevo', async () => {
    loadSecurityPdf.mockResolvedValue({ downloadSecurityRosterPdf: vi.fn() })
    renderButton()
    await waitFor(() => expect(loadSecurityPdf).toHaveBeenCalled())
  })

  it('una precarga que no devuelve nada no rompe la pantalla', async () => {
    loadSecurityPdf.mockReturnValue(undefined)
    renderButton()
    await waitFor(() => expect(loadSecurityPdf).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 20))
  })

  it('si el PDF quedó de la versión anterior, pide actualizar en vez de «volvé a intentar»', async () => {
    loadSecurityPdf.mockRejectedValueOnce(staleChunk())
    renderButton()
    fireEvent.click(screen.getByRole('button', { name: 'Equipo en PDF' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/versión nueva/i)
    expect(alert.textContent).not.toMatch(/Volvé a intentar/)
    expect(screen.getByRole('button', { name: 'Actualizar' })).toBeTruthy()
  })

  it('otro error sigue diciendo que se puede volver a intentar', async () => {
    const downloadSecurityRosterPdf = vi.fn(() => {
      throw { message: 'jsPDF se quedó sin memoria' }
    })
    loadSecurityPdf.mockResolvedValue({ downloadSecurityRosterPdf })
    renderButton()
    fireEvent.click(screen.getByRole('button', { name: 'Equipo en PDF' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('No se pudo generar el PDF. Volvé a intentar.')
    expect(screen.queryByRole('button', { name: 'Actualizar' })).toBeNull()
  })
})
