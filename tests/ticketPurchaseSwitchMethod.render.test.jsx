import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

/**
 * Después de crear la orden, la persona puede cambiar de medio de pago
 * (transferencia o efectivo sin comprobante) sin volver a cargar todo, o
 * arrancar otra compra con la anterior acreditada.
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

afterEach(cleanup)

const TOKEN = 'a'.repeat(40)

function sectionElement(props) {
  return (
    <I18nProvider>
      <TicketPurchaseSection
        editorial
        showPassPreview={false}
        event={event}
        pricing={pricing}
        tickets={[]}
        manualPaymentEnabled
        cashEnabled
        onSubmit={() => {}}
        onUploadPaymentProof={() => {}}
        {...props}
      />
    </I18nProvider>
  )
}

describe('cambiar el medio de pago de la compra en curso', () => {
  it('pide confirmar, cancela la orden y vuelve al paso de pago', async () => {
    const order = pendingOrder({
      manualPaymentChannel: 'cash_pitbull',
      paymentProofUploadedAt: null,
      orderAccessToken: TOKEN,
    })
    const onSwitchPaymentMethod = vi.fn(async () => ({ ok: true }))
    const view = render(sectionElement({ createdOrder: order, onSwitchPaymentMethod }))

    fireEvent.click(screen.getByRole('button', { name: 'Cambiar medio de pago' }))
    expect(onSwitchPaymentMethod).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Sí, cambiar' }))
    await waitFor(() => expect(onSwitchPaymentMethod).toHaveBeenCalledWith(order))

    // El hook limpia la orden en curso: la sección vuelve al formulario.
    view.rerender(sectionElement({ createdOrder: null, onSwitchPaymentMethod }))
    expect(await screen.findByRole('heading', { name: /Cómo pagás/ })).toBeTruthy()
  })

  it('si no se pudo, lo dice y deja la compra como estaba', async () => {
    const onSwitchPaymentMethod = vi.fn(async () => ({
      error: 'Esta compra ya no se puede cambiar. Escribinos y lo resolvemos.',
    }))
    render(
      sectionElement({
        createdOrder: pendingOrder({ paymentProofUploadedAt: null, orderAccessToken: TOKEN }),
        onSwitchPaymentMethod,
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar medio de pago' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sí, cambiar' }))
    expect((await screen.findByRole('alert')).textContent).toContain('ya no se puede cambiar')
    expect(screen.getByRole('button', { name: 'Seguir con este' })).toBeTruthy()
  })

  it('con el comprobante ya subido no se ofrece', () => {
    render(
      sectionElement({
        createdOrder: pendingOrder({ orderAccessToken: TOKEN }),
        onSwitchPaymentMethod: vi.fn(),
      }),
    )
    expect(screen.queryByRole('button', { name: 'Cambiar medio de pago' })).toBeNull()
  })

  it('con la compra acreditada ofrece comprar otra entrada desde el principio', async () => {
    const onStartNewPurchase = vi.fn()
    const view = render(
      sectionElement({
        createdOrder: pendingOrder({ status: 'aprobado', orderAccessToken: TOKEN }),
        onStartNewPurchase,
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Comprar otra entrada' }))
    expect(onStartNewPurchase).toHaveBeenCalledTimes(1)
    view.rerender(sectionElement({ createdOrder: null, onStartNewPurchase }))
    expect(await screen.findByRole('heading', { name: /Elegí tus entradas/ })).toBeTruthy()
  })
})
