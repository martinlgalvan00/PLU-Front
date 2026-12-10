import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

// Cableado del motor de acreditación (fase 03) en las rutas de puerta: con
// Idempotency-Key el ingreso pasa por repo.accredit (staff_accredit); sin
// clave, o con ACCREDITATION_ENGINE=off, por la RPC de siempre.

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const QR_TOKEN = 'b2222222-2222-4222-8222-222222222222'
const REGISTRATION_ID = 'c3333333-3333-4333-8333-333333333333'
const DEVICE_ID = 'e5555555-5555-4555-8555-555555555555'
const KEY = 'f6666666-6666-4666-8666-666666666666'

const baseHeaders = {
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

function panelSession() {
  return { user: { id: 'staff-1', email: 'staff-1@plu.test', permissions: ['admin.checkin.execute'] } }
}

function stationSession() {
  return {
    user: {
      id: 'puerta-1',
      email: 'puerta-1@plu.test',
      role: 'seguridad_plu_arg',
      permissions: ['admin.checkin.execute', 'admin.events.read'],
      eventId: EVENT_ID,
      eventSlug: 'torneo-a',
      securityZone: { name: 'Puerta Norte', scope: 'gate_tickets' },
    },
  }
}

function supabaseDouble({ existingCheckIn = null } = {}) {
  const telemetry = []
  const checkIns = {
    select: () => checkIns,
    eq: () => checkIns,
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
          telemetry.push(...[].concat(rows))
          return { data: null, error: null }
        },
      }
    },
  }
}

const accepted = (overrides = {}) => ({
  outcome: 'ACCEPTED',
  operationId: 'op-1',
  idempotencyKey: KEY,
  replayed: false,
  errorCode: null,
  completedAt: '2026-12-12T14:00:00Z',
  checkIn: { id: 'in-1', scannedAt: '2026-12-12T14:00:00Z', gate: 'Puerta Norte', accessWindowKey: 'once_total' },
  result: {
    ticket: { id: 'ticket-1', qr_token: QR_TOKEN, attendee_name: 'Titular' },
    checkIn: { id: 'in-1', scanned_at: '2026-12-12T14:00:00Z' },
  },
  ...overrides,
})

function appWith(repo, supabase = supabaseDouble()) {
  return createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: supabase,
    ticketRepository: {
      locateTicketForCheckIn: vi.fn(async () => ({ id: 'ticket-1', event_id: EVENT_ID, status: 'pagada' })),
      checkIn: vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'legacy' } })),
      checkInForce: vi.fn(),
      checkInRegistration: vi.fn(async () => ({ checkIn: { id: 'legacy-reg' } })),
      getRegistrationEventId: vi.fn(async () => EVENT_ID),
      resolveEventIdBySlug: vi.fn(async () => EVENT_ID),
      accredit: vi.fn(async () => accepted()),
      ...repo,
    },
    env: { ...process.env, NODE_ENV: 'test' },
  })
}

function post(server, path, body = {}, headers = {}) {
  return fetch(`${server.url}${path}`, {
    method: 'POST',
    headers: { ...baseHeaders, ...headers },
    body: JSON.stringify(body),
  })
}

// El motor se enciende a mano (ACCREDITATION_ENGINE=on) después de aplicar la migración.
beforeEach(() => {
  process.env.ACCREDITATION_ENGINE = 'on'
})

afterEach(() => {
  vi.clearAllMocks()
  delete process.env.ACCREDITATION_ENGINE
})

