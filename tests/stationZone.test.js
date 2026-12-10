import { beforeEach, describe, expect, it, vi } from 'vitest'

// B1: la zona del puesto sin señal. Antes salía de sessionStorage por evento:
// en una pestaña nueva con el servidor caído quedaba en null (puerta general)
// y la entrada en calor dejaba pasar a un espectador; otra cuenta en el mismo
// teléfono heredaba la zona de la anterior.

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

const {
  STATION_ZONE_UNKNOWN,
  initialStationZone,
  readStationZone,
  rememberStationZone,
  sessionStationZone,
} = await import('../src/lib/stationZone.js')
const db = await import('../src/lib/offlineCheckinDb.js')
const { scanStationOffline } = await import('../src/services/securityStation.js')

const WARMUP = 'athletes_coaches'
const EVENT = 'pitbull'
const SPECTATOR = '6a1f8c2e-7b3d-4e5f-9a0b-1c2d3e4f5a6b'

function memoryStorage() {
  const data = new Map()
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  }
}

describe('zona según la sesión', () => {
  it('con zona asignada devuelve su alcance', () => {
    expect(
      sessionStationZone({ securityZoneId: 'z1', securityZone: { id: 'z1', scope: WARMUP } }),
    ).toBe(WARMUP)
  })

  it('sin zona asignada es puerta general (null)', () => {
    expect(sessionStationZone({ securityZoneId: null, securityZone: null })).toBeNull()
  })

  it('con id de zona pero sin el detalle no se sabe: no asume puerta general', () => {
    expect(sessionStationZone({ securityZoneId: 'z1', securityZone: null })).toBe(
      STATION_ZONE_UNKNOWN,
    )
    expect(sessionStationZone({ id: 'u1' })).toBe(STATION_ZONE_UNKNOWN)
    expect(sessionStationZone(null)).toBe(STATION_ZONE_UNKNOWN)
  })
})

describe('zona con la que arranca el puesto', () => {
  it('pestaña nueva sin nada guardado: toma la zona de la sesión', () => {
    const storage = memoryStorage()
    expect(
      initialStationZone({ eventSlug: EVENT, accountId: 'u1', sessionZone: WARMUP, storage }),
    ).toBe(WARMUP)
  })

  it('la sesión manda sobre una zona vieja guardada', () => {
    const storage = memoryStorage()
    rememberStationZone(EVENT, 'u1', 'gate_tickets', storage)
    expect(
      initialStationZone({ eventSlug: EVENT, accountId: 'u1', sessionZone: WARMUP, storage }),
    ).toBe(WARMUP)
  })

  it('otra cuenta en el mismo teléfono no hereda la zona', () => {
    const storage = memoryStorage()
    rememberStationZone(EVENT, 'guardia-general', null, storage)
    expect(readStationZone(EVENT, 'guardia-general', storage)).toBeNull()
    expect(readStationZone(EVENT, 'guardia-calor', storage)).toBe(STATION_ZONE_UNKNOWN)
    expect(
      initialStationZone({
        eventSlug: EVENT,
        accountId: 'guardia-calor',
        sessionZone: STATION_ZONE_UNKNOWN,
        storage,
      }),
    ).toBe(STATION_ZONE_UNKNOWN)
  })

  it('sin zona en la sesión usa lo que guardó esta cuenta, y "sin zona" se recuerda como tal', () => {
    const storage = memoryStorage()
    rememberStationZone(EVENT, 'u1', WARMUP, storage)
    expect(
      initialStationZone({
        eventSlug: EVENT,
        accountId: 'u1',
        sessionZone: STATION_ZONE_UNKNOWN,
        storage,
      }),
    ).toBe(WARMUP)
    rememberStationZone(EVENT, 'u2', null, storage)
    expect(
      initialStationZone({
        eventSlug: EVENT,
        accountId: 'u2',
        sessionZone: STATION_ZONE_UNKNOWN,
        storage,
      }),
    ).toBeNull()
    // "No sé" nunca pisa una zona conocida.
    rememberStationZone(EVENT, 'u1', STATION_ZONE_UNKNOWN, storage)
    expect(readStationZone(EVENT, 'u1', storage)).toBe(WARMUP)
  })
})

describe('sin señal con la zona desconocida', () => {
  beforeEach(async () => {
    memory.clear()
    await db.purgeDoorAllowlists()
    await db.downloadAllowlist(EVENT, {
      tickets: [
        {
          ticketId: 't1',
          qrToken: SPECTATOR,
          ticketCode: 'TCK-AAA111',
          attendeeName: 'Ana Pérez',
          status: 'pagada',
          validFrom: '2020-01-01T03:00:00Z',
          validUntil: '2099-01-01T03:00:00Z',
          credentialScopes: [],
        },
      ],
      registrations: [],
    })
  })

  it('no aprueba a nadie: pide señal en vez de dejar pasar', async () => {
    const preview = await scanStationOffline({
      eventSlug: EVENT,
      code: SPECTATOR,
      zoneScope: STATION_ZONE_UNKNOWN,
      preview: true,
    })
    expect(preview.outcome).toBe('needs_online')
    const commit = await scanStationOffline({
      eventSlug: EVENT,
      code: SPECTATOR,
      zoneScope: STATION_ZONE_UNKNOWN,
    })
    expect(commit.outcome).toBe('needs_online')
    expect(await db.listPending(EVENT)).toEqual([])
  })

  it('con la zona sabida decide como siempre: la entrada en calor frena al espectador, la general lo deja pasar', async () => {
    const warmup = await scanStationOffline({
      eventSlug: EVENT,
      code: SPECTATOR,
      zoneScope: WARMUP,
      preview: true,
    })
    expect(warmup.outcome).toBe('wrong_zone')
    const general = await scanStationOffline({
      eventSlug: EVENT,
      code: SPECTATOR,
      zoneScope: null,
      preview: true,
    })
    expect(general.outcome).toBe('identified')
  })

  it('los rechazos que no dependen de la zona se siguen viendo', async () => {
    await scanStationOffline({ eventSlug: EVENT, code: SPECTATOR, zoneScope: null })
    const again = await scanStationOffline({
      eventSlug: EVENT,
      code: SPECTATOR,
      zoneScope: STATION_ZONE_UNKNOWN,
      preview: true,
    })
    expect(again.outcome).toBe('already_used')
  })
})
