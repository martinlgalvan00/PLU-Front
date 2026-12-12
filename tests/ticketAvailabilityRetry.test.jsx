import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Sin disponibilidad, el paso de pago no tiene medios. Un 429 o un corte en la
 * primera lectura dejaba la compra trabada hasta recargar: ahora se reintenta.
 */
const store = vi.hoisted(() => {
  const state = { data: null, listeners: new Set(), load: null }
  return {
    state,
    ticketAvailabilityStore: {
      read: () => (state.data ? { data: state.data } : null),
      subscribe: (_key, listener) => {
        state.listeners.add(listener)
        return () => state.listeners.delete(listener)
      },
      load: (...args) => state.load(...args),
    },
  }
})
vi.mock('../src/services/eventLiveStore.js', () => ({
  ticketAvailabilityStore: store.ticketAvailabilityStore,
}))

const { AVAILABILITY_RETRY_MS, useTicketCheckoutAvailability } = await import(
  '../src/hooks/useTicketAvailability.js'
)

const CHECKOUT = {
  ticketEnabled: true,
  channels: { mercado_pago: false, bank_transfer: true, cash_pitbull: true, wise_transfer: false },
}

beforeEach(() => {
  vi.useFakeTimers()
  store.state.data = null
  store.state.listeners.clear()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('disponibilidad de entradas con reintentos', () => {
  it('si la primera lectura falla, reintenta y los medios aparecen', async () => {
    let calls = 0
    store.state.load = vi.fn(async () => {
      calls += 1
      if (calls === 1) throw new Error('429')
      store.state.data = { checkout: CHECKOUT }
      for (const listener of store.state.listeners) listener({ data: store.state.data })
      return store.state.data
    })

    const { result } = renderHook(() => useTicketCheckoutAvailability('pitbull-classic-2026'))
    await act(async () => {})
    expect(result.current.channels.bank_transfer).toBe(false)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(AVAILABILITY_RETRY_MS[0])
    })
    expect(store.state.load).toHaveBeenCalledTimes(2)
    expect(result.current.channels.bank_transfer).toBe(true)
  })

  it('al cerrar la pantalla deja de reintentar', async () => {
    store.state.load = vi.fn(async () => {
      throw new Error('red')
    })
    const { unmount } = renderHook(() => useTicketCheckoutAvailability('pitbull-classic-2026'))
    await act(async () => {})
    unmount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000)
    })
    expect(store.state.load).toHaveBeenCalledTimes(1)
  })
})
