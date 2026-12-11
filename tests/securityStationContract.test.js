import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Lo que el puesto de Seguridad le pide al servidor y cómo lee lo que vuelve,
 * en las partes que no tenían prueba propia: la carga del puesto, el "No
 * pasa", la clasificación de fallas de acceso (cierre del evento o sesión
 * vencida), la ficha de un entrenador y un QR firmado que no se puede juzgar
 * sin señal.
 */

const apiRequest = vi.hoisted(() => vi.fn())
vi.mock('../src/lib/api.js', () => ({
  apiRequest: (...args) => apiRequest(...args),
  apiGetMeta: vi.fn(),
}))

const signed = vi.hoisted(() => ({ judge: vi.fn() }))
vi.mock('../src/services/stationSignedOffline.js', () => ({
  acceptStationManifest: vi.fn(),
  judgeSignedTicketOffline: (...args) => signed.judge(...args),
}))

const db = vi.hoisted(() => ({ allowlist: null, find: vi.fn(), enqueue: vi.fn() }))
vi.mock('../src/lib/offlineCheckinDb.js', () => ({
  getAllowlist: vi.fn(async () => {
    if (db.allowlist instanceof Error) throw db.allowlist
    return db.allowlist
  }),
  findInAllowlist: (...args) => db.find(...args),
  enqueueCheckin: (...args) => db.enqueue(...args),
  markCheckedInLocally: vi.fn(),
  ticketLocalWindowKey: vi.fn(() => null),
}))

const { CHECKIN_SYNC } = await import('../src/lib/checkinSyncConfig.js')
const {
  denySecurityStation,
  loadSecurityStation,
  normalizeStationScan,
  scanStationOffline,
  securityStationAccessError,
  stationFailureIsOutage,
} = await import('../src/services/securityStation.js')

beforeEach(() => {
  apiRequest.mockReset().mockResolvedValue({})
  signed.judge.mockReset()
  db.allowlist = { downloadedAt: '2026-12-12T13:00:00.000Z', tickets: [], registrations: [] }
  db.find.mockReset().mockResolvedValue(null)
  db.enqueue.mockReset()
})

describe('pedidos del puesto', () => {
  it('carga el puesto del evento con el slug escapado y un tope que aguanta una red lenta', async () => {
    await loadSecurityStation('pitbull classic/2026')
    expect(apiRequest).toHaveBeenCalledWith('/api/tickets/checkin/station/pitbull%20classic%2F2026', {
      timeoutMs: CHECKIN_SYNC.stationLoadTimeoutMs,
    })
    // Con 4 s, una red de 4–5 s dejaba el puesto recién abierto sin cargar nunca.
    expect(CHECKIN_SYNC.stationLoadTimeoutMs).toBeGreaterThanOrEqual(10_000)
    // Los pedidos de cada escaneo siguen con el tope corto: la fila no espera.
    expect(CHECKIN_SYNC.doorRequestTimeoutMs).toBe(4_000)
  })

  it('"No pasa" manda el código en modo deny, sin clave de reintento', async () => {
    await denySecurityStation('pitbull', 'QR-1')
    const [url, options] = apiRequest.mock.calls[0]
    expect(url).toBe('/api/tickets/checkin/station')
    expect(options.method).toBe('POST')
    expect(JSON.parse(options.body)).toEqual({ eventSlug: 'pitbull', code: 'QR-1', mode: 'deny' })
    expect(options.headers?.['Idempotency-Key']).toBeUndefined()
  })
})

describe('securityStationAccessError', () => {
  it('evento cerrado o borrado: el puesto se cierra, no pide volver a entrar', () => {
    expect(securityStationAccessError({ status: 403, body: { code: 'security_event_closed' } })).toBe('closed')
    expect(securityStationAccessError({ status: 404, body: { code: 'security_event_missing' } })).toBe('closed')
  })

  it('401/403 sin código de cierre: la sesión venció', () => {
    expect(securityStationAccessError({ status: 401 })).toBe('session_expired')
    expect(securityStationAccessError({ status: 403, body: { code: 'forbidden' } })).toBe('session_expired')
  })

  it('caídas, límites y errores de red no son un problema de acceso', () => {
    for (const error of [{ status: 503 }, { status: 429 }, { status: 0 }, new Error('red'), null, undefined]) {
      expect(securityStationAccessError(error)).toBeNull()
    }
  })

  it('una credencial firmada que el servidor no puede verificar no deja el puesto "sin servidor"', () => {
    expect(stationFailureIsOutage({ status: 503, body: { code: 'TICKET_CREDENTIAL_UNAVAILABLE' } })).toBe(false)
    expect(stationFailureIsOutage({ status: 503 })).toBe(true)
  })
})

