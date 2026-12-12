import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { withPendingCount } from '../src/lib/documentMeta.js'

/**
 * 12/12: un comprobante subido esperaba 97 min de mediana a que alguien abriera
 * Cobros, y aprobar lleva ~13 s. El contador del menú se cargaba una vez al
 * entrar; ahora escucha `ticket-orders` desde cualquier sección del panel.
 */

const meRequest = vi.fn()
const listPendingTicketOrders = vi.fn()
const topics = []

vi.mock('../src/lib/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  meRequest: (...args) => meRequest(...args),
}))
vi.mock('../src/services/ticketApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  listPendingTicketOrders: (...args) => listPendingTicketOrders(...args),
}))
vi.mock('../src/hooks/useBroadcastTopic.js', () => ({
  useBroadcastTopic: (topic, events, onChange) => {
    topics.push({ topic, events, onChange })
    return { connected: Boolean(topic) }
  },
}))

const { useAppData } = await import('../src/hooks/useAppData.js')

const withProof = (id) => ({
  id,
  paymentProofPath: `proofs/${id}.jpg`,
  amount: 10000,
  currency: 'ARS',
})
const latestTicketOrdersListener = () =>
  topics.filter((entry) => entry.topic === 'ticket-orders').at(-1)

beforeEach(() => {
  window.localStorage.clear()
  topics.length = 0
  listPendingTicketOrders.mockReset().mockResolvedValue({ orders: [] })
})

afterEach(cleanup)

describe('contador de Cobros en vivo', () => {
  it('admin: escucha ticket-orders y relee los pendientes sin pasar por "cargando"', async () => {
    meRequest.mockResolvedValue({
      user: { id: 'admin-1', role: 'admin_plu_arg', email: 'admin@example.com' },
    })
    const { result } = renderHook(() => useAppData())
    await waitFor(() => expect(listPendingTicketOrders).toHaveBeenCalled())
    await waitFor(() => expect(latestTicketOrdersListener()).toBeTruthy())
    expect(latestTicketOrdersListener().events).toEqual(['orders-changed'])

    listPendingTicketOrders.mockResolvedValue({ orders: [withProof('o1'), withProof('o2')] })
    const loadingStates = []
    await act(async () => {
      const pending = latestTicketOrdersListener().onChange()
      loadingStates.push(result.current.pendingTicketOrdersLoading)
      await pending
    })

    expect(loadingStates).toEqual([false])
    expect(result.current.pendingTicketOrders).toHaveLength(2)
    expect(result.current.adminNavBadges.payments).toBe(2)
  })

  it('un error de la relectura en vivo no tapa la lista que ya se ve', async () => {
    meRequest.mockResolvedValue({
      user: { id: 'admin-1', role: 'admin_plu_arg', email: 'admin@example.com' },
    })
    listPendingTicketOrders.mockResolvedValue({ orders: [withProof('o1')] })
    const { result } = renderHook(() => useAppData())
    await waitFor(() => expect(result.current.pendingTicketOrders).toHaveLength(1))

    listPendingTicketOrders.mockRejectedValue(new Error('sin señal'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await act(async () => {
      await latestTicketOrdersListener().onChange()
    })

    expect(result.current.pendingTicketOrders).toHaveLength(1)
    expect(result.current.pendingTicketOrdersError).toBeNull()
  })

  it('atleta: no se suscribe ni pide pendientes', async () => {
    meRequest.mockResolvedValue({ user: null })
    renderHook(() => useAppData())
    await waitFor(() => expect(topics.length).toBeGreaterThan(0))
    expect(topics.filter((entry) => entry.topic === 'ticket-orders')).toEqual([])
    expect(listPendingTicketOrders).not.toHaveBeenCalled()
  })
})

describe('withPendingCount', () => {
  it('antepone la cantidad y la reemplaza sin acumular prefijos', () => {
    expect(withPendingCount('PLU Argentina', 3)).toBe('(3) PLU Argentina')
    expect(withPendingCount('(3) PLU Argentina', 5)).toBe('(5) PLU Argentina')
    expect(withPendingCount('(99+) PLU Argentina', 120)).toBe('(99+) PLU Argentina')
  })

  it('sin pendientes devuelve el título limpio', () => {
    expect(withPendingCount('(4) PLU Argentina', 0)).toBe('PLU Argentina')
    expect(withPendingCount('PLU Argentina', null)).toBe('PLU Argentina')
    expect(withPendingCount('(2) Evento (2026)', -1)).toBe('Evento (2026)')
  })
})
