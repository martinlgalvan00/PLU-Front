import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PeopleExportBuilder from '../src/components/admin/PeopleExportBuilder.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { apiPost } from '../src/lib/api.js'
import { createCsv, downloadBlob } from '../src/services/exportService.js'

vi.mock('../src/lib/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  apiPost: vi.fn(),
}))
vi.mock('../src/services/exportService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  createCsv: vi.fn(() => true),
  downloadBlob: vi.fn(() => true),
}))

const EVENTS = [{ id: 'e1', slug: 'pitbull', title: 'Pitbull Classic' }]
const mount = () =>
  render(
    <I18nProvider>
      <PeopleExportBuilder events={EVENTS} />
    </I18nProvider>,
  )
const button = (name) => screen.getByRole('button', { name })
const order = () =>
  within(screen.getByRole('list'))
    .getAllByRole('listitem')
    .map((item) => item.dataset.field)

beforeEach(() => {
  window.localStorage.clear()
  window.matchMedia ??= () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  apiPost.mockImplementation(async (path) =>
    path.endsWith('/count')
      ? { total: 2 }
      : {
          generatedAt: '2026-12-30T15:00:00Z',
          total: 2,
          summary: { members: 2, events: [] },
          rows: [
            { fullName: 'Beto', phone: '11', email: 'b@plu.test' },
            { fullName: 'Ana', phone: '22', email: 'b@plu.test' },
          ],
        },
  )
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('exportador a medida', () => {
  it('exporta las personas y los datos elegidos, en el orden elegido', async () => {
    mount()
    expect(await screen.findByText('Personas: 2')).toBeTruthy()
    fireEvent.click(button('Pitbull Classic'))
    fireEvent.click(screen.getByRole('radio', { name: 'En todos los grupos a la vez' }))
    for (const label of ['Gimnasio', 'Ciudad']) {
      fireEvent.click(screen.getByRole('checkbox', { name: label }))
    }
    expect(order()).toEqual(['fullName', 'email', 'phone'])
    fireEvent.click(button('Subir Teléfono'))
    expect(order()).toEqual(['fullName', 'phone', 'email'])
    // En la punta el foco pasa al botón que sigue disponible.
    expect(document.activeElement).toBe(button('Bajar Teléfono'))

    await waitFor(() => expect(screen.getByText('Personas: 2')).toBeTruthy())
    fireEvent.click(button('Generar CSV'))
    await waitFor(() => expect(createCsv).toHaveBeenCalledTimes(1))
    expect(apiPost).toHaveBeenCalledWith('/api/exports/people', {
      groups: ['members', 'event:pitbull'],
      match: 'all',
      fields: ['fullName', 'phone', 'email'],
      format: 'csv',
    })
    expect(createCsv.mock.calls[0][1]).toEqual([
      { Nombre: 'Ana', Teléfono: '22', Email: 'b@plu.test' },
      { Nombre: 'Beto', Teléfono: '11', Email: 'b@plu.test' },
    ])
  })

  it('recuerda la última combinación y descarta un evento que ya no está', async () => {
    window.localStorage.setItem(
      'plu-admin-people-export',
      JSON.stringify({ groups: ['event:viejo'], fields: ['fullName', 'gym', 'inventado'] }),
    )
    mount()
    expect(order()).toEqual(['fullName', 'gym'])
    expect(button('Afiliados vigentes').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(button('Afiliados vigentes'))
    expect(screen.getByText('Elegí al menos un grupo de personas.')).toBeTruthy()
    expect(button('Generar PDF').disabled).toBe(true)
  })

  it('si el navegador no deja copiar, baja los mails sin repetir', async () => {
    mount()
    await screen.findByText('Personas: 2')
    fireEvent.click(button('Copiar mails'))
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1))
    expect(downloadBlob.mock.calls[0][1]).toMatch(/^Mails PLU .*\.txt$/)
    expect(downloadBlob.mock.calls[0][0].size).toBe('b@plu.test'.length)
  })
})