describe('motor de acreditación en las rutas de puerta', () => {
  it('panel: con clave acredita por el motor con el alcance del operador', async () => {
    readSessionFromRequest.mockResolvedValue(panelSession())
    const supabase = supabaseDouble()
    const accredit = vi.fn(async () => accepted())
    const checkIn = vi.fn()
    const server = listen(appWith({ accredit, checkIn }, supabase))
    try {
      const response = await post(server, `/api/tickets/checkin/${QR_TOKEN}`, { gate: 'x' }, { 'Idempotency-Key': KEY })
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(checkIn).not.toHaveBeenCalled()
      expect(accredit).toHaveBeenCalledWith(expect.objectContaining({
        eventId: EVENT_ID,
        actorId: 'staff-1',
        idempotencyKey: KEY,
        kind: 'ticket',
        qrToken: QR_TOKEN,
        force: null,
      }))
      expect(body.ticket).toMatchObject({ id: 'ticket-1' })
      expect(body.accreditation).toMatchObject({ outcome: 'ACCEPTED', replayed: false, retryable: false })
      // El veredicto público no lleva el resultado completo de la RPC.
      expect(JSON.stringify(body.accreditation)).not.toContain('Titular')
      expect(supabase.telemetry).toHaveLength(1)
    } finally {
      await server.close()
    }
  })

  it('panel: un replay devuelve el mismo ingreso y no vuelve a la telemetría', async () => {
    readSessionFromRequest.mockResolvedValue(panelSession())
    const supabase = supabaseDouble()
    const accredit = vi.fn(async () => accepted({ replayed: true, result: undefined }))
    const server = listen(appWith({ accredit }, supabase))
    try {
      const response = await post(server, `/api/tickets/checkin/${QR_TOKEN}`, {}, { 'Idempotency-Key': KEY })
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.checkIn).toMatchObject({ id: 'in-1', scanned_at: '2026-12-12T14:00:00Z', access_window_key: 'once_total' })
      expect(body.ticket).toMatchObject({ id: 'ticket-1' })
      expect(body.accreditation).toMatchObject({ replayed: true })
      expect(supabase.telemetry).toHaveLength(0)
    } finally {
      await server.close()
    }
  })

  it('panel: ALREADY_CHECKED_IN sale como el PLU06 de siempre, con quién y el veredicto', async () => {
    readSessionFromRequest.mockResolvedValue(panelSession())
    const supabase = supabaseDouble({
      existingCheckIn: { scanned_at: '2026-12-12T13:00:00Z', gate: 'Puerta Sur', scanned_by_label: 'otro:otro@plu.test' },
    })
    const accredit = vi.fn(async () => ({
      outcome: 'ALREADY_CHECKED_IN', errorCode: 'PLU06', message: 'Esta entrada ya fue utilizada para esta jornada.',
    }))
    const server = listen(appWith({ accredit }, supabase))
    try {
      const response = await post(server, `/api/tickets/checkin/${QR_TOKEN}`, {}, { 'Idempotency-Key': KEY })
      expect(response.status).toBe(409)
      const body = await response.json()
      expect(body).toMatchObject({ code: 'PLU06', alreadyUsed: true, error: 'Esta entrada ya fue utilizada para esta jornada.' })
      expect(body.checkIn).toMatchObject({ gate: 'Puerta Sur', byCurrentAccount: false })
      expect(body.accreditation).toMatchObject({ outcome: 'ALREADY_CHECKED_IN', retryable: false })
      expect(supabase.telemetry).toHaveLength(1)
      expect(supabase.telemetry[0]).toMatchObject({ outcome: 'already_used' })
    } finally {
      await server.close()
    }
  })

  it('panel: UNKNOWN_OUTCOME es 503 reintentable y no se anota como rechazo', async () => {
    readSessionFromRequest.mockResolvedValue(panelSession())
    const supabase = supabaseDouble()
    const accredit = vi.fn(async () => ({ outcome: 'UNKNOWN_OUTCOME', idempotencyKey: KEY, retryable: true }))
    const server = listen(appWith({ accredit }, supabase))
    try {
      const response = await post(server, `/api/tickets/checkin/${QR_TOKEN}`, {}, { 'Idempotency-Key': KEY })
      expect(response.status).toBe(503)
      const body = await response.json()
      expect(body).toMatchObject({ code: 'unknown_outcome' })
      expect(body.accreditation).toMatchObject({ outcome: 'UNKNOWN_OUTCOME', retryable: true, idempotencyKey: KEY })
      expect(supabase.telemetry).toHaveLength(0)
    } finally {
      await server.close()
    }
  })

  it('panel: una clave mal formada es 400 y no acredita', async () => {
    readSessionFromRequest.mockResolvedValue(panelSession())
    const accredit = vi.fn()
    const checkIn = vi.fn()
    const server = listen(appWith({ accredit, checkIn }))
    try {
      const response = await post(server, `/api/tickets/checkin/${QR_TOKEN}`, {}, { 'Idempotency-Key': 'corta' })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'idempotency_key_invalid' })
      expect(accredit).not.toHaveBeenCalled()
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('encendido sin la migración (función ausente) cae a la RPC de siempre', async () => {
    readSessionFromRequest.mockResolvedValue(panelSession())
    const accredit = vi.fn(async () => ({ outcome: 'UNKNOWN_OUTCOME', retryable: true, technicalCode: 'PGRST202' }))
    const checkIn = vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'legacy' } }))
    const server = listen(appWith({ accredit, checkIn }))
    try {
      const response = await post(server, `/api/tickets/checkin/${QR_TOKEN}`, {}, { 'Idempotency-Key': KEY })
      expect(response.status).toBe(200)
      expect(checkIn).toHaveBeenCalledTimes(1)
    } finally {
      await server.close()
    }
  })

  it('sin clave, apagado o sin ACCREDITATION_ENGINE sigue por la RPC de siempre', async () => {
    readSessionFromRequest.mockResolvedValue(panelSession())
    const accredit = vi.fn()
    const checkIn = vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'legacy' } }))
    const server = listen(appWith({ accredit, checkIn }))
    try {
      expect((await post(server, `/api/tickets/checkin/${QR_TOKEN}`)).status).toBe(200)
      process.env.ACCREDITATION_ENGINE = 'off'
      expect((await post(server, `/api/tickets/checkin/${QR_TOKEN}`, {}, { 'Idempotency-Key': KEY })).status).toBe(200)
      delete process.env.ACCREDITATION_ENGINE
      expect((await post(server, `/api/tickets/checkin/${QR_TOKEN}`, {}, { 'Idempotency-Key': KEY })).status).toBe(200)
      expect(accredit).not.toHaveBeenCalled()
      expect(checkIn).toHaveBeenCalledTimes(3)
    } finally {
      await server.close()
    }
  })

  it('inscripción: con clave acredita por el motor y el día offline entra en la huella', async () => {
    readSessionFromRequest.mockResolvedValue(panelSession())
    const accredit = vi.fn(async () => accepted({ result: { registration: { id: REGISTRATION_ID }, checkIn: { id: 'in-2' } } }))
    const checkInRegistration = vi.fn()
    const server = listen(appWith({ accredit, checkInRegistration }))
    try {
      const offlineScannedAt = new Date().toISOString()
      const response = await post(
        server,
        `/api/tickets/registrations/${REGISTRATION_ID}/checkin`,
        { offlineScannedAt },
        { 'Idempotency-Key': KEY },
      )
      expect(response.status).toBe(200)
      expect(checkInRegistration).not.toHaveBeenCalled()
      expect(accredit).toHaveBeenCalledWith(expect.objectContaining({
        kind: 'registration',
        registrationId: REGISTRATION_ID,
        fingerprint: { offlineDay: expect.stringMatching(/^event_day:\d{4}-\d{2}-\d{2}$/) },
      }))
    } finally {
      await server.close()
    }
  })

  it('puesto: el sync usa el id local de la cola como clave y el dispositivo del puesto', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const accredit = vi.fn(async () => accepted())
    const checkIn = vi.fn()
    const server = listen(appWith({ accredit, checkIn }))
    try {
      const response = await post(server, '/api/tickets/checkin/station/sync', {
        eventSlug: 'torneo-a',
        kind: 'ticket',
        qrToken: QR_TOKEN,
        deviceId: DEVICE_ID,
        clientId: KEY,
        offlineScannedAt: new Date().toISOString(),
      })
      expect(response.status).toBe(200)
      expect(checkIn).not.toHaveBeenCalled()
      expect(accredit).toHaveBeenCalledWith(expect.objectContaining({
        eventId: EVENT_ID,
        actorId: 'puerta-1',
        idempotencyKey: KEY,
        deviceId: `station:${DEVICE_ID}`,
        zoneScope: 'gate_tickets',
        fingerprint: { offlineDay: expect.any(String) },
      }))
    } finally {
      await server.close()
    }
  })

  it('puesto: la misma clave con otro pedido es un conflicto, no el resultado viejo', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const supabase = supabaseDouble()
    const accredit = vi.fn(async () => ({ outcome: 'IDEMPOTENCY_CONFLICT', idempotencyKey: KEY, operationId: 'op-1' }))
    const server = listen(appWith({ accredit }, supabase))
    try {
      const response = await post(server, '/api/tickets/checkin/station/sync', {
        eventSlug: 'torneo-a', kind: 'ticket', qrToken: QR_TOKEN, deviceId: DEVICE_ID, clientId: KEY,
      })
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({
        code: 'idempotency_conflict',
        accreditation: { outcome: 'IDEMPOTENCY_CONFLICT', retryable: false },
      })
      expect(supabase.telemetry).toHaveLength(0)
    } finally {
      await server.close()
    }
  })

  it('puesto en vivo: con clave acredita por el motor y devuelve el veredicto', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const accredit = vi.fn(async () => accepted())
    const checkIn = vi.fn()
    const server = listen(appWith({
      accredit,
      checkIn,
      lookupStationCredential: undefined,
      locateTicketForCheckIn: vi.fn(async () => ({
        id: 'ticket-1', event_id: EVENT_ID, status: 'pagada', events: { slug: 'torneo-a' },
      })),
    }))
    try {
      const response = await post(
        server,
        '/api/tickets/checkin/station',
        { eventSlug: 'torneo-a', code: QR_TOKEN },
        { 'Idempotency-Key': KEY },
      )
      const body = await response.json()
      expect(response.status).toBe(200)
      expect(body.outcome).toBe('checked_in')
      expect(body.accreditation).toMatchObject({ outcome: 'ACCEPTED' })
      expect(checkIn).not.toHaveBeenCalled()
      expect(accredit).toHaveBeenCalledWith(expect.objectContaining({ kind: 'ticket', qrToken: QR_TOKEN, eventId: EVENT_ID }))
    } finally {
      await server.close()
    }
  })

  it('puesto en vivo: un QR reemplazado por una reemisión es inválido, no "sin pago"', async () => {
    // Auditoría 10/12: salía not_ready ("no habilitado, falta el pago") y el
    // rastro lo contaba como no habilitado.
    readSessionFromRequest.mockResolvedValue(stationSession())
    const supabase = supabaseDouble()
    const accredit = vi.fn(async () => accepted({ outcome: 'REVOKED', errorCode: 'credential_reissued', checkIn: null, result: null }))
    const server = listen(appWith({
      accredit,
      lookupStationCredential: undefined,
      locateTicketForCheckIn: vi.fn(async () => ({
        id: 'ticket-1', event_id: EVENT_ID, status: 'pagada', events: { slug: 'torneo-a' },
      })),
    }, supabase))
    try {
      const response = await post(
        server,
        '/api/tickets/checkin/station',
        { eventSlug: 'torneo-a', code: QR_TOKEN },
        { 'Idempotency-Key': KEY },
      )
      const body = await response.json()
      expect(response.status).toBe(200)
      expect(body).toMatchObject({ outcome: 'invalid', reason: 'reissued' })
      expect(supabase.telemetry.map((row) => row.outcome)).toEqual(['invalid'])
    } finally {
      await server.close()
    }
  })

  it('consulta de una operación: sólo de la propia cuenta y dentro del alcance', async () => {
    const operation = { outcome: 'ACCEPTED', operationId: 'op-1', idempotencyKey: KEY, replayed: true, checkIn: { id: 'in-1' } }
    const rpc = vi.fn(async () => ({ data: operation, error: null }))
    const supabase = { ...supabaseDouble(), rpc }
    readSessionFromRequest.mockResolvedValue(stationSession())
    const server = listen(appWith({}, supabase))
    try {
      const ok = await fetch(`${server.url}/api/tickets/checkin/operations/${KEY}?eventSlug=torneo-a&deviceId=${DEVICE_ID}`, {
        headers: baseHeaders,
      })
      expect(ok.status).toBe(200)
      expect(await ok.json()).toMatchObject({ accreditation: { outcome: 'ACCEPTED', operationId: 'op-1' } })
      expect(rpc).toHaveBeenCalledWith('staff_get_checkin_operation', {
        p_event_id: EVENT_ID,
        p_actor_id: 'puerta-1',
        p_device_id: `station:${DEVICE_ID}`,
        p_idempotency_key: KEY,
      })

      const otherEvent = await fetch(`${server.url}/api/tickets/checkin/operations/${KEY}?eventSlug=torneo-b`, { headers: baseHeaders })
      expect(otherEvent.status).toBe(403)

      rpc.mockResolvedValueOnce({ data: null, error: null })
      const missing = await fetch(`${server.url}/api/tickets/checkin/operations/${KEY}?eventSlug=torneo-a`, { headers: baseHeaders })
      expect(missing.status).toBe(404)
      expect(await missing.json()).toMatchObject({ code: 'operation_not_found' })
    } finally {
      await server.close()
    }
  })
})
