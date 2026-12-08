import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

/**
 * Validar en tanda desde Cobros › Entradas: aprobar una transferencia saca la
 * fila de la cola sin esperar la relectura y abre sola la siguiente orden con
 * comprobante; con la última, el diálogo se cierra.
 */

const TICKET_CONFIRM = /^habilitar qr$/i
const listTicketOrders = vi.fn()
const getTicketPaymentProofUrl = vi.fn()

vi.mock('../src/services/ticketApi.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    listTicketOrders: (...args) => listTicketOrders(...args),
    getTicketPaymentProofUrl: (...args) => getTicketPaymentProofUrl(...args),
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
  getTicketPaymentProofUrl.mockReset()
})

function order(id, name, dni) {
  return {
    orderId: id,
    reference: `TORD-${id}`,
    amount: 15000,
    currency: 'ARS',
    status: 'pendiente',
    provider: 'manual',
    manualPaymentChannel: 'bank_transfer',
    paymentProofPath: `${id}/proof.png`,
    paymentProofUploadedAt: '2026-12-01T12:00:00.000Z',
    createdAt: '2026-12-01T12:00:00.000Z',
    eventSlug: 'pitbull-classic-2026',
    eventTitle: 'Pitbull Classic 2026',
    ticketCount: 1,
    attendees: [{ name, dni }],
    buyerEmail: `${id}@example.com`,
  }
}

describe('TicketOrdersSection · cola de validación', () => {
  it('al aprobar abre la siguiente orden y con la última cierra', async () => {
    const queue = [order('ord-1', 'Camila Rearte', '30111222'), order('ord-2', 'Bruno Díaz', '30222333')]
    // Como el servidor: lo aprobado deja de figurar en la cola.
    const approved = new Set()
    listTicketOrders.mockImplementation(async () => {
      const open = queue.filter((item) => !approved.has(item.orderId))
      return {
        orders: open,
        counts: { pending: open.length, pendingWithProof: open.length, all: 2 },
      }
    })
    getTicketPaymentProofUrl.mockResolvedValue('https://example.test/proof.pdf')
    const onApproveTicketOrder = vi.fn(async (orderId) => {
      approved.add(orderId)
      return {}
    })

    render(
      <I18nProvider>
        <TicketOrdersSection
          canEdit
          events={[]}
          pendingTicketOrders={[]}
          onApproveTicketOrder={onApproveTicketOrder}
        />
      </I18nProvider>,
    )

    const validateButtons = await screen.findAllByRole('button', { name: /^validar$/i })
    fireEvent.click(validateButtons[0])

    let dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getAllByText(/Camila Rearte/).length).toBeGreaterThan(0)
    const confirm = await waitFor(() => {
      const button = dialog.getByRole('button', { name: TICKET_CONFIRM })
      expect(button.disabled).toBe(false)
      return button
    })
    fireEvent.click(confirm)

    await waitFor(() => expect(onApproveTicketOrder).toHaveBeenCalledWith('ord-1', {}))
    // Sin cerrar: el mismo diálogo pasa a la orden siguiente.
    await waitFor(() => {
      dialog = within(screen.getByRole('dialog'))
      expect(dialog.getAllByText(/Bruno Díaz/).length).toBeGreaterThan(0)
    })

    const nextConfirm = await waitFor(() => {
      const button = within(screen.getByRole('dialog')).getByRole('button', { name: TICKET_CONFIRM })
      expect(button.disabled).toBe(false)
      return button
    })
    fireEvent.click(nextConfirm)

    await waitFor(() => expect(onApproveTicketOrder).toHaveBeenCalledWith('ord-2', {}))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
