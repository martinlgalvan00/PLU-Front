import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { cheapestTicketTypePrice, displayTicketTypePrice } from '../src/lib/eventPricing.js'

vi.mock('../src/components/ui/TicketPassPreview.jsx', () => ({
  default: () => <div data-testid="ticket-pass-preview" />,
}))
vi.mock('../src/components/ui/MercadoPagoEmbeddedCheckout.jsx', () => ({
  default: () => <div data-testid="mp-embedded" />,
}))
vi.mock('../src/components/ui/CardPreviewModal.jsx', () => ({ default: () => null }))
vi.mock('../src/motion/MotionContentSwap.tsx', () => ({
  default: ({ children }) => <div>{children}</div>,
}))

const TicketPurchaseSection = (await import('../src/components/ui/TicketPurchaseSection.jsx'))
  .default

/**
 * Con Mercado Pago apagado sólo se cobra por transferencia o efectivo, al
 * precio manual. La pantalla anunciaba el de lista ($17.000) y cobraba $15.000.
 */
const types = [
  { id: 'pg-1', name: 'PÚBLICO GENERAL 1 DÍA', price: 17000, manualPrice: 15000 },
  { id: 'coach-1', name: 'ENTRENADOR 1 DÍA', price: 27000, manualPrice: 25000 },
  { id: 'sin-manual', name: 'OTRO', price: 30000, manualPrice: null },
]

afterEach(cleanup)

describe('precio que se muestra sin Mercado Pago', () => {
  it('es el manual si existe; con Mercado Pago abierto, el de lista', () => {
    expect(displayTicketTypePrice(types[0], { mercadoPagoOpen: false })).toBe(15000)
    expect(displayTicketTypePrice(types[2], { mercadoPagoOpen: false })).toBe(30000)
    expect(displayTicketTypePrice(types[0])).toBe(17000)
    expect(cheapestTicketTypePrice({ ticketTypes: types }, { mercadoPagoOpen: false })).toBe(15000)
    expect(cheapestTicketTypePrice({ ticketTypes: types })).toBe(17000)
  })

  it('el paso de entradas muestra lo que se cobra', () => {
    render(
      <I18nProvider>
        <TicketPurchaseSection
          editorial
          event={{ slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' }}
          pricing={{ eventDays: [], ticketTypes: types, addons: [] }}
          tickets={[]}
          createdOrder={null}
          mercadoPagoEnabled={false}
          manualPaymentEnabled
          cashEnabled
          onSubmit={() => {}}
          onUploadPaymentProof={() => {}}
        />
      </I18nProvider>,
    )
    const prices = [...document.querySelectorAll('.ticket-type-options__price')].map((el) =>
      el.textContent.replace(/\D/g, ''),
    )
    expect(prices).toEqual(['15000', '25000', '30000'])
    expect(screen.queryByText(/17\.000/)).toBeNull()
  })
})
