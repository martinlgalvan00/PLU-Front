import { beforeEach, describe, expect, it, vi } from 'vitest'

// B8: los ingresos agotados de la cola del puesto sólo volvían con el evento
// 'online' o con "Reintentar". Con el wifi "conectado" y el servidor
// intermitente, ese evento no llega: quedaban trabados y a medianoche se
// perdían. El latido de la cola los reabre cada ~5 min.

const memory = new Map()
vi.mock('idb-keyval', () => ({
  createStore: () => 'store',
  get: async (key) => memory.get(key),
  set: async (key, value) => {
    memory.set(key, value)
  },
  del: async (key) => {
    memory.delete(key)
  },
  keys: async () => [...memory.keys()],
}))
vi.mock('../src/lib/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  apiRequest: vi.fn(),
  apiGetMeta: vi.fn(),
}))

const { CHECKIN_SYNC, shouldReopenExhausted } = await import('../src/lib/checkinSyncConfig.js')
const db = await import('../src/lib/offlineCheckinDb.js')
const { syncPendingCheckins } = await import('../src/services/offlineCheckinSync.js')

const EVENT = 'pitbull'
const TOKEN = '6a1f8c2e-7b3d-4e5f-9a0b-1c2d3e4f5a6b'
const FIVE_MIN = 5 * 60_000

describe('cuándo reabrir los agotados', () => {
  const base = { pending: 2, due: 0, online: true, lastReopenAt: 0 }

  it('con agotados y señal, cada 5 minutos', () => {
    expect(CHECKIN_SYNC.exhaustedReopenMs).toBe(FIVE_MIN)
    expect(shouldReopenExhausted({ ...base, now: FIVE_MIN - 1 })).toBe(false)
    expect(shouldReopenExhausted({ ...base, now: FIVE_MIN })).toBe(true)
  })

  it('sin agotados, sin señal o recién reabiertos, no', () => {
    expect(shouldReopenExhausted({ ...base, due: 2, now: FIVE_MIN })).toBe(false)
    expect(shouldReopenExhausted({ ...base, online: false, now: FIVE_MIN })).toBe(false)
    expect(shouldReopenExhausted({ ...base, lastReopenAt: FIVE_MIN, now: FIVE_MIN + 1000 })).toBe(
      false,
    )
  })
})

describe('un agotado con el servidor sano y sin evento "online"', () => {
  const api = { ticket: vi.fn(async () => ({ checkIn: { id: 'ci-1' } })), registration: vi.fn() }

  beforeEach(async () => {
    memory.clear()
    api.ticket.mockClear()
    await db.enqueueCheckin({ eventSlug: EVENT, kind: 'ticket', qrToken: TOKEN, gate: 'Puerta 1' })
    const [entry] = await db.listPending(EVENT)
    await db.updatePending(entry.localId, {
      status: 'exhausted',
      attemptCount: CHECKIN_SYNC.maxAttempts,
    })
  })

  it('el latido solo no lo manda nunca (el problema)', async () => {
    await syncPendingCheckins({ eventSlug: EVENT, api })
    await syncPendingCheckins({ eventSlug: EVENT, api })
    expect(api.ticket).not.toHaveBeenCalled()
    expect((await db.listPending(EVENT))[0].status).toBe('exhausted')
  })

  it('con el latido que reabre cada 5 min, sale y la cola queda vacía', async () => {
    const queue = await db.listPending(EVENT)
    const due = queue.filter((entry) => entry.status !== 'exhausted').length
    const reopen = shouldReopenExhausted({
      pending: queue.length,
      due,
      online: true,
      lastReopenAt: 0,
      now: FIVE_MIN,
    })
    expect(reopen).toBe(true)
    await db.reopenExhaustedCheckins(EVENT)
    await syncPendingCheckins({ eventSlug: EVENT, api })
    expect(api.ticket).toHaveBeenCalledTimes(1)
    expect(await db.listPending(EVENT)).toEqual([])
  })
})
