import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import BuyerTicketsWallet from '../src/components/ui/BuyerTicketsWallet.jsx'
import TicketPdfSheet from '../src/components/ui/TicketPdfSheet.jsx'

/**
 * El PDF es para reenviar: tiene que salir una hoja por entrada con el QR y el
 * titular correctos, solo de entradas con QR vivo, y sin datos personales de
 * más (DNI). El rasterizado real (html2canvas/jsPDF) se prueba en el navegador;
 * acá se fija el cableado.
 */

vi.mock('../src/components/ui/TicketPassPreview.jsx', () => ({
  default: ({ attendeeName }) => <div data-testid="ticket-pass-preview">{attendeeName}</div>,
}))

vi.mock('../src/services/eventCardService.js', () => ({
  generateEventCard: vi.fn(),
  downloadCard: vi.fn(),
  buildCardFilename: vi.fn(() => 'pase.png'),
  preloadEventCardCapture: vi.fn().mockResolvedValue({}),
  inlineImageAsDataUrl: vi.fn().mockResolvedValue(null),
}))

const buildTicketsPdf = vi.fn()
const saveTicketsPdf = vi.fn()
const shareTicketsPdf = vi.fn()
const saveTicketPdfFiles = vi.fn()
const shareTicketPdfFiles = vi.fn()
const canSharePdf = vi.fn(() => false)

vi.mock('../src/services/ticketPdfService.js', () => ({
  buildTicketsPdf: (...args) => buildTicketsPdf(...args),
  saveTicketsPdf: (...args) => saveTicketsPdf(...args),
  shareTicketsPdf: (...args) => shareTicketsPdf(...args),
  saveTicketPdfFiles: (...args) => saveTicketPdfFiles(...args),
  shareTicketPdfFiles: (...args) => shareTicketPdfFiles(...args),
  canSharePdf: () => canSharePdf(),
  prepareTicketPdfHero: vi.fn().mockResolvedValue(null),
  waitForSheetsReady: vi.fn().mockResolvedValue(undefined),
  sheetEntries: (stage, items) =>
    items.map((item, index) => ({
      node: stage.querySelectorAll('[data-ticket-sheet]')[index],
      qrText: item.qrText,
    })),
}))

beforeEach(() => {
  buildTicketsPdf.mockReset().mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }))
  saveTicketsPdf.mockReset()
  shareTicketsPdf.mockReset().mockResolvedValue(true)
  saveTicketPdfFiles.mockReset().mockResolvedValue(undefined)
  shareTicketPdfFiles.mockReset().mockResolvedValue(true)
  canSharePdf.mockReset().mockReturnValue(false)
})

afterEach(cleanup)

function ticket(overrides = {}) {
  return {
    id: 'tk-1',
    attendeeName: 'Camila Rearte',
    attendeeDni: '30111222',
    ticketCode: 'TCK-1',
    qrToken: 'qr-1',
    gateCode: 'AB12CD',
    eventSlug: 'pitbull-classic-2026',
    eventTitle: 'Pitbull Classic 2026',
    ...overrides,
  }
}

function renderWallet(props = {}) {
  return render(
    <I18nProvider>
      <BuyerTicketsWallet orderStatus="aprobado" tickets={[ticket()]} {...props} />
    </I18nProvider>,
  )
}

