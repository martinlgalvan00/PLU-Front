import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

/**
 * El encabezado de Cobros cuenta lo de la cola que se está mirando. Antes era
 * siempre el de atletas: en Entradas decía "0 por validar" con órdenes
 * esperando justo debajo.
 */

vi.mock('../src/providers/AdminTourProvider.jsx', () => ({
  useAdminTour: () => ({ startTour: () => {} }),
}))
vi.mock('../src/services/platformSettingsAdminService.js', () => ({
  fetchPlatformFeatureToggles: vi.fn(async () => ({
    membershipValidationEnabled: true,
    registrationValidationEnabled: true,
    ticketValidationEnabled: true,
  })),
}))
vi.mock('../src/pages/admin/AthletePaymentOrdersSection.jsx', () => ({
  default: () => <div data-testid="athlete-queue" />,
}))
vi.mock('../src/pages/admin/TicketOrdersSection.jsx', () => ({
  default: () => <div data-testid="ticket-queue" />,
}))
vi.mock('../src/components/admin/PaymentExpiryPanel.jsx', () => ({
  default: () => <div data-testid="expiry-panel" />,
}))
vi.mock('../src/components/admin/PaymentProofsPanel.jsx', () => ({
  default: () => <div data-testid="proofs-panel" />,
}))
vi.mock('../src/components/admin/PaymentOrderSearch.jsx', () => ({
  default: ({ onSelectResult }) => (
    <button
      type="button"
      data-testid="cross-search"
      onClick={() => onSelectResult({ kind: 'ticket', id: 't1', reference: 'TORD-1' })}
    >
      resultado
    </button>
  ),
}))

const PaymentsOperationsSection = (await import('../src/pages/admin/PaymentsOperationsSection.jsx'))
  .default

beforeAll(() => {
  window.matchMedia ??= () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })
  window.HTMLElement.prototype.scrollIntoView ??= () => {}
})

afterEach(cleanup)

function renderPayments(pendingTicketOrders) {
  return render(
    <I18nProvider>
      <PaymentsOperationsSection
        canEdit
        pendingTicketOrders={pendingTicketOrders}
        ticketEvents={[]}
        onApprovePayment={async () => ({})}
        onRejectPayment={async () => ({})}
        onApproveTicketOrder={async () => ({})}
        onRejectTicketOrder={async () => ({})}
        onRefresh={async () => {}}
      />
    </I18nProvider>,
  )
}

const strip = () =>
  screen.getByLabelText(/cola de cobros por validar/i, {
    selector: 'p',
  })

describe('Cobros — encabezado según la cola activa', () => {
  it('en Entradas cuenta las órdenes de entradas por validar y suma su importe', () => {
    renderPayments([
      { amount: 34000, currency: 'ARS', paymentProofPath: 'p/a.png' },
      { amount: 51000, currency: 'ARS', paymentProofPath: 'p/b.png' },
    ])

    fireEvent.click(screen.getByRole('tab', { name: /entradas/i }))

    const header = within(strip())
    expect(header.getByText('2')).toBeTruthy()
    expect(header.getByText(/85\.000/)).toBeTruthy()
  })

  it('con monedas mezcladas no inventa un total', () => {
    renderPayments([
      { amount: 34000, currency: 'ARS', paymentProofPath: 'p/a.png' },
      { amount: 120, currency: 'USD', paymentProofPath: 'p/c.png' },
    ])

    fireEvent.click(screen.getByRole('tab', { name: /entradas/i }))

    const header = within(strip())
    expect(header.getByText('2')).toBeTruthy()
    expect(header.getByText('—')).toBeTruthy()
  })

  it('en Atletas no mezcla las órdenes de entradas', () => {
    renderPayments([{ amount: 34000, currency: 'ARS', paymentProofPath: 'p/a.png' }])

    expect(within(strip()).queryByText(/34\.000/)).toBeNull()
  })
})
