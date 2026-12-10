import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DOOR_TRAPS } from '../scripts/door-traps.mjs'

// Las mismas trampas de scripts/door-traps.mjs, ahora SIN señal: el puesto
// decide contra la lista del teléfono. Ninguna se encola (no queda un
// ingreso pendiente que el servidor confirme después) ni muestra a nadie.

const db = vi.hoisted(() => ({ enqueue: vi.fn() }))

vi.mock('../src/lib/offlineCheckinDb.js', () => ({
  getAllowlist: vi.fn(async () => ({
    downloadedAt: '2026-12-12T13:05:00.000Z',
    tickets: [],
    registrations: [],
  })),
  findInAllowlist: vi.fn(async () => null),
  enqueueCheckin: (...args) => db.enqueue(...args),
}))

// Sin lista firmada guardada (idb vacío): el PT1 falso se deriva.
vi.mock('idb-keyval', () => ({
  createStore: () => ({}),
  get: vi.fn(async () => undefined),
  set: vi.fn(async () => undefined),
  del: vi.fn(async () => undefined),
}))

vi.mock('../src/lib/api.js', () => ({ apiRequest: vi.fn(), apiGetMeta: vi.fn() }))

const { scanStationOffline } = await import('../src/services/securityStation.js')
const { parsePracticeScan } = await import('../src/lib/practiceQr.js')

beforeEach(() => db.enqueue.mockReset())

describe('puesto sin señal: QR y códigos trampa', () => {
  for (const trap of DOOR_TRAPS) {
    it(`${trap.title}: no pasa y no se encola`, async () => {
      // Ninguna trampa se confunde con un QR de práctica.
      expect(parsePracticeScan(trap.text)).toBeNull()
      for (const preview of [true, false]) {
        const result = await scanStationOffline({ eventSlug: 'pitbull-classic-2026', code: trap.text, preview })
        const allowed = [trap.offline].flat()
        expect(allowed, `${trap.id}: ${result.outcome}`).toContain(result.outcome)
        expect(result.person ?? null).toBeNull()
      }
      expect(db.enqueue).not.toHaveBeenCalled()
    })
  }
})

describe('puesto: qué se rechaza sin preguntar, según el origen', () => {
  it('lo que leyó la cámara nunca sale como código XXX-XXX mal tipeado', async () => {
    const { stationTypedRejection } = await import('../src/lib/doorSpokenCode.js')
    for (const trap of DOOR_TRAPS.filter((item) => !item.typed)) {
      expect(stationTypedRejection(trap.text, 'camera'), trap.id).toBeNull()
    }
  })

  it('tipeado: socio y código ilegible se explican; un código bien formado sigue', async () => {
    const { stationTypedRejection } = await import('../src/lib/doorSpokenCode.js')
    expect(stationTypedRejection('2345678', 'manual')).toBe('member_code')
    expect(stationTypedRejection('2345678', 'camera')).toBe('member_code')
    expect(stationTypedRejection('AB0-K1M', 'manual')).toBe('door_malformed')
    expect(stationTypedRejection('WIFI:T:WPA;S:x;P:y;;', 'manual')).toBe('door_malformed')
    expect(stationTypedRejection('Q7W-3ZX', 'manual')).toBeNull()
    expect(stationTypedRejection('Q7W-3ZX', 'camera')).toBeNull()
  })
})