describe('PDF de entradas en la billetera', () => {
  it('arma una hoja con el QR y el titular de la entrada y la descarga', async () => {
    renderWallet()

    fireEvent.click(screen.getByRole('button', { name: 'Descargar PDF' }))

    await waitFor(() => expect(saveTicketsPdf).toHaveBeenCalledTimes(1))
    const [entries] = buildTicketsPdf.mock.calls[0]
    expect(entries).toHaveLength(1)
    expect(new URL(entries[0].qrText).searchParams.get('credencial')).toBe('qr-1')
    expect(saveTicketsPdf.mock.calls[0][1]).toBe('entrada-pitbull-classic-2026-camila-rearte.pdf')
  })

  it('no manda el PDF a compartir salvo que se pida con «Compartir»', async () => {
    canSharePdf.mockReturnValue(true)
    renderWallet()

    fireEvent.click(screen.getByRole('button', { name: 'Descargar PDF' }))
    await waitFor(() => expect(saveTicketsPdf).toHaveBeenCalledTimes(1))
    expect(shareTicketsPdf).not.toHaveBeenCalled()

    saveTicketsPdf.mockClear()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Descargar PDF' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Compartir' }))
    await waitFor(() => expect(shareTicketsPdf).toHaveBeenCalledTimes(1))
    // Se compartió: no se descarga además.
    expect(saveTicketsPdf).not.toHaveBeenCalled()
  })

  it('si el navegador no puede compartir, no ofrece «Compartir»', () => {
    renderWallet()
    expect(screen.queryByRole('button', { name: 'Compartir' })).toBeNull()
  })

  it('si compartir no es posible a último momento, descarga igual', async () => {
    canSharePdf.mockReturnValue(true)
    shareTicketsPdf.mockResolvedValue(false)
    renderWallet()

    fireEvent.click(screen.getByRole('button', { name: 'Compartir' }))
    await waitFor(() => expect(saveTicketsPdf).toHaveBeenCalledTimes(1))
  })

  it('«todas» arma un PDF por entrada, solo las que tienen QR vivo, en orden', async () => {
    renderWallet({
      tickets: [
        ticket(),
        ticket({ id: 'tk-2', attendeeName: 'Camila Rearte', ticketCode: 'TCK-2', qrToken: 'qr-2', gateCode: 'ZX98QW' }),
        ticket({ id: 'tk-3', attendeeName: 'Sellada', qrToken: null, gateCode: null, passSealed: true }),
      ],
    })

    // La sellada figura en «Repartir entradas», sin acciones y diciendo por qué.
    expect(screen.getByText('Se habilita antes del evento')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Descargar la entrada de Sellada' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Las 2 entradas, un PDF cada una' }))

    await waitFor(() => expect(saveTicketPdfFiles).toHaveBeenCalledTimes(1))
    // Un PDF por entrada: dos armados, cada uno con una sola hoja.
    expect(buildTicketsPdf).toHaveBeenCalledTimes(2)
    expect(buildTicketsPdf.mock.calls.map(([entries]) => entries.length)).toEqual([1, 1])
    expect(
      buildTicketsPdf.mock.calls.map(([entries]) => new URL(entries[0].qrText).searchParams.get('credencial')),
    ).toEqual(['qr-1', 'qr-2'])
    // Misma titular en las dos: el código de la entrada hace único cada archivo.
    expect(saveTicketPdfFiles.mock.calls[0][0].map((file) => file.filename)).toEqual([
      'entrada-pitbull-classic-2026-camila-rearte-tck-1.pdf',
      'entrada-pitbull-classic-2026-camila-rearte-tck-2.pdf',
    ])
    expect(saveTicketsPdf).not.toHaveBeenCalled()
  })

  it('«todas» en un celular las manda juntas a la hoja de compartir, un archivo por entrada', async () => {
    canSharePdf.mockReturnValue(true)
    renderWallet({
      tickets: [ticket(), ticket({ id: 'tk-2', attendeeName: 'Juan Perez', ticketCode: 'TCK-2', qrToken: 'qr-2' })],
    })

    fireEvent.click(screen.getByRole('button', { name: 'Las 2 entradas, un PDF cada una' }))

    await waitFor(() => expect(shareTicketPdfFiles).toHaveBeenCalledTimes(1))
    expect(shareTicketPdfFiles.mock.calls[0][0]).toHaveLength(2)
    expect(saveTicketPdfFiles).not.toHaveBeenCalled()
  })

  it('«Repartir entradas»: cada persona baja o manda solo su PDF', async () => {
    canSharePdf.mockReturnValue(true)
    renderWallet({
      tickets: [ticket(), ticket({ id: 'tk-2', attendeeName: 'Juan Perez', ticketCode: 'TCK-2', qrToken: 'qr-2' })],
    })

    fireEvent.click(screen.getByRole('button', { name: 'Enviar la entrada a Juan Perez' }))
    await waitFor(() => expect(shareTicketsPdf).toHaveBeenCalledTimes(1))
    const [entries] = buildTicketsPdf.mock.calls.at(-1)
    expect(entries).toHaveLength(1)
    expect(new URL(entries[0].qrText).searchParams.get('credencial')).toBe('qr-2')
    expect(shareTicketsPdf.mock.calls[0][1]).toBe('entrada-pitbull-classic-2026-juan-perez.pdf')
  })

  it('con una sola entrada no ofrece «todas»', () => {
    renderWallet()
    expect(screen.queryByRole('button', { name: /un PDF cada una/ })).toBeNull()
  })

  it('una entrada sin QR vivo no ofrece PDF', () => {
    renderWallet({ tickets: [ticket({ qrToken: null, gateCode: null, passSealed: true })] })
    expect(screen.queryByRole('button', { name: 'Descargar PDF' })).toBeNull()
  })

  it('si armar el PDF falla, lo dice y no descarga nada', async () => {
    buildTicketsPdf.mockRejectedValue(new Error('canvas'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    renderWallet()

    fireEvent.click(screen.getByRole('button', { name: 'Descargar PDF' }))

    expect((await screen.findByRole('alert')).textContent).toContain('No pudimos armar el PDF')
    expect(saveTicketsPdf).not.toHaveBeenCalled()
    // Y la acción vuelve a quedar disponible para reintentar.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Descargar PDF' }).hasAttribute('disabled')).toBe(false),
    )
  })
})

describe('TicketPdfSheet', () => {
  function renderSheet(props = {}) {
    return render(
      <I18nProvider>
        <TicketPdfSheet
          eventTitle="Pitbull Classic 2026"
          date="sábado 12 de diciembre"
          venue="La Troupe Multiespacio"
          dayLabel="Día 1 · sáb, 12 dic"
          holder="Camila Rearte"
          gateCode="AB12CD"
          ticketCode="TCK-1"
          {...props}
        />
      </I18nProvider>,
    )
  }

  it('lleva evento, datos, titular y código, y deja el hueco del QR', () => {
    const { container } = renderSheet()

    // El evento encabeza la hoja y se repite en la portada, como en una entrada de estadio.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Pitbull Classic 2026')
    expect(screen.getByText('La Troupe Multiespacio')).toBeTruthy()
    expect(screen.getByText('Camila Rearte')).toBeTruthy()
    expect(screen.getByText('AB12CD')).toBeTruthy()
    expect(container.querySelector('[data-ticket-qr]')).toBeTruthy()
  })

  it('el documento va enmascarado: el archivo circula por chats', () => {
    const { container } = renderSheet({ attendeeDni: '30111222', holderDocument: '••••1222' })
    expect(screen.getByText('••••1222')).toBeTruthy()
    expect(container.textContent).not.toContain('30111222')
  })

  it('no repite «Día 1» cuando el tipo de entrada ya es la jornada', () => {
    const { container } = renderSheet({ accessTitle: 'Día 1' })
    expect(container.querySelector('.ticket-pdf__access')).toBeNull()
  })

  it('con varias entradas marca cuál es de cuántas', () => {
    renderSheet({ position: { index: 2, total: 3 } })
    expect(screen.getByText('Entrada 2 de 3')).toBeTruthy()
  })
})
