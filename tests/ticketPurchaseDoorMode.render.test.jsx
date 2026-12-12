import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { buildDoorPurchaseLink, isDoorPurchase } from '../src/lib/ticketsRoute.js'

/**
 * Link de la gente que está en la fila (`/entradas?evento=…&puerta=1`): la
 * compra de siempre, y al subir el comprobante, en vez de "lo validamos en 48
 * horas", le dice que muestre el DNI en la puerta.
 */

vi.mock('../src/components/ui/TicketPassPreview.jsx', () => ({
  default: () => <div data-testid="ticket-pass-preview" />,
}))
vi.mock('../src/components/ui/MercadoPagoEmbeddedCheckout.jsx', () => ({
  default: () => <div data-testid="mp-embedded" />,
}))
vi.mock('../src/components/ui/CardPreviewModal.jsx', () => ({
  default: () => null,
}))

const TicketPurchaseSection = (await import('../src/components/ui/TicketPurchaseSection.jsx'))
  .default

const event = { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' }
const pricing = {
  eventDays: [],
  ticketTypes: [{ id: 'general', name: 'General', price: 20000 }],
  addons: [],
}

function pendingOrder(overrides = {}) {
  return {
    type: 'tickets',
    orderId: 'order-1',
    eventTitle: event.title,
    eventSlug: event.slug,
    quantity: 1,
    amount: 20000,
    currency: 'ARS',
    reference: 'TORD-AB12CD',
    paymentMethod: 'transferencia',
    manualPaymentChannel: 'bank_transfer',
    status: 'pendiente',
    paymentProofUploadedAt: '2026-12-12T12:00:00.000Z',
    ...overrides,
  }
}

function renderSection(props) {
  return render(
    <I18nProvider>
      <TicketPurchaseSection
        editorial
        showPassPreview={false}
        event={event}
        pricing={pricing}
        tickets={[]}
        manualPaymentEnabled
        onSubmit={() => {}}
        onUploadPaymentProof={() => {}}
        {...props}
      />
    </I18nProvider>,
  )
}

afterEach(cleanup)

describe('link de compra para la fila', () => {
  it('arma la URL corta con el evento y el modo puerta', () => {
    expect(buildDoorPurchaseLink('https://www.pluarg.com/', 'pitbull-classic-2026')).toBe(
      'https://www.pluarg.com/entradas?evento=pitbull-classic-2026&puerta=1',
    )
    expect(isDoorPurchase('?evento=pitbull-classic-2026&puerta=1')).toBe(true)
    expect(isDoorPurchase('?evento=pitbull-classic-2026')).toBe(false)
    expect(isDoorPurchase('?puerta=0')).toBe(false)
  })
})

describe('TicketPurchaseSection en modo puerta', () => {
  it('con el comprobante subido manda a mostrar el DNI en la puerta, con el código', () => {
    renderSection({ doorMode: true, createdOrder: pendingOrder() })
    expect(screen.getByRole('heading', { name: 'Listo: mostrale tu DNI a seguridad' })).toBeTruthy()
    expect(screen.getAllByText('TORD-AB12CD').length).toBeGreaterThan(0)
    expect(screen.queryByText(/valida en hasta 48 horas/)).toBeNull()
  })

  it('sin el link, la compra por transferencia sigue igual', () => {
    renderSection({ createdOrder: pendingOrder() })
    expect(screen.queryByRole('heading', { name: 'Listo: mostrale tu DNI a seguridad' })).toBeNull()
  })

  it('antes de subir el comprobante no dice que ya está', () => {
    renderSection({
      doorMode: true,
      createdOrder: pendingOrder({ paymentProofUploadedAt: null }),
    })
    expect(screen.queryByRole('heading', { name: 'Listo: mostrale tu DNI a seguridad' })).toBeNull()
  })
})
