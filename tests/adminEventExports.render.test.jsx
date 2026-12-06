import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

const fetchExportSnapshot = vi.fn()
const runExport = vi.fn()
vi.mock('../src/services/participantsExport.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    fetchExportSnapshot: (...args) => fetchExportSnapshot(...args),
    runExport: (...args) => runExport(...args),
  }
})

const { default: AdminEventExports } = await import('../src/components/admin/AdminEventExports.jsx')

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const SNAPSHOT = {
  event: { slug: 'pitbull', title: 'Pitbull Classic' },
  dataset: 'participants',
  cutoff: '2026-12-12T14:00:00Z',
  total: 3,
  truncated: false,
  rows: [
    {
      kind: 'athlete',
      ref: 'INS-AAAA0001',
      name: 'Martina Gómez',
      docSuffix: '1222',
      status: 'confirmada',
      category: 'Raw -63',
    },
    {
      kind: 'athlete',
      ref: 'INS-AAAA0002',
      name: 'Ángel Ruiz',
      docSuffix: '3333',
      status: 'pendiente_pago',
      category: 'Raw -83',
    },
    {
      kind: 'spectator',
      ref: 'TCK-0001',
      name: 'Juan Pérez',
      docSuffix: '0001',
      status: 'pagada',
      ticketType: 'General',
      firstCheckInAt: '2026-12-12T13:00:00Z',
    },
  ],
}

function renderPanel() {
  return render(
    <I18nProvider>
      <AdminEventExports eventSlug="pitbull" />
    </I18nProvider>,
  )
}

describe('AdminEventExports', () => {
  it('no lee la base hasta que se abre, y muestra conteo y hora de corte', async () => {
    fetchExportSnapshot.mockResolvedValue(SNAPSHOT)
    renderPanel()
    expect(fetchExportSnapshot).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Abrir exportaciones' }))
    expect(await screen.findByText('3 de 3 registros')).toBeTruthy()
    expect(fetchExportSnapshot).toHaveBeenCalledWith('pitbull', 'participants', 'preview')
    expect(screen.getByText(/^Datos al /)).toBeTruthy()
    expect(screen.getByRole('table').textContent).toContain('Martina Gómez')
  })

  it('el recorte filtra la vista previa', async () => {
    fetchExportSnapshot.mockResolvedValue(SNAPSHOT)
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Abrir exportaciones' }))
    await screen.findByText('3 de 3 registros')

    fireEvent.change(screen.getByLabelText('Recorte'), { target: { value: 'competitors_pending' } })
    expect(await screen.findByText('1 de 3 registros')).toBeTruthy()
    const table = screen.getByRole('table')
    expect(table.textContent).toContain('Ángel Ruiz')
    expect(table.textContent).not.toContain('Martina')
  })

  it('al descargar pide una foto nueva con el formato y exporta solo las columnas marcadas', async () => {
    fetchExportSnapshot.mockResolvedValue(SNAPSHOT)
    runExport.mockResolvedValue(3)
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Abrir exportaciones' }))
    await screen.findByText('3 de 3 registros')

    const columns = screen.getByRole('group', { name: 'Columnas' })
    fireEvent.click(within(columns).getByLabelText('Doc.'))
    fireEvent.click(screen.getByRole('button', { name: 'CSV' }))

    await waitFor(() => expect(runExport).toHaveBeenCalledTimes(1))
    expect(fetchExportSnapshot).toHaveBeenLastCalledWith('pitbull', 'participants', 'csv')
    const call = runExport.mock.calls[0][0]
    expect(call.format).toBe('csv')
    expect(call.columnKeys).not.toContain('docSuffix')
    expect(call.columnKeys).toContain('name')
    expect(call.rows).toHaveLength(3)
    expect(await screen.findByText('Listo: 3 registros exportados.')).toBeTruthy()
  })

  it('sin la migración avisa que no está habilitado', async () => {
    fetchExportSnapshot.mockRejectedValue(Object.assign(new Error('no'), { status: 503 }))
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Abrir exportaciones' }))
    expect(await screen.findByText(/todavía no están habilitadas/)).toBeTruthy()
  })

  it('cambiar de juego de datos reinicia columnas y orden', async () => {
    fetchExportSnapshot.mockResolvedValue(SNAPSHOT)
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Abrir exportaciones' }))
    await screen.findByText('3 de 3 registros')

    fetchExportSnapshot.mockResolvedValue({ ...SNAPSHOT, dataset: 'incidents', rows: [], total: 0 })
    fireEvent.change(screen.getByLabelText('Datos'), { target: { value: 'incidents' } })
    await waitFor(() =>
      expect(fetchExportSnapshot).toHaveBeenLastCalledWith('pitbull', 'incidents', 'preview'),
    )
    expect(screen.queryByLabelText('Recorte')).toBeNull()
    expect(
      within(screen.getByRole('group', { name: 'Columnas' })).getByLabelText('Detalle').checked,
    ).toBe(true)
  })
})
