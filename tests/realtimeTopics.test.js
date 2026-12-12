import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Un canal de Realtime por tópico, compartido (lib/realtimeTopics.js). En la
 * página de Seguridad la puerta, el pulso y el operativo escuchan el mismo
 * `event-checkin:<slug>`: antes el segundo nunca se enteraba de que estaba
 * conectado y el primero que se iba le cerraba el canal a los demás.
 */

let statusCallback = null
let wildcard = null
const channel = {
  on: vi.fn((_type, { event }, handler) => {
    if (event === '*') wildcard = handler
    return channel
  }),
  subscribe: vi.fn((callback) => {
    statusCallback = callback
    return channel
  }),
}
const client = { channel: vi.fn(() => channel), removeChannel: vi.fn(async () => 'ok') }

vi.mock('../src/lib/supabaseClient.js', () => ({
  isSupabaseConfigured: true,
  getSupabaseClient: async () => client,
}))

const { subscribeTopic, __resetRealtimeTopics, __openTopicCount } = await import('../src/lib/realtimeTopics.js')

const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

beforeEach(() => {
  vi.useFakeTimers()
  __resetRealtimeTopics()
  vi.clearAllMocks()
  statusCallback = null
  wildcard = null
})

afterEach(() => {
  __resetRealtimeTopics()
  vi.useRealTimers()
})

describe('subscribeTopic', () => {
  it('varios oyentes del mismo tópico comparten una sola suscripción', async () => {
    const a = { onEvent: vi.fn(), onStatus: vi.fn() }
    const b = { onEvent: vi.fn(), onStatus: vi.fn() }
    subscribeTopic('event-checkin:t', a)
    await flush()
    statusCallback('SUBSCRIBED')
    subscribeTopic('event-checkin:t', b)
    await flush()
    expect(client.channel).toHaveBeenCalledTimes(1)
    expect(channel.subscribe).toHaveBeenCalledTimes(1)
    // El que llega tarde también se entera de que está conectado.
    expect(b.onStatus).toHaveBeenCalledWith('SUBSCRIBED')

    wildcard({ event: 'checkin-changed', payload: { eventSlug: 't' } })
    expect(a.onEvent).toHaveBeenCalledWith('checkin-changed', expect.objectContaining({ event: 'checkin-changed' }))
    expect(b.onEvent).toHaveBeenCalledTimes(1)
  })

  it('el que se va no le cierra el canal a los demás; el último sí', async () => {
    const leaveA = subscribeTopic('event-checkin:t', { onEvent: vi.fn() })
    const b = { onEvent: vi.fn() }
    const leaveB = subscribeTopic('event-checkin:t', b)
    await flush()
    leaveA()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(client.removeChannel).not.toHaveBeenCalled()
    wildcard({ event: 'tickets-changed' })
    expect(b.onEvent).toHaveBeenCalledWith('tickets-changed', expect.anything())

    leaveB()
    expect(client.removeChannel).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(client.removeChannel).toHaveBeenCalledTimes(1)
    expect(__openTopicCount()).toBe(0)
  })

  it('cambiar de pestaña (salir y volver enseguida) no cierra ni reabre el canal', async () => {
    const leave = subscribeTopic('event-checkin:t', { onEvent: vi.fn() })
    await flush()
    leave()
    subscribeTopic('event-checkin:t', { onEvent: vi.fn() })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(client.removeChannel).not.toHaveBeenCalled()
    expect(client.channel).toHaveBeenCalledTimes(1)
  })

  it('los cortes y la reconexión llegan a todos', async () => {
    const a = { onStatus: vi.fn() }
    const b = { onStatus: vi.fn() }
    subscribeTopic('event-checkin:t', a)
    subscribeTopic('event-checkin:t', b)
    await flush()
    statusCallback('CHANNEL_ERROR')
    statusCallback('SUBSCRIBED')
    for (const listener of [a, b]) {
      expect(listener.onStatus.mock.calls.map(([status]) => status)).toEqual(['CHANNEL_ERROR', 'SUBSCRIBED'])
    }
  })

  it('un oyente que falla no corta a los demás', async () => {
    const ok = { onEvent: vi.fn() }
    subscribeTopic('event-checkin:t', {
      onEvent: () => {
        throw new Error('roto')
      },
    })
    subscribeTopic('event-checkin:t', ok)
    await flush()
    wildcard({ event: 'checkin-changed' })
    expect(ok.onEvent).toHaveBeenCalledTimes(1)
  })
})
