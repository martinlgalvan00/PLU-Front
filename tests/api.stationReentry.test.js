import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { HttpError } from '../server/lib/errors.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

// Reingreso del día (20280201100000): quien ya entró HOY por la puerta puede
// volver a pasar con «Dejar reingresar». No escribe otro ingreso ni otro
// intento en el centro de comando; la RPC deja la auditoría.

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const QR_TOKEN = 'b2222222-2222-4222-8222-222222222222'
const REGISTRATION_ID = 'c3333333-3333-4333-8333-333333333333'
const ATHLETE_TOKEN = 'd4444444-4444-4444-8444-444444444444'
const DEVICE_ID = 'e5555555-5555-4555-8555-555555555555'
const LOCAL_ID = 'f6666666-6666-4666-8666-666666666666'

const headers = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

const openEvent = {
  id: EVENT_ID,
  slug: 'torneo-a',
  ends_at: '2000-01-01T12:00:00Z',
  event_days: [{ date: '2099-12-06' }],
}
const MAIN_DOOR = { name: 'Puerta principal', scope: 'gate_tickets' }

function stationSession(zone = MAIN_DOOR) {
  return {
    user: {
      id: 'puerta-1',
      email: 'puerta-1@plu.test',
      role: 'seguridad_plu_arg',
      permissions: ['admin.checkin.execute', 'admin.events.read'],
      eventId: EVENT_ID,
      eventSlug: 'torneo-a',
      securityZone: zone,
    },
  }
}

/** Supabase mínimo: el evento, el ingreso previo y la telemetría que se escribe. */
function supabaseDouble(existingCheckIn = null) {
  const telemetry = []
  const checkIns = {
    select: () => checkIns,
    eq: () => checkIns,
    in: () => checkIns,
    like: () => checkIns,
    not: () => checkIns,
    order: () => checkIns,
    limit: async () => ({ data: existingCheckIn ? [existingCheckIn] : [], error: null }),
  }
  return {
    telemetry,
    from: (table) => {
      if (table === 'check_ins') return checkIns
      if (table === 'events') {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: openEvent }) }) }) }
      }
      return {
        upsert: (rows) => {
          telemetry.push(...rows)
          return { select: async () => ({ data: [], error: null }) }
        },
        insert: async (rows) => {
          telemetry.push(...[rows].flat())
          return { data: null, error: null }
        },
      }
    },
  }
}

const paidTicket = () => ({
  id: 'ticket-1',
  event_id: EVENT_ID,
  status: 'pagada',
  qrToken: QR_TOKEN,
  holder: { attendee_name: 'Persona Ficticia', credential_scopes: ['gate_tickets'] },
})

function appWith(repo, supabase) {
  return createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: supabase,
    ticketRepository: {
      verify: vi.fn(async () => ({
        ticket: { id: 'ticket-1', event_id: EVENT_ID, status: 'pagada' },
        event: { slug: 'torneo-a' },
      })),
      locateTicketForCheckIn: vi.fn(async () => paidTicket()),
      checkIn: vi.fn(async () => ({ checkIn: { id: 'in-new' } })),
      checkInRegistration: vi.fn(async () => ({ checkIn: { id: 'in-new' } })),
      getRegistrationEventId: vi.fn(async () => EVENT_ID),
      reenterTicket: vi.fn(async () => ({
        reentry: { at: new Date().toISOString(), gate: 'Puerta principal', replayed: false },
        checkIn: { id: 'in-1', scanned_at: todayEarlier(), gate: 'Puerta principal', access_window_key: 'k' },
      })),
      reenterRegistration: vi.fn(async () => ({
        reentry: { at: new Date().toISOString(), gate: 'Puerta principal', replayed: false },
        checkIn: { id: 'in-2', scanned_at: todayEarlier(), gate: 'Puerta principal', access_window_key: 'k' },
      })),
      ...repo,
    },
    env: { ...process.env, NODE_ENV: 'test' },
  })
}

/** Hace un rato, hoy en la sede. */
const todayEarlier = () => new Date(Date.now() - 60_000).toISOString()
const yesterday = () => new Date(Date.now() - 30 * 60 * 60_000).toISOString()

function scan(server, body) {
  return fetch(`${server.url}/api/tickets/checkin/station`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ eventSlug: 'torneo-a', code: QR_TOKEN, ...body }),
  })
}

function sync(server, body) {
  return fetch(`${server.url}/api/tickets/checkin/station/sync`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ eventSlug: 'torneo-a', deviceId: DEVICE_ID, clientId: LOCAL_ID, ...body }),
  })
}

