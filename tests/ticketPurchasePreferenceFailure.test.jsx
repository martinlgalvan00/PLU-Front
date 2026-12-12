import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const order = {
  id: 'order-1',
  amount: 20000,
  provider: 'mercado_pago',
  currency: 'ARS',
  reference: 'PLU-ABC',
  status: 'creado',
  buyerEmail: 'ana@example.com',
  createdAt: '2026-12-12T10:00:00Z',
}

const createTicketOrder = vi.fn()
const createPreference = vi.fn()

vi.mock('../src/services/ticketApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  createTicketOrder: (...args) => createTicketOrder(...args),
}))
vi.mock('../src/services/paymentService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  createPreference: (...args) => createPreference(...args),
}))

const { useAppData } = await import('../src/hooks/useAppData.js')

const purchaseEvent = { slug: 'pitbull', title: 'Pitbull Classic', ticketTypes: [] }
const attendees = [{ fullName: 'Ana Díaz', dni: '30111222', ticketTypeId: 't1', addonIds: [] }]
const buyer = { name: 'Ana Díaz', email: 'ana@example.com', phone: '' }

async function buy(result) {
  let response
  await act(async () => {
    response = await result.current.submitTicketPurchase(
      { preventDefault() {} },
      purchaseEvent,
      attendees,
      'mercado_pago',
      buyer,
    )
  })
  return response
}

describe('compra de entradas con Mercado Pago', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
    createTicketOrder.mockResolvedValue({
      order,
      tickets: [],
      orderAccessToken: 'token-1',
      mercadoPagoPublicKey: 'APP_USR-key',
    })
  })
  afterEach(() => vi.clearAllMocks())

  it('si falla la preferencia, la compra sigue: la orden queda para el checkout embebido', async () => {
    createPreference.mockRejectedValue(new Error('Mercado Pago no respondió'))
    const { result } = renderHook(() => useAppData())

    const response = await buy(result)

    expect(response.error).toBeUndefined()
    expect(response.createdOrder).toMatchObject({
      orderId: 'order-1',
      orderAccessToken: 'token-1',
      preferenceId: null,
      mercadoPagoPublicKey: 'APP_USR-key',
    })
    expect(result.current.createdOrder?.orderId).toBe('order-1')
  })

  it('con preferencia, la orden la trae', async () => {
    createPreference.mockResolvedValue({
      preference: { id: '123-pref', initPoint: 'https://mp.test/checkout' },
    })
    const { result } = renderHook(() => useAppData())

    const response = await buy(result)

    expect(createPreference).toHaveBeenCalledWith({
      paymentId: 'order-1',
      orderAccessToken: 'token-1',
    })
    expect(response.createdOrder.preferenceId).toBe('123-pref')
  })

  it('si falla crear la orden, sigue siendo un error de compra', async () => {
    createTicketOrder.mockRejectedValue(new Error('Sin cupo'))
    const { result } = renderHook(() => useAppData())

    const response = await buy(result)

    expect(response.error).toBe('Sin cupo')
    expect(createPreference).not.toHaveBeenCalled()
  })
})
