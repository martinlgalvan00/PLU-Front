import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Grilla pública en vivo: `schedule-changed` en `event-schedule:<slug>` la
 * relee enseguida, sin volver a 'loading'. Con el aviso conectado el sondeo
 * se espacia; si se cae, vuelve al minuto.
 */

const live = { connected: false, onChange: null, topic: null }

vi.mock('../src/hooks/useBroadcastTopic.js', () => ({
  useBroadcastTopic: (topic, _events, onChange) => {
    live.topic = topic
    live.onChange = onChange
    return { connected: live.connected }
  },
}))
vi.mock('../src/services/eventRegistrationApi.js', () => ({
  fetchPublicEventSchedule: vi.fn(),
}))

const { fetchPublicEventSchedule } = await import('../src/services/eventRegistrationApi.js')
const { PUBLIC_SCHEDULE_PUSH_REFRESH_MS, PUBLIC_SCHEDULE_REFRESH_MS, usePublicEventSchedule } =
  await import('../src/hooks/usePublicEventSchedule.js')

const schedule = (label) => ({
  enabled: true,
  platforms: [],
  days: [{ dayIndex: 0, label, lanes: [], sessionCount: 1 }],
  hasContent: true,
})

async function flush(ms = 0) {
  await act(async () => {
    await Promise.resolve()
    if (ms) await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  live.connected = false
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.resetAllMocks()
})

describe('usePublicEventSchedule en vivo', () => {
  it('escucha el tópico del evento y relee al aviso sin pasar por loading', async () => {
    fetchPublicEventSchedule.mockResolvedValueOnce(schedule('Sábado'))
    const { result } = renderHook(() => usePublicEventSchedule('torneo-a'))
    await flush()
    expect(live.topic).toBe('event-schedule:torneo-a')

    const statuses = []
    fetchPublicEventSchedule.mockResolvedValueOnce(schedule('Domingo'))
    act(() => live.onChange())
    statuses.push(result.current.status)
    await flush()

    expect(statuses).not.toContain('loading')
    expect(result.current.schedule.days[0].label).toBe('Domingo')
    expect(fetchPublicEventSchedule).toHaveBeenCalledTimes(2)
  })

  it('apagada no escucha nada', () => {
    renderHook(() => usePublicEventSchedule('torneo-a', { enabled: false }))
    expect(live.topic).toBeNull()
  })

  it('con el aviso conectado el sondeo se espacia, y vuelve al minuto si se cae', async () => {
    fetchPublicEventSchedule.mockResolvedValue(schedule('Sábado'))
    live.connected = true
    const { rerender } = renderHook(() => usePublicEventSchedule('torneo-a'))
    await flush()
    expect(fetchPublicEventSchedule).toHaveBeenCalledTimes(1)

    await flush(PUBLIC_SCHEDULE_REFRESH_MS)
    expect(fetchPublicEventSchedule).toHaveBeenCalledTimes(1)
    await flush(PUBLIC_SCHEDULE_PUSH_REFRESH_MS - PUBLIC_SCHEDULE_REFRESH_MS)
    expect(fetchPublicEventSchedule).toHaveBeenCalledTimes(2)

    live.connected = false
    rerender()
    await flush()
    // Cambiar el ritmo no vuelve a pedir.
    expect(fetchPublicEventSchedule).toHaveBeenCalledTimes(2)
    await flush(PUBLIC_SCHEDULE_REFRESH_MS)
    expect(fetchPublicEventSchedule).toHaveBeenCalledTimes(3)
  })
})
