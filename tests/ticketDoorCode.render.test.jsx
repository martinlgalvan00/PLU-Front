import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import TicketDoorCode from '../src/components/ui/TicketDoorCode.jsx'
import BuyerTicketsWallet from '../src/components/ui/BuyerTicketsWallet.jsx'
import AccountTicketWallets from '../src/components/ui/AccountTicketWallets.jsx'
import { ticketDoorCode } from '../src/lib/ticketDoorCode.js'
import { generateCredentialQr } from '../src/lib/credentialQr.js'

vi.mock('../src/components/ui/TicketPassPreview.jsx', () => ({
  default: ({ attendeeName }) => <div data-testid="ticket-pass-preview">{attendeeName}</div>,
}))

vi.mock('../src/lib/credentialQr.js', async (importOriginal) => ({
  ...(await importOriginal()),
  peekCredentialQr: () => null,
  generateCredentialQr: vi.fn(() => Promise.resolve('data:image/png;base64,QR')),
}))

afterEach(cleanup)

const pendingCash = {
  status: 'pendiente',
  reference: 'TORD-2d32bc7e3c09e1ee',
  manualPaymentChannel: 'cash_pitbull',
  paymentProofUploadedAt: null,
  amount: 25000,
  currency: 'ARS',
}

const ticket = { id: 'tk-1', attendeeName: 'Camila Rearte', ticketCode: 'TCK-1' }

function withI18n(node) {
  return render(<I18nProvider>{node}</I18nProvider>)
}

describe('código para la puerta', () => {
  it('lo dice grande, con qué hacer y el monto; el lector lo deletrea', () => {
    withI18n(<TicketDoorCode door={ticketDoorCode(pendingCash)} />)
    const card = screen.getByRole('region', { name: 'Mostrale este código a seguridad' })
    expect(within(card).getByText('09E1EE')).toBeTruthy()
    expect(within(card).getByText('Código 0 9 E 1 E E')).toBeTruthy()
    expect(card.textContent).toMatch(/Pagás \$\s?25\.000 en efectivo/)
    expect(card.textContent).toContain('TORD-2d32bc7e3c09e1ee')
  })

  it('dibuja el QR de la compra para que seguridad la escanee en vez de tipear', async () => {
    withI18n(<TicketDoorCode door={ticketDoorCode(pendingCash)} />)
    const card = screen.getByRole('region', { name: 'Mostrale este código a seguridad' })
    const qr = await within(card).findByRole('img', { name: 'QR de tu compra para seguridad' })
    expect(qr.getAttribute('src')).toBe('data:image/png;base64,QR')
    expect(generateCredentialQr).toHaveBeenCalledWith('PLUCOMPRA:TORD-2d32bc7e3c09e1ee')
  })

  it('sin compra para la puerta no dibuja nada', () => {
    const { container } = withI18n(<TicketDoorCode door={null} />)
    expect(container.textContent).toBe('')
  })

  it('Mis entradas: la compra sin pagar lo muestra arriba de las entradas', () => {
    withI18n(
      <BuyerTicketsWallet
        orderStatus="pendiente"
        tickets={[ticket]}
        doorCode={ticketDoorCode(pendingCash)}
      />,
    )
    expect(screen.getByRole('region', { name: 'Mostrale este código a seguridad' })).toBeTruthy()
  })

  it('Mis entradas: aprobada ya tiene QR, el código no aparece', () => {
    withI18n(
      <BuyerTicketsWallet
        orderStatus="aprobado"
        tickets={[{ ...ticket, qrToken: 'qr-1', gateCode: 'AB12CD' }]}
        doorCode={ticketDoorCode(pendingCash)}
      />,
    )
    expect(screen.queryByText('09E1EE')).toBeNull()
  })

  it('la cuenta lo arma desde la compra, y con dos compras juntas no adivina cuál', () => {
    const wallet = (references) => ({
      key: `w-${references.length}`,
      order: pendingCash,
      references,
      event: { title: 'Pitbull', slug: 'pitbull' },
      tickets: [ticket],
    })
    withI18n(<AccountTicketWallets wallets={[wallet(['TORD-2d32bc7e3c09e1ee'])]} />)
    expect(screen.getByText('09E1EE')).toBeTruthy()
    cleanup()
    withI18n(
      <AccountTicketWallets
        wallets={[wallet(['TORD-2d32bc7e3c09e1ee', 'TORD-ffff0000aaaa1111'])]}
      />,
    )
    expect(screen.queryByText('09E1EE')).toBeNull()
  })
})

describe('una sola tarjeta por compra en la pantalla', () => {
  it('Mis entradas no repite el código que ya muestra la compra en curso', () => {
    const wallet = {
      key: 'w',
      order: pendingCash,
      references: ['TORD-2d32bc7e3c09e1ee'],
      event: { title: 'Pitbull', slug: 'pitbull' },
      tickets: [ticket],
    }
    withI18n(<AccountTicketWallets wallets={[wallet]} doorCodeShownFor="TORD-2d32bc7e3c09e1ee" />)
    expect(screen.queryByText('09E1EE')).toBeNull()
  })
})
