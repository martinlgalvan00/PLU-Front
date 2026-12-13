import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

const downloadStationDoorList = vi.fn()
vi.mock('../src/services/stationDoorListPdf.js', () => ({
  downloadStationDoorList: (...args) => downloadStationDoorList(...args),
}))

const { default: StationDoorListDownload } = await import('../src/components/admin/StationDoorListDownload.jsx')

afterEach(cleanup)
beforeEach(() => {
  downloadStationDoorList.mockReset()
})

function renderDownload(props = {}) {
  return render(
    <I18nProvider>
      <StationDoorListDownload eventSlug="pitbull-classic-2026" {...props} />
    </I18nProvider>,
  )
}

const button = () => screen.getByRole('button', { name: /bajar lista/i })

describe('lista de respaldo del puesto: descarga', () => {
  it('arranca con la consigna y una sola acción, rotulada por su título', () => {
    renderDownload()
    expect(screen.getByRole('region', { name: /respaldo sin sistema/i })).toBeTruthy()
    expect(screen.getByText(/al empezar el turno/i)).toBeTruthy()
    // La consigna fija no compite con el estado del escaneo del puesto.
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(button().disabled).toBe(false)
  })

  it('mientras prepara la lista el botón queda ocupado y un segundo toque no repite la descarga', async () => {
    let finish
    downloadStationDoorList.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    renderDownload()
    fireEvent.click(button())
    fireEvent.click(button())
    expect(downloadStationDoorList).toHaveBeenCalledTimes(1)
    expect(button().getAttribute('aria-busy')).toBe('true')
    expect(button().disabled).toBe(true)
    expect(screen.getByText(/preparando/i).getAttribute('aria-live')).toBe('polite')
    finish(12)
    await waitFor(() => expect(screen.getByText(/12 personas/)).toBeTruthy())
    expect(screen.queryByRole('status')).toBeNull()
    expect(button().disabled).toBe(false)
    expect(button().hasAttribute('aria-busy')).toBe(false)
  })

  it('con una sola persona usa el singular', async () => {
    downloadStationDoorList.mockResolvedValue(1)
    renderDownload()
    fireEvent.click(button())
    await waitFor(() => expect(screen.getByText(/1 persona\./)).toBeTruthy())
  })

  // 12/12, Pitbull: con la base ocupada la API responde 503 un instante; la
  // persona veía «No se pudo bajar» y tenía que volver a tocar.
  it('si el servidor está ocupado (5xx) reintenta una vez sola antes de avisar', async () => {
    downloadStationDoorList.mockRejectedValueOnce({ status: 503 }).mockResolvedValueOnce(12)
    renderDownload()
    fireEvent.click(button())
    await waitFor(() => expect(screen.getByText(/12 personas/)).toBeTruthy(), { timeout: 3000 })
    expect(downloadStationDoorList).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('el freno (429) no se reintenta solo', async () => {
    downloadStationDoorList.mockRejectedValueOnce({ status: 429 })
    renderDownload()
    fireEvent.click(button())
    await screen.findByRole('alert')
    expect(downloadStationDoorList).toHaveBeenCalledTimes(1)
  })

  it('el freno de descargas (429) avisa como alerta y deja reintentar', async () => {
    downloadStationDoorList.mockRejectedValue(Object.assign(new Error('throttled'), { status: 429 }))
    renderDownload()
    fireEvent.click(button())
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/varias veces/i)
    expect(alert.getAttribute('data-state')).toBe('throttled')
    expect(button().disabled).toBe(false)
  })

  it('cualquier otra falla dice que se reintente con señal', async () => {
    downloadStationDoorList.mockRejectedValue(Object.assign(new Error('boom'), { status: 503 }))
    renderDownload()
    fireEvent.click(button())
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/con señal/i)
    expect(alert.getAttribute('data-state')).toBe('failed')
  })

  it('sin señal no se puede bajar y explica que use la que ya tiene', () => {
    renderDownload({ online: false })
    expect(button().disabled).toBe(true)
    expect(screen.getByText(/se baja con señal/i)).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
    fireEvent.click(button())
    expect(downloadStationDoorList).not.toHaveBeenCalled()
  })

  it('pide la lista del evento del puesto, en el idioma de la pantalla', async () => {
    downloadStationDoorList.mockResolvedValue(3)
    renderDownload()
    fireEvent.click(button())
    await waitFor(() => expect(downloadStationDoorList).toHaveBeenCalled())
    const [slug, options] = downloadStationDoorList.mock.calls[0]
    expect(slug).toBe('pitbull-classic-2026')
    expect(options.locale).toBe('es')
    expect(typeof options.t).toBe('function')
  })
})
