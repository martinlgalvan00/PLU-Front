import { beforeEach, describe, expect, it, vi } from 'vitest'

// Escaneo sin señal del puesto de Seguridad (modo C): veredicto contra la
// lista descargada, cola persistente antes de "pasa" y transporte propio.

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
}))

const apiRequest = vi.hoisted(() => vi.fn())
vi.mock('../src/lib/api.js', () => ({
  apiRequest: (...args) => apiRequest(...args),
  apiGetMeta: vi.fn(),
}))

const { STATION_SYNC_API, scanStationOffline } = await import('../src/services/securityStation.js')

const QR = 'b2222222-2222-4222-8222-222222222222'
const LIST_AT = '2026-12-12T13:05:00.000Z'

// Lista v2: la fila trae la huella del QR y el id, nunca el token ni el
// código dictado. findInAllowlist le suma el token de lo que se escaneó.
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
  credentialScopes: [],
  ...extra,
})

beforeEach(() => {
  db.allowlist = { downloadedAt: LIST_AT, tickets: [], registrations: [] }
  db.found = null
  db.enqueue.mockReset()
  apiRequest.mockReset()
})

describe('scanStationOffline', () => {
  it('sin lista guardada no deja pasar ni lo llama fraude', async () => {
    db.allowlist = null
    const result = await scanStationOffline({ eventSlug: 'torneo-a', code: QR })
    expect(result.outcome).toBe('offline_no_list')
    expect(db.enqueue).not.toHaveBeenCalled()
  })

  it('un código que no está en la lista deriva a la mesa', async () => {
    const result = await scanStationOffline({ eventSlug: 'torneo-a', code: QR })
    expect(result).toMatchObject({ outcome: 'offline_not_found', listAt: LIST_AT })
    expect(db.enqueue).not.toHaveBeenCalled()
  })

  it('un código dictado sin señal pide el QR en vez de "no está en la lista"', async () => {
    const result = await scanStationOffline({ eventSlug: 'torneo-a', code: 'K4M-7QP' })
    expect(result).toMatchObject({ outcome: 'offline_door_code', person: null, listAt: LIST_AT })
    expect(db.enqueue).not.toHaveBeenCalled()
  })

  it('un número de socio no se busca en la lista: el puesto no identifica por socio', async () => {
    const { findInAllowlist } = await import('../src/lib/offlineCheckinDb.js')
    findInAllowlist.mockClear()
    db.found = { kind: 'registration', entry: { memberCode: '26865', athleteName: 'Persona Ficticia' } }
    const result = await scanStationOffline({ eventSlug: 'torneo-a', code: '26 865' })
    expect(result).toMatchObject({ outcome: 'member_code', person: null, listAt: LIST_AT })
    expect(findInAllowlist).not.toHaveBeenCalled()
    expect(db.enqueue).not.toHaveBeenCalled()
  })

  it('el número impreso encuentra la fila pero sin QR no se encola', async () => {
    db.found = { kind: 'ticket', entry: ticketEntry({ qrToken: undefined }) }
    const result = await scanStationOffline({
      eventSlug: 'torneo-a',
      code: 'TCK-00012',
      zoneScope: 'gate_tickets',
    })
    expect(result).toMatchObject({ outcome: 'offline_door_code', person: null })
    expect(db.enqueue).not.toHaveBeenCalled()
  })

  it('una entrada vigente se guarda en la cola antes de decir "pasa"', async () => {
    db.found = { kind: 'ticket', entry: ticketEntry() }
    db.enqueue.mockResolvedValue({ localId: 'l-1' })
    const result = await scanStationOffline({
      eventSlug: 'torneo-a',
      code: QR,
      zoneScope: 'gate_tickets',
      gate: 'Puerta Norte',
    })
    expect(result).toMatchObject({
      outcome: 'queued_offline',
      listAt: LIST_AT,
      person: { kind: 'ticket', name: 'Persona Ficticia', credential: 'GENERAL' },
    })
    expect(db.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        eventSlug: 'torneo-a',
        kind: 'ticket',
        qrToken: QR,
        registrationId: null,
        gate: 'Puerta Norte',
        label: 'TCK-00012',
      }),
    )
  })

  it('sin señal el competidor sale con el día que compite (la lista sólo sabe la fecha)', async () => {
    db.found = {
      kind: 'registration',
      entry: {
        credentialToken: QR,
        registrationId: 'd4444444-4444-4444-8444-444444444444',
        athleteName: 'Atleta Ficticia',
        category: 'Raw',
        division: 'Open',
        status: 'confirmada',
        warmup: { competesDay: '2026-12-12', coachingDays: [], checkedInAt: null },
      },
    }
    const result = await scanStationOffline({
      eventSlug: 'torneo-a',
      code: QR,
      zoneScope: 'gate_tickets',
      gate: 'Puerta Norte',
      preview: true,
    })
    expect(result.person).toMatchObject({
      kind: 'athlete',
      name: 'Atleta Ficticia',
      schedule: { date: '2026-12-12', day: null, session: null },
    })
  })

  it('lo que ya pasó por este teléfono sale "ya ingresó", no un ingreso nuevo', async () => {
    db.found = { kind: 'ticket', entry: ticketEntry() }
    db.enqueue.mockResolvedValue({ localId: 'l-1', duplicate: true })
    const result = await scanStationOffline({ eventSlug: 'torneo-a', code: QR, zoneScope: 'gate_tickets' })
    expect(result).toMatchObject({ outcome: 'already_used', local: true })
  })

  it('una entrada que la lista ya tenía usada no se encola', async () => {
    db.found = { kind: 'ticket', entry: ticketEntry({ checkedInAt: '2026-12-12T12:40:00.000Z' }) }
    const result = await scanStationOffline({ eventSlug: 'torneo-a', code: QR, zoneScope: 'gate_tickets' })
    expect(result).toMatchObject({
      outcome: 'already_used',
      local: true,
      previous: { at: '2026-12-12T12:40:00.000Z' },
    })
    expect(db.enqueue).not.toHaveBeenCalled()
  })

  it('una entrada cancelada según la lista no pasa', async () => {
    db.found = { kind: 'ticket', entry: ticketEntry({ status: 'cancelada' }) }
    const result = await scanStationOffline({ eventSlug: 'torneo-a', code: QR, zoneScope: 'gate_tickets' })
    expect(result.outcome).toBe('not_ready')
    expect(db.enqueue).not.toHaveBeenCalled()
  })

  it('si el teléfono no puede guardar el ingreso, no pasa', async () => {
    db.found = { kind: 'ticket', entry: ticketEntry() }
    db.enqueue.mockRejectedValue(new Error('QuotaExceededError'))
    const result = await scanStationOffline({ eventSlug: 'torneo-a', code: QR, zoneScope: 'gate_tickets' })
    expect(result.outcome).toBe('storage_failed')
  })
})

describe('STATION_SYNC_API', () => {
  it('manda el ingreso encolado a la ruta del puesto con el id local y sin excepciones', async () => {
    apiRequest.mockResolvedValue({ ok: true })
    await STATION_SYNC_API.ticket(
      {
        localId: 'f6666666-6666-4666-8666-666666666666',
        deviceId: 'e5555555-5555-4555-8555-555555555555',
        kind: 'ticket',
        qrToken: QR,
        registrationId: null,
        force: 'validity',
        reason: 'no debería viajar',
      },
      { eventSlug: 'torneo-a', offlineScannedAt: LIST_AT, timeoutMs: 8000 },
    )
    const [path, options] = apiRequest.mock.calls[0]
    expect(path).toBe('/api/tickets/checkin/station/sync')
    expect(options).toMatchObject({ method: 'POST', timeoutMs: 8000 })
    expect(JSON.parse(options.body)).toEqual({
      eventSlug: 'torneo-a',
      kind: 'ticket',
      qrToken: QR,
      registrationId: null,
      offlineScannedAt: LIST_AT,
      deviceId: 'e5555555-5555-4555-8555-555555555555',
      clientId: 'f6666666-6666-4666-8666-666666666666',
    })
  })
})
