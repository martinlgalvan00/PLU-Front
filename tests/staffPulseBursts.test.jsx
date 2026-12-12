import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Ráfagas del pulso, la noche antes del torneo: la base es chica y la
 * comparten los teléfonos de la puerta.
 *
 * - «Pedir chequeo ahora» llega a ~30 teléfonos en el mismo instante: cada uno
 *   espera un tramo propio (0,4–4,4 s) antes de leer el pedido.
 * - En tanda (~30 respuestas en un minuto) el tablero de Métricas no relee
 *   con cada respuesta: como mucho una vez cada 8 s; una suelta, a los 2,5 s.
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

const { useStaffPulseBoard } = await import('../src/hooks/useStaffPulseBoard.js')
const { useStaffPulse } = await import('../src/hooks/useStaffPulse.js')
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
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  __resetRealtimeTopics()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('tablero del pulso en tanda', () => {
  it('30 respuestas en un minuto releen como mucho una vez cada 8 s', async () => {
    const onLoad = vi.fn(async () => ({ serverNow: new Date().toISOString() }))
    renderHook(() => useStaffPulseBoard(SLUG, onLoad))
    await settle()
    act(() => onStatus('SUBSCRIBED'))
    await settle()
    const before = onLoad.mock.calls.length
    for (let second = 0; second < 60; second += 2) {
      fire('pulse-changed')
      await settle(2_000)
    }
    const reloads = onLoad.mock.calls.length - before
    expect(reloads).toBeGreaterThanOrEqual(6)
    // Antes eran ~24 (cada 2,5 s como mucho); el sondeo de 45 s puede sumar una.
    expect(reloads).toBeLessThanOrEqual(9)
  })

  it('una respuesta suelta aparece a los 2,5 s', async () => {
    const onLoad = vi.fn(async () => ({ serverNow: new Date().toISOString() }))
    renderHook(() => useStaffPulseBoard(SLUG, onLoad))
    await settle()
    act(() => onStatus('SUBSCRIBED'))
    await settle()
    const before = onLoad.mock.calls.length
    fire('pulse-changed')
    await settle(2_000)
    expect(onLoad.mock.calls.length - before).toBe(0)
    await settle(600)
    expect(onLoad.mock.calls.length - before).toBe(1)
  })
})

describe('pedido de chequeo en los teléfonos', () => {
  async function phoneWithRandom(random) {
    vi.spyOn(Math, 'random').mockReturnValue(random)
    const fetchRequest = vi.fn(async () => ({ request: null, serverNow: new Date().toISOString() }))
    renderHook(() =>
      useStaffPulse({
        eventSlug: SLUG,
        accountId: 'u1',
        send: vi.fn(async () => ({})),
        fetchRequest,
      }),
    )
    await settle()
    act(() => onStatus?.('SUBSCRIBED'))
    await settle()
    const before = fetchRequest.mock.calls.length
    fire('pulse-request')
    return { fetchRequest, before }
  }

  it('cada teléfono lee el pedido en su propio tramo, no todos juntos', async () => {
    const early = await phoneWithRandom(0)
    await settle(300)
    expect(early.fetchRequest.mock.calls.length - early.before).toBe(0)
    await settle(200)
    expect(early.fetchRequest.mock.calls.length - early.before).toBe(1)
    cleanup()
    __resetRealtimeTopics()
    handlers.clear()
    vi.restoreAllMocks()

    const late = await phoneWithRandom(0.99)
    await settle(4_000)
    expect(late.fetchRequest.mock.calls.length - late.before).toBe(0)
    await settle(500)
    expect(late.fetchRequest.mock.calls.length - late.before).toBe(1)
  })
})
