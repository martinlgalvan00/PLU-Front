import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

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
 * 12/12: "erazokarend@gamil.com" compró online, el QR rebotó y llegó a la
 * puerta sin nada. El formulario sugiere el dominio conocido antes de comprar.
 */
const event = { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' }
const pricing = {
  eventDays: [],
  ticketTypes: [{ id: 'pg', name: 'PÚBLICO GENERAL', price: 15000, validityMode: 'event_days' }],
  addons: [],
}

afterEach(cleanup)

describe('compra online: mail mal escrito', () => {
  it('sugiere el dominio y lo corrige con un toque', () => {
    const { container } = render(
      <I18nProvider>
        <TicketPurchaseSection
          event={event}
          pricing={pricing}
          tickets={[]}
          createdOrder={null}
          onSubmit={() => {}}
          onUploadPaymentProof={() => {}}
        />
      </I18nProvider>,
    )
    const email = container.querySelector('[name="buyer-email"]')
    fireEvent.change(email, { target: { value: 'erazokarend@gamil.com' } })
    fireEvent.click(
      screen.getByRole('button', { name: /¿Quisiste decir erazokarend@gmail\.com\?/ }),
    )
    expect(email.value).toBe('erazokarend@gmail.com')
    expect(screen.queryByRole('button', { name: /¿Quisiste decir/ })).toBeNull()
  })

  it('un mail bien escrito no muestra nada', () => {
    const { container } = render(
      <I18nProvider>
        <TicketPurchaseSection
          event={event}
          pricing={pricing}
          tickets={[]}
          createdOrder={null}
          onSubmit={() => {}}
          onUploadPaymentProof={() => {}}
        />
      </I18nProvider>,
    )
    fireEvent.change(container.querySelector('[name="buyer-email"]'), {
      target: { value: 'noelia@empresa.com.ar' },
    })
    expect(screen.queryByRole('button', { name: /¿Quisiste decir/ })).toBeNull()
  })
})
