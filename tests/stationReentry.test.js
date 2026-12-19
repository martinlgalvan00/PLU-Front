import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Reingreso del día en el puesto (20280201100000): la regla del cliente, con y
// sin señal, y lo que viaja a la cola y al sincronizar.

const db = vi.hoisted(() => ({
  allowlist: null,
  found: null,
  enqueue: vi.fn(),
}))

vi.mock('../src/lib/offlineCheckinDb.js', () => ({
  getAllowlist: vi.fn(async () => db.allowlist),
  findInAllowlist: vi.fn(async () => db.found),
  withBundleGateSibling: (_allowlist, found) => found,
  enqueueCheckin: (...args) => db.enqueue(...args),
  getDeviceId: () => 'device-1',
}))

const apiRequest = vi.hoisted(() => vi.fn())
vi.mock('../src/lib/api.js', () => ({
  apiRequest: (...args) => apiRequest(...args),
  apiGetMeta: vi.fn(),
}))

const { STATION_SYNC_API, normalizeStationScan, scanSecurityStation, scanStationOffline, stationReentryVerdict } =
  await import('../src/services/securityStation.js')

const QR = 'b2222222-2222-4222-8222-222222222222'
const NOW = '2026-12-13T15:00:00.000Z' // 12:00 en la sede
const EARLIER_TODAY = '2026-12-13T13:10:00.000Z'
const YESTERDAY = '2026-12-12T13:10:00.000Z'

const ticketEntry = (extra = {}) => ({
  qrToken: QR,
  qrHash: 'a'.repeat(64),
  ticketId: 'c3333333-3333-4333-8333-333333333333',
  ticketCode: 'TCK-00012',
  attendeeName: 'Persona Ficticia',
  credentialLabel: 'GENERAL',
  ticketTypeName: 'Entrada general',
  status: 'pagada',
  validFrom: '2020-01-01T03:00:00Z',
  validUntil: '2099-01-01T03:00:00Z',
  credentialScopes: ['gate_tickets'],
  ...extra,
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  db.allowlist = { downloadedAt: NOW, tickets: [], registrations: [] }
  db.found = null
  db.enqueue.mockReset()
  db.enqueue.mockImplementation(async (entry) => ({ ...entry, localId: 'local-1' }))
  apiRequest.mockReset()
})
afterEach(() => vi.useRealTimers())

describe('stationReentryVerdict', () => {
  it('con señal decide el servidor: «ya ingresó» con reentry pasa a «reingreso»', () => {
    const offered = normalizeStationScan({ outcome: 'already_used', reentry: true, previous: { at: EARLIER_TODAY } })
    expect(stationReentryVerdict(offered, { zoneScope: 'gate_tickets' }).outcome).toBe('reentry')
    const plain = normalizeStationScan({ outcome: 'already_used', previous: { at: EARLIER_TODAY } })
    expect(stationReentryVerdict(plain, { zoneScope: 'gate_tickets' }).outcome).toBe('already_used')
  })

  it('sin señal: sólo si entró hoy y en la puerta', () => {
    const today = { outcome: 'already_used', local: true, previous: { at: EARLIER_TODAY } }
    expect(stationReentryVerdict(today, { zoneScope: null }).outcome).toBe('reentry')
    expect(stationReentryVerdict(today, { zoneScope: 'gate_tickets' }).outcome).toBe('reentry')
    expect(stationReentryVerdict(today, { zoneScope: 'athletes_coaches' }).outcome).toBe('already_used')
    const otherDay = { ...today, previous: { at: YESTERDAY } }
    expect(stationReentryVerdict(otherDay, { zoneScope: 'gate_tickets' }).outcome).toBe('already_used')
    const thisPhone = { outcome: 'already_used', local: true, previous: null, byThisPhone: true }
    expect(stationReentryVerdict(thisPhone, { zoneScope: 'gate_tickets' }).outcome).toBe('reentry')
  })

  it('entró con otra credencial de su juego: no es un reingreso de ésta', () => {
    const sibling = {
      outcome: 'already_used',
      local: true,
      usedBy: 'bundle_sibling',
      siblingCredentialLabel: 'ENTRENADOR',
      previous: { at: EARLIER_TODAY },
    }
    expect(stationReentryVerdict(sibling, { zoneScope: 'gate_tickets' }).outcome).toBe('already_used')
  })

  it('el control de ingreso y el pesaje no cambian', () => {
    const offered = { outcome: 'already_used', reentryOffered: true }
    expect(stationReentryVerdict(offered, { zoneScope: 'gate_tickets', verifiesEntry: true }).outcome).toBe(
      'already_used',
    )
  })
})

