import { act, cleanup, renderHook } from '@testing-library/react'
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
  cleanup()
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

  it('después del último escalón sigue reintentando cada 60 s', async () => {
    store.state.load = vi.fn(async () => {
      throw new Error('sin señal')
    })
    renderHook(() => useTicketCheckoutAvailability('pitbull-classic-2026'))
    await act(async () => {})
    const ladder = AVAILABILITY_RETRY_MS.reduce((sum, ms) => sum + ms, 0)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ladder)
    })
    const afterLadder = store.state.load.mock.calls.length
    expect(afterLadder).toBe(AVAILABILITY_RETRY_MS.length + 1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000 * 3)
    })
    expect(store.state.load.mock.calls.length).toBe(afterLadder + 3)
  })

  it('cuando vuelve la señal reintenta enseguida y los medios aparecen', async () => {
    let online = false
    store.state.load = vi.fn(async () => {
      if (!online) throw new Error('sin señal')
      store.state.data = { checkout: CHECKOUT }
      for (const listener of store.state.listeners) listener({ data: store.state.data })
      return store.state.data
    })
    const { result } = renderHook(() => useTicketCheckoutAvailability('pitbull-classic-2026'))
    await act(async () => {})
    expect(result.current.channels.bank_transfer).toBe(false)

    online = true
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    expect(store.state.load).toHaveBeenCalledTimes(2)
    expect(result.current.channels.bank_transfer).toBe(true)

    // Con dato, ni la red ni la pestaña disparan otra lectura.
    await act(async () => {
      window.dispatchEvent(new Event('online'))
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(120_000)
    })
    expect(store.state.load).toHaveBeenCalledTimes(2)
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
