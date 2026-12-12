import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import AdminEventDashboardExport from '../src/components/admin/AdminEventDashboardExport.jsx'
import { downloadEventDashboard } from '../src/services/eventDashboardExport.js'
import { buildEventDashboardRows } from '../shared/eventDashboard.js'
import { RAW } from './support/eventDashboardRaw.js'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function renderCard(download) {
  return render(
    <I18nProvider>
      <AdminEventDashboardExport eventSlug="pitbull-classic-2026" download={download} />
    </I18nProvider>,
  )
}

describe('AdminEventDashboardExport', () => {
  it('descarga y dice con qué datos', async () => {
    let finish
    const download = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    renderCard(download)
    const button = screen.getByRole('button', { name: /Descargar Excel con tablero/ })
    fireEvent.click(button)

    expect(download).toHaveBeenCalledWith('pitbull-classic-2026')
    expect(button.disabled).toBe(true)
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(screen.getByText('Armando el Excel…')).toBeTruthy()
    fireEvent.click(button)
    expect(download).toHaveBeenCalledTimes(1)

    finish({ cutoffLabel: '12/12/2026 13:30', tickets: 381, competitors: 251, scans: 40, truncated: false })
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe(
        'Descargado con datos al 12/12/2026 13:30: 381 entradas, 251 competidores y 40 ingresos.',
      ),
    )
    expect(button.disabled).toBe(false)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('avisa si la descarga vino recortada', async () => {
    renderCard(vi.fn().mockResolvedValue({ cutoffLabel: 'x', tickets: 1, competitors: 0, scans: 0, truncated: true }))
    fireEvent.click(screen.getByRole('button', { name: /Descargar Excel/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('tope de filas')
  })

  it('si falla, lo dice y deja reintentar', async () => {
    renderCard(vi.fn().mockRejectedValue(new Error('Demasiadas exportaciones seguidas.')))
    const button = screen.getByRole('button', { name: /Descargar Excel/ })
    fireEvent.click(button)
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('No se pudo armar el Excel'))
    expect(button.disabled).toBe(false)
  })
})

describe('downloadEventDashboard', () => {
  it('arma un .xlsx con el nombre del evento', async () => {
    const data = buildEventDashboardRows(RAW, { now: new Date('2026-12-12T16:30:00Z') })
    const download = vi.fn()
    const result = await downloadEventDashboard('pitbull-classic-2026', {
      fetchData: vi.fn().mockResolvedValue({ ...data, truncated: false }),
      download,
    })
    const [blob, name] = download.mock.calls[0]
    expect(name).toMatch(/^tablero-pitbull-classic-2026-\d{4}-\d{2}-\d{2}\.xlsx$/)
    expect(blob.type).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(blob.size).toBeGreaterThan(5000)
    expect(result).toEqual({ cutoffLabel: '12/12/2026 13:30', tickets: 4, competitors: 3, scans: 3, truncated: false })
  })
})
