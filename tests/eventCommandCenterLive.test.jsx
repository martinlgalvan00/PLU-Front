import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Tablero del operativo en Métricas: con la puerta llena los avisos de ingreso
 * no paran, y cada relectura es una RPC en una base chica que comparte con los
 * teléfonos de la puerta. Como mucho una cada 10 s por pestaña, y un aviso que
 * llega con una lectura en vuelo no se pierde.
 */

const handlers = new Map()
let onStatus = null
const channel = {
  on: vi.fn((_type, { event }, handler) => {
    handlers.set(event, handler)
    return channel
  }),
  subscribe: vi.fn((callback) => {
    onStatus = callback
    return channel
  }),
}
const fakeClient = { channel: vi.fn(() => channel), removeChannel: vi.fn(async () => {}) }

vi.mock('../src/lib/supabaseClient.js', () => ({
  isSupabaseConfigured: true,
  getSupabaseClient: async () => fakeClient,
}))

const { useEventCommandCenter } = await import('../src/hooks/useEventCommandCenter.js')
const { __resetRealtimeTopics } = await import('../src/lib/realtimeTopics.js')

const SLUG = 'torneo-a'
const fire = (event) => handlers.get('*')({ event, payload: { eventSlug: SLUG } })

async function settle(ms = 0) {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    if (ms) await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  __resetRealtimeTopics()
  handlers.clear()
  onStatus = null
})

afterEach(() => {
  cleanup()
  __resetRealtimeTopics()
  vi.useRealTimers()
})

describe('useEventCommandCenter en vivo', () => {
  it('una ráfaga de ingresos relee como mucho una vez cada 10 s', async () => {
    const onLoad = vi.fn(async () => ({ serverNow: new Date().toISOString() }))
    renderHook(() => useEventCommandCenter(SLUG, onLoad))
    await settle()
    act(() => onStatus('SUBSCRIBED'))
    await settle()
    const before = onLoad.mock.calls.length
    // 30 s de puerta llena: un ingreso por segundo.
    for (let second = 0; second < 30; second += 1) {
      fire('checkin-changed')
      await settle(1_000)
    }
    const reloads = onLoad.mock.calls.length - before
    expect(reloads).toBeGreaterThanOrEqual(2)
    // Antes eran ~10 (una cada 3 s); el sondeo de 30 s puede sumar una.
    expect(reloads).toBeLessThanOrEqual(4)
  })

  it('ingresos cada 3 s tampoco releen con cada uno; uno suelto se ve a los 4 s', async () => {
    const onLoad = vi.fn(async () => ({ serverNow: new Date().toISOString() }))
    renderHook(() => useEventCommandCenter(SLUG, onLoad))
    await settle()
    act(() => onStatus('SUBSCRIBED'))
    await settle()
    let before = onLoad.mock.calls.length
    for (let tick = 0; tick < 20; tick += 1) {
      fire('checkin-changed')
      await settle(3_000)
    }
    // 60 s: como mucho 6 por los avisos + 2 del sondeo de 30 s.
    expect(onLoad.mock.calls.length - before).toBeLessThanOrEqual(8)

    await settle(20_000)
    before = onLoad.mock.calls.length
    fire('tickets-changed')
    await settle(4_100)
    expect(onLoad.mock.calls.length - before).toBe(1)
  })

  it('un aviso que llega con una lectura en vuelo relee al terminar', async () => {
    let release
    const onLoad = vi
      .fn()
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
      .mockResolvedValue({ serverNow: new Date().toISOString() })
    const { result } = renderHook(() => useEventCommandCenter(SLUG, onLoad))
    await settle()
    expect(onLoad).toHaveBeenCalledTimes(1)
    act(() => void result.current.reload())
    await act(async () => {
      release({ serverNow: new Date().toISOString() })
    })
    await settle()
    expect(onLoad).toHaveBeenCalledTimes(2)
  })
})
