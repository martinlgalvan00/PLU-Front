import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Reingreso sin señal en la cola del teléfono (20280201100000): no es el
 * ingreso. Tiene su propia llave (no choca con el ingreso que ya está en la
 * cola) y hay uno pendiente por credencial y día: el doble toque no se duplica.
 * IndexedDB se reemplaza por un Map: lo que se prueba es la lógica del módulo.
 */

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

const db = await import('../src/lib/offlineCheckinDb.js')

const SLUG = 'pitbull'
const QR = 'b2222222-2222-4222-8222-222222222222'

beforeEach(() => {
  memory.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-13T15:00:00.000Z'))
})
afterEach(() => vi.useRealTimers())

const ticket = (extra = {}) => ({
  eventSlug: SLUG,
  kind: 'ticket',
  qrToken: QR,
  gate: 'Puerta principal',
  label: 'TCK-1',
  accessUsageMode: 'once_per_event_day',
  credentialScopes: ['gate_tickets'],
  zoneScope: 'gate_tickets',
  ...extra,
})

describe('cola sin señal: reingreso', () => {
  it('el reingreso no choca con el ingreso del día en la cola y el doble toque no se duplica', async () => {
    const entry = await db.enqueueCheckin(ticket())
    expect(entry.duplicate).toBeUndefined()

    const reentry = await db.enqueueCheckin(ticket({ reentry: true }))
    expect(reentry).toMatchObject({ reentry: true })
    expect(reentry.duplicate).toBeUndefined()

    const again = await db.enqueueCheckin(ticket({ reentry: true }))
    expect(again.duplicate).toBe(true)

    const pending = await db.listPending(SLUG)
    expect(pending).toHaveLength(2)
    expect(pending.filter((item) => item.reentry)).toHaveLength(1)
  })

  it('un segundo ingreso (no reingreso) del mismo QR sigue siendo duplicado', async () => {
    await db.enqueueCheckin(ticket())
    const second = await db.enqueueCheckin(ticket())
    expect(second.duplicate).toBe(true)
  })

  it('el competidor también: un reingreso pendiente por día', async () => {
    const athlete = { eventSlug: SLUG, kind: 'registration', registrationId: 'r1', gate: 'Puerta principal' }
    await db.enqueueCheckin(athlete)
    const reentry = await db.enqueueCheckin({ ...athlete, reentry: true })
    expect(reentry.duplicate).toBeUndefined()
    expect((await db.enqueueCheckin({ ...athlete, reentry: true })).duplicate).toBe(true)
  })
})