describe('reingreso con señal', () => {
  it('manda el modo reenter, nunca un ingreso', async () => {
    apiRequest.mockResolvedValue({ outcome: 'reentered' })
    await scanSecurityStation('torneo-a', QR, { reenter: true, preview: true })
    const body = JSON.parse(apiRequest.mock.calls[0][1].body)
    expect(body.mode).toBe('reenter')
  })
})

describe('reingreso sin señal', () => {
  it('entró hoy según la lista: va a la cola marcado como reingreso', async () => {
    db.found = { kind: 'ticket', entry: ticketEntry({ checkedInAt: EARLIER_TODAY }) }
    const result = await scanStationOffline({ eventSlug: 'torneo-a', code: QR, zoneScope: 'gate_tickets', reentry: true })
    expect(result).toMatchObject({ outcome: 'reentered', local: true, queued: true })
    expect(db.enqueue).toHaveBeenCalledTimes(1)
    expect(db.enqueue.mock.calls[0][0]).toMatchObject({ kind: 'ticket', qrToken: QR, reentry: true })
  })

  it('un ingreso de otro día no se encola: sigue «ya ingresó»', async () => {
    db.found = {
      kind: 'ticket',
      entry: ticketEntry({ checkedInAt: YESTERDAY, accessUsageMode: 'once_total' }),
    }
    const result = await scanStationOffline({ eventSlug: 'torneo-a', code: QR, zoneScope: 'gate_tickets', reentry: true })
    expect(result.outcome).not.toBe('reentered')
    expect(db.enqueue).not.toHaveBeenCalled()
  })

  it('alguien que todavía no entró no reingresa: pide señal, no lo encola', async () => {
    db.found = { kind: 'ticket', entry: ticketEntry() }
    const result = await scanStationOffline({ eventSlug: 'torneo-a', code: QR, zoneScope: 'gate_tickets', reentry: true })
    expect(result.outcome).toBe('needs_online')
    expect(db.enqueue).not.toHaveBeenCalled()
  })

  it('en la entrada en calor no hay reingreso', async () => {
    db.found = {
      kind: 'ticket',
      entry: ticketEntry({ checkedInAt: EARLIER_TODAY, credentialScopes: ['athletes_coaches'] }),
    }
    const result = await scanStationOffline({
      eventSlug: 'torneo-a',
      code: QR,
      zoneScope: 'athletes_coaches',
      reentry: true,
    })
    expect(result.outcome).not.toBe('reentered')
    expect(db.enqueue).not.toHaveBeenCalled()
  })

  it('al sincronizar viaja marcado como reingreso', async () => {
    apiRequest.mockResolvedValue({ checkIn: { id: 'in-1' } })
    await STATION_SYNC_API.ticket(
      { kind: 'ticket', qrToken: QR, localId: 'f6666666-6666-4666-8666-666666666666', reentry: true },
      { eventSlug: 'torneo-a', offlineScannedAt: NOW },
    )
    const body = JSON.parse(apiRequest.mock.calls[0][1].body)
    expect(body).toMatchObject({ kind: 'ticket', qrToken: QR, reentry: true })
  })
})