// Reloj fijo: mediodía en la sede. "Hace un rato" y "ayer" no cambian de día
// según la hora en que corre la suite (CI en UTC).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-13T15:00:00.000Z'))
})
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('puesto: reingreso del día', () => {
  it('ya entró hoy por la puerta: el preview ofrece el reingreso con la hora y la puerta', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const earlier = { scanned_at: todayEarlier(), gate: 'Puerta principal', scanned_by_label: 'otro:x' }
    const server = listen(appWith({}, supabaseDouble(earlier)))
    try {
      const body = await (await scan(server, { mode: 'preview' })).json()
      expect(body.outcome).toBe('already_used')
      expect(body.reentry).toBe(true)
      expect(body.previous).toMatchObject({ gate: 'Puerta principal' })
    } finally {
      await server.close()
    }
  })

  it('un ingreso de otro día no ofrece reingreso', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const earlier = { scanned_at: yesterday(), gate: 'Puerta principal', scanned_by_label: 'otro:x' }
    const server = listen(appWith({}, supabaseDouble(earlier)))
    try {
      const body = await (await scan(server, { mode: 'preview' })).json()
      expect(body.outcome).toBe('already_used')
      expect(body.reentry).toBeUndefined()
    } finally {
      await server.close()
    }
  })

  it('en el control de ingreso sigue el verde de siempre y en la entrada en calor no hay reingreso', async () => {
    const earlier = { scanned_at: todayEarlier(), gate: 'Puerta principal', scanned_by_label: 'otro:x' }
    readSessionFromRequest.mockResolvedValue(stationSession({ name: 'Puerta 2', scope: 'gate_control' }))
    const server = listen(appWith({}, supabaseDouble(earlier)))
    try {
      const control = await (await scan(server, { mode: 'preview' })).json()
      expect(control.outcome).toBe('entry_verified')
      expect(control.reentry).toBeUndefined()

      readSessionFromRequest.mockResolvedValue(stationSession({ name: 'Calor', scope: 'athletes_coaches' }))
      const warmup = await (await scan(server, { mode: 'reenter' })).json()
      expect(warmup.outcome).toBe('wrong_zone')
    } finally {
      await server.close()
    }
  })

  it('«Dejar reingresar» llama a la RPC del reingreso, no registra un ingreso ni un intento', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const supabase = supabaseDouble()
    const checkIn = vi.fn()
    const reenterTicket = vi.fn(async () => ({
      reentry: { at: new Date().toISOString(), gate: 'Puerta principal', replayed: false },
      checkIn: { id: 'in-1', scanned_at: todayEarlier(), gate: 'Puerta principal', access_window_key: 'k' },
    }))
    const server = listen(appWith({ checkIn, reenterTicket }, supabase))
    try {
      const body = await (await scan(server, { mode: 'reenter' })).json()
      expect(body.outcome).toBe('reentered')
      expect(body.previous).toMatchObject({ gate: 'Puerta principal' })
      expect(body.reentry).toMatchObject({ replayed: false })
      expect(reenterTicket).toHaveBeenCalledWith(QR_TOKEN, 'Puerta principal', expect.anything(), 'gate_tickets')
      expect(checkIn).not.toHaveBeenCalled()
      expect(supabase.telemetry.filter((row) => row?.outcome)).toHaveLength(0)
    } finally {
      await server.close()
    }
  })

  it('la base dice que no entró hoy: no pasa y no se ofrece otra vez', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const reenterTicket = vi.fn(async () => {
      throw new HttpError(409, 'Esta entrada no ingresó hoy: no hay reingreso.', { code: 'PLU18' })
    })
    const earlier = { scanned_at: yesterday(), gate: 'Puerta principal', scanned_by_label: 'otro:x' }
    const server = listen(appWith({ reenterTicket }, supabaseDouble(earlier)))
    try {
      const body = await (await scan(server, { mode: 'reenter' })).json()
      expect(body.outcome).toBe('already_used')
      expect(body.reentry).toBeUndefined()
    } finally {
      await server.close()
    }
  })

  it('el competidor reingresa por su inscripción', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const reenterRegistration = vi.fn(async () => ({
      reentry: { at: new Date().toISOString(), gate: 'Puerta principal', replayed: true },
      checkIn: { id: 'in-2', scanned_at: todayEarlier(), gate: 'Puerta principal', access_window_key: 'k' },
    }))
    const server = listen(appWith({ locateTicketForCheckIn: async () => null, reenterRegistration }, supabaseDouble()))
    try {
      // Sin señal: la cola manda la inscripción marcada como reingreso.
      const response = await sync(server, {
        kind: 'registration',
        registrationId: REGISTRATION_ID,
        offlineScannedAt: new Date().toISOString(),
        reentry: true,
      })
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.checkIn).toMatchObject({ id: 'in-2' })
      expect(body.reentry).toMatchObject({ replayed: true })
      expect(reenterRegistration).toHaveBeenCalledWith(REGISTRATION_ID, 'Puerta principal', expect.anything(), 'gate_tickets')
    } finally {
      await server.close()
    }
  })
})

describe('puesto: reingreso sin señal al sincronizar', () => {
  it('la entrada reingresa con la RPC y responde el ingreso de hoy (la cola lo da por enviado)', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const supabase = supabaseDouble()
    const checkIn = vi.fn()
    const server = listen(appWith({ checkIn }, supabase))
    try {
      const response = await sync(server, {
        kind: 'ticket',
        qrToken: QR_TOKEN,
        offlineScannedAt: new Date().toISOString(),
        reentry: true,
      })
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.checkIn).toMatchObject({ id: 'in-1' })
      expect(checkIn).not.toHaveBeenCalled()
      expect(supabase.telemetry.filter((row) => row?.outcome)).toHaveLength(0)
    } finally {
      await server.close()
    }
  })

  it('un reingreso escaneado otro día queda para revisar y no llama a la RPC', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const reenterTicket = vi.fn()
    const server = listen(appWith({ reenterTicket }, supabaseDouble()))
    try {
      const response = await sync(server, {
        kind: 'ticket',
        qrToken: QR_TOKEN,
        offlineScannedAt: yesterday(),
        reentry: true,
      })
      expect(response.status).toBe(409)
      expect(reenterTicket).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('en la entrada en calor no se acepta un reingreso', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession({ name: 'Calor', scope: 'athletes_coaches' }))
    const reenterTicket = vi.fn()
    const server = listen(appWith({ reenterTicket }, supabaseDouble()))
    try {
      const response = await sync(server, {
        kind: 'ticket',
        qrToken: QR_TOKEN,
        offlineScannedAt: new Date().toISOString(),
        reentry: true,
      })
      expect(response.status).toBe(409)
      expect(reenterTicket).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })
})