describe('normalizeStationScan: ficha de un entrenador', () => {
  it('muestra sólo a quienes tienen nombre, con su día, y descarta horarios inventados', () => {
    const { person } = normalizeStationScan({
      outcome: 'identified',
      person: {
        kind: 'ticket',
        name: '  Coach Ficticio ',
        warmup: { allowed: true, reason: 'coach' },
        coaching: [
          { name: 'Atleta Uno', today: true, schedule: { date: '2026-12-12', day: 'Sábado', session: 'Tanda 3' } },
          { name: '   ', today: true },
          { name: 'Atleta Dos', today: 'sí', schedule: { date: '12/12' } },
          null,
        ],
        coachingMore: 2,
      },
    })
    expect(person.name).toBe('Coach Ficticio')
    expect(person.warmup).toEqual({ allowed: true, reason: 'coach' })
    expect(person.coaching).toEqual([
      {
        name: 'Atleta Uno',
        today: true,
        schedule: { day: 'Sábado', date: '2026-12-12', session: 'Tanda 3', platform: null, startsAt: null, weighInAt: null },
      },
      { name: 'Atleta Dos', today: false, schedule: null },
    ])
    expect(person.coachingMore).toBe(2)
  })

  it('un servidor viejo o un motivo desconocido no rompe la ficha', () => {
    const { person } = normalizeStationScan({
      outcome: 'checked_in',
      person: { name: 'Ana', warmup: { allowed: true, reason: 'otro' }, coaching: 'x', coachingMore: -3 },
    })
    expect(person).toMatchObject({ kind: 'ticket', warmup: null, coaching: [], coachingMore: 0 })
    expect(normalizeStationScan({ outcome: 'not_found' })).toEqual({ outcome: 'not_found', person: null, previous: null })
  })
})

describe('scanStationOffline: lo que no se puede juzgar sin señal', () => {
  const PT1 = `PT1:${'A'.repeat(80)}`

  it('si la lista no se puede leer del teléfono, es "sin lista", no "no está"', async () => {
    db.allowlist = new Error('IndexedDB bloqueado')
    const result = await scanStationOffline({ eventSlug: 'pitbull', code: 'b2222222-2222-4222-8222-222222222222' })
    expect(result.outcome).toBe('offline_no_list')
    expect(db.enqueue).not.toHaveBeenCalled()
  })

  it('un QR firmado que falla al verificarse no pasa ni se encola', async () => {
    signed.judge.mockRejectedValue(new Error('WebCrypto sin Ed25519'))
    const result = await scanStationOffline({ eventSlug: 'pitbull', code: PT1 })
    expect(result).toMatchObject({ outcome: 'offline_not_found', person: null, listAt: '2026-12-12T13:00:00.000Z' })
    expect(db.find).not.toHaveBeenCalled()
    expect(db.enqueue).not.toHaveBeenCalled()
  })

  it('un QR firmado con firma inválida devuelve ese veredicto y no busca por texto', async () => {
    signed.judge.mockResolvedValue({ outcome: 'offline_credential_invalid' })
    const result = await scanStationOffline({ eventSlug: 'pitbull', code: PT1 })
    expect(result.outcome).toBe('offline_credential_invalid')
    expect(db.find).not.toHaveBeenCalled()
  })
})

describe('normalizeStationScan: QR reemplazado (auditoría 10/12)', () => {
  it('muestra "credencial no válida · fue reemplazada", no "no es un QR de PLU"', () => {
    expect(normalizeStationScan({ outcome: 'invalid', reason: 'reissued' }).outcome).toBe('offline_credential_invalid')
    expect(normalizeStationScan({ outcome: 'invalid' }).outcome).toBe('invalid')
    expect(normalizeStationScan({ outcome: 'not_ready', reason: 'reissued' }).outcome).toBe('not_ready')
  })
})
