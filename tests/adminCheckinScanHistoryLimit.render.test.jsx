import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import AdminCheckinScanHistory from '../src/components/admin/AdminCheckinScanHistory.jsx'
import { SCAN_HISTORY_LIMIT } from '../src/services/checkinScanService.js'

afterEach(cleanup)

describe('AdminCheckinScanHistory: el contador no es el total del día', () => {
  it('dice que guarda los últimos N de la sesión', () => {
    const items = Array.from({ length: SCAN_HISTORY_LIMIT }, (_, index) => ({
      id: `h-${index}`,
      tone: 'success',
      checkedIn: true,
      outcome: 'ok',
      scannedAt: Date.now() - index * 1000,
      name: `Persona ${index}`,
    }))
    render(
      <I18nProvider>
        <AdminCheckinScanHistory items={items} collapsedCount={Infinity} />
      </I18nProvider>,
    )
    expect(
      screen.getByText(`Los últimos ${SCAN_HISTORY_LIMIT} leídos en este dispositivo durante la sesión. Tocá uno para volver a ver el resultado.`),
    ).toBeTruthy()
  })
})
