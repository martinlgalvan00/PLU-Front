import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import BuyerTicketsWallet from '../src/components/ui/BuyerTicketsWallet.jsx'

/**
 * Modo puerta de "Mis entradas": el QR de cada entrada a pantalla completa,
 * con el mismo texto que el pase y el PDF, y un paso entre las entradas de la
 * compra. El dibujo real del QR se prueba en el navegador.
 */

vi.mock('../src/components/ui/TicketPassPreview.jsx', () => ({
  default: ({ attendeeName }) => <div data-testid="ticket-pass-preview">{attendeeName}</div>,
}))

const generateCredentialQr = vi.fn((text) => Promise.resolve(`data:image/png;base64,${btoa(text)}`))
vi.mock('../src/lib/credentialQr.js', async (importOriginal) => ({
  ...(await importOriginal()),
  generateCredentialQr: (text) => generateCredentialQr(text),
}))

afterEach(() => {
  cleanup()
  generateCredentialQr.mockClear()
})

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

describe('BuyerTicketsWallet — modo puerta', () => {
  it('abre el QR de la entrada elegida a pantalla completa, con su código de puerta y sin DNI', async () => {
    renderWallet()

    fireEvent.click(screen.getByRole('button', { name: 'Mostrar en la puerta' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Camila Rearte')).toBeTruthy()
    expect(within(dialog).getByText('AB12CD')).toBeTruthy()
    const image = await within(dialog).findByRole('img', { name: 'QR de ingreso de Camila Rearte' })
    // Mismo texto que el pase y el PDF: la URL de verificación con el token.
    expect(generateCredentialQr).toHaveBeenCalledWith(expect.stringContaining('qr-1'))
    expect(image.getAttribute('src')).toContain('data:image/png')
    expect(dialog.textContent).not.toContain('30111222')
  })

  it('con varias entradas pasa de una a otra y cierra con el botón', async () => {
    renderWallet({
      tickets: [
        ticket(),
        ticket({ id: 'tk-2', attendeeName: 'Agustín Pérez', qrToken: 'qr-2', gateCode: 'ZX98YW', ticketCode: 'TCK-2' }),
      ],
    })

    fireEvent.click(screen.getByRole('button', { name: 'Mostrar en la puerta' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Entrada 1 de 2')).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Entrada siguiente' }))
    expect(within(dialog).getByText('Agustín Pérez')).toBeTruthy()
    expect(within(dialog).getByText('ZX98YW')).toBeTruthy()
    expect(await within(dialog).findByRole('img', { name: 'QR de ingreso de Agustín Pérez' })).toBeTruthy()
    expect(generateCredentialQr).toHaveBeenLastCalledWith(expect.stringContaining('qr-2'))

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cerrar' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('imprime los QR de toda la compra de entrada y pasa de una a otra con las flechas', async () => {
    renderWallet({
      tickets: [
        ticket(),
        ticket({ id: 'tk-2', attendeeName: 'Agustín Pérez', qrToken: 'qr-2', gateCode: 'ZX98YW', ticketCode: 'TCK-2' }),
      ],
    })
    // Precarga: el siguiente en la fila ya está impreso antes de pedirlo.
    expect(generateCredentialQr).toHaveBeenCalledWith(expect.stringContaining('qr-1'))
    expect(generateCredentialQr).toHaveBeenCalledWith(expect.stringContaining('qr-2'))

    fireEvent.click(screen.getByRole('button', { name: 'Mostrar en la puerta' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.keyDown(within(dialog).getByText('Camila Rearte'), { key: 'ArrowRight' })
    expect(within(dialog).getByText('Entrada 2 de 2')).toBeTruthy()
    expect(await within(dialog).findByRole('img', { name: 'QR de ingreso de Agustín Pérez' })).toBeTruthy()

    fireEvent.keyDown(within(dialog).getByText('Entrada 2 de 2'), { key: 'ArrowLeft' })
    expect(within(dialog).getByText('Entrada 1 de 2')).toBeTruthy()
  })

  it('sin QR vivo no ofrece el modo puerta', () => {
    renderWallet({ orderStatus: 'pendiente' })
    expect(screen.queryByRole('button', { name: 'Mostrar en la puerta' })).toBeNull()
  })

  it('pinta las acciones extra sobre la entrada elegida', () => {
    const renderTicketActions = vi.fn((selected) => <span>extra de {selected.attendeeName}</span>)
    renderWallet({ renderTicketActions })
    expect(screen.getByText('extra de Camila Rearte')).toBeTruthy()
    expect(renderTicketActions).toHaveBeenCalledWith(expect.objectContaining({ id: 'tk-1' }))
  })
})
