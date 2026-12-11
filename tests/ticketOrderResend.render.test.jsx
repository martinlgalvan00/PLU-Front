import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

/**
 * Reenviar las entradas por mail desde Cobros › Entradas: sólo una compra
 * acreditada y con casilla ofrece la acción, el diálogo dice a qué mail sale
 * antes de mandarlo, y un envío que falla deja el diálogo abierto.
 */

const listTicketOrders = vi.fn()
const resendTicketOrder = vi.fn()

vi.mock('../src/services/ticketApi.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    listTicketOrders: (...args) => listTicketOrders(...args),
    resendTicketOrder: (...args) => resendTicketOrder(...args),
  }
})

const TicketOrdersSection = (await import('../src/pages/admin/TicketOrdersSection.jsx')).default

beforeAll(() => {
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })
  }
  if (typeof window.ResizeObserver === 'undefined') {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

afterEach(() => {
  cleanup()
  listTicketOrders.mockReset()
  resendTicketOrder.mockReset()
})

function order(overrides = {}) {
  return {
    orderId: 'ord-1',
    reference: 'TORD-abc123',
    amount: 15000,
    currency: 'ARS',
    status: 'aprobado',
    provider: 'manual',
    manualPaymentChannel: 'bank_transfer',
    paymentProofPath: 'ord-1/proof.png',
    paymentProofUploadedAt: '2026-03-01T12:00:00.000Z',
    createdAt: '2026-03-01T12:00:00.000Z',
    eventSlug: 'pitbull-classic-2026',
    eventTitle: 'Pitbull Classic 2026',
    ticketCount: 1,
    attendees: [{ name: 'Camila Rearte', dni: '30111222' }],
    buyerEmail: 'compra@example.com',
    ...overrides,
  }
}

function renderWith(orders, { canEdit = true } = {}) {
  listTicketOrders.mockResolvedValue({
    orders,
    counts: { pending: 0, aprobado: orders.length, rechazado: 0, cancelado: 0, all: orders.length },
  })
  return render(
    <I18nProvider>
      <TicketOrdersSection canEdit={canEdit} events={[]} pendingTicketOrders={[]} />
    </I18nProvider>,
  )
}

const RESEND = 'Reenviar entradas por mail'

describe('TicketOrdersSection · reenviar entradas por mail', () => {
  it('lo ofrece sólo en una acreditada con mail del comprador', async () => {
    renderWith([
      order(),
      order({ orderId: 'ord-open', reference: 'TORD-open', status: 'pendiente' }),
      order({ orderId: 'ord-nomail', reference: 'TORD-nomail', buyerEmail: null }),
    ])

    fireEvent.click(await screen.findByRole('button', { name: /^Todas/ }))
    const approved = (await screen.findByText('TORD-abc123')).closest('tr')
    expect(within(approved).getByRole('button', { name: RESEND })).toBeTruthy()
    expect(
      within(screen.getByText('TORD-open').closest('tr')).queryByRole('button', { name: RESEND }),
    ).toBeNull()
    expect(
      within(screen.getByText('TORD-nomail').closest('tr')).queryByRole('button', {
        name: RESEND,
      }),
    ).toBeNull()
  })

  it('no lo ofrece sin permiso de edición', async () => {
    renderWith([order()], { canEdit: false })
    const row = (await screen.findByText('TORD-abc123')).closest('tr')
    expect(within(row).queryByRole('button', { name: RESEND })).toBeNull()
  })

  it('confirma la casilla antes de mandar y reenvía la orden', async () => {
    resendTicketOrder.mockResolvedValue({ status: 'sent' })
    renderWith([order()])

    const row = (await screen.findByText('TORD-abc123')).closest('tr')
    fireEvent.click(within(row).getByRole('button', { name: RESEND }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('compra@example.com')).toBeTruthy()
    // Abrir el diálogo no manda nada: hace falta confirmar.
    expect(resendTicketOrder).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Reenviar por mail' }))
    await waitFor(() => expect(resendTicketOrder).toHaveBeenCalledWith('ord-1'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('si el servidor no lo pudo mandar, deja el diálogo abierto con el error', async () => {
    resendTicketOrder.mockResolvedValue({ status: 'failed' })
    renderWith([order()])

    const row = (await screen.findByText('TORD-abc123')).closest('tr')
    fireEvent.click(within(row).getByRole('button', { name: RESEND }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reenviar por mail' }))

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'No se pudo reenviar el mail.',
    )
    expect(screen.getByRole('dialog')).toBeTruthy()
  })
})
