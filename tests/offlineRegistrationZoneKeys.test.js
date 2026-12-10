import { beforeEach, describe, expect, it, vi } from 'vitest'

// Las marcas locales de un competidor llevan la zona, como las claves del
// servidor: la puerta general es un ingreso por día y la entrada en calor otro
// aparte. Sin la zona, el ingreso a la puerta general dejaba al atleta "ya
// ingresó" en la entrada en calor del mismo teléfono (y al revés).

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
vi.mock('../src/lib/api.js', () => ({ apiRequest: vi.fn(), apiGetMeta: vi.fn() }))

const { competitorAccessWindowKey } = await import('../src/lib/ticketValidityPolicy.js')
const db = await import('../src/lib/offlineCheckinDb.js')
const { scanStationOffline } = await import('../src/services/securityStation.js')

const EVENT = 'pitbull'
const WARMUP = 'athletes_coaches'
const TOKEN = '7b2e9d3f-8c4e-4f6a-9b1c-2d3e4f5a6b7c'
const today = () => competitorAccessWindowKey(new Date()).slice('event_day:'.length)

beforeEach(async () => {
  memory.clear()
  await db.purgeDoorAllowlists()
  await db.downloadAllowlist(EVENT, {
    tickets: [],
    registrations: [
      {
        registrationId: 'r1',
        credentialToken: TOKEN,
        athleteName: 'Bruno Díaz',
        status: 'confirmada',
        warmup: { competesDay: today(), coachingDays: [] },
      },
    ],
  })
})

const scan = (zoneScope, preview = false) =>
  scanStationOffline({ eventSlug: EVENT, code: TOKEN, zoneScope, preview })

describe('ingresos de un competidor sin señal, por zona', () => {
  it('pasar la puerta general no lo bloquea en la entrada en calor', async () => {
    expect((await scan(null)).outcome).toBe('queued_offline')
    expect((await scan(WARMUP, true)).outcome).toBe('identified')
    expect((await scan(WARMUP)).outcome).toBe('queued_offline')
    expect((await db.listPending(EVENT)).map((entry) => entry.windowKey).sort()).toEqual([
      `event_day:${today()}`,
      `warmup:event_day:${today()}`,
    ])
  })

  it('pasar la entrada en calor no lo bloquea en la puerta general', async () => {
    expect((await scan(WARMUP)).outcome).toBe('queued_offline')
    expect((await scan(null, true)).outcome).toBe('identified')
  })

  it('en la misma zona, el segundo ingreso del día sale "ya ingresó"', async () => {
    expect((await scan(WARMUP)).outcome).toBe('queued_offline')
    expect((await scan(WARMUP, true)).outcome).toBe('already_used')
    expect((await scan(null)).outcome).toBe('queued_offline')
    expect((await scan(null, true)).outcome).toBe('already_used')
  })

  it('la cola reconoce su propio ingreso por zona', async () => {
    await scan(WARMUP)
    const asked = (zoneScope) =>
      db.findLocalAdmission(EVENT, { kind: 'registration', registrationId: 'r1', zoneScope })
    expect(await asked(WARMUP)).toBe(true)
    expect(await asked(null)).toBe(false)
  })
})
