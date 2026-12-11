import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { HttpError } from '../server/lib/errors.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

// Modo offline del puesto de Seguridad: la lista y la sincronización por las
// rutas propias del puesto, con el mismo alcance que el escaneo en vivo.

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const OTHER_EVENT_ID = 'a9999999-9999-4999-8999-999999999999'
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

function stationSession(extra = {}) {
  return {
    user: {
      id: 'puerta-1',
      email: 'puerta-1@plu.test',
      role: 'seguridad_plu_arg',
      permissions: ['admin.checkin.execute', 'admin.events.read'],
      eventId: EVENT_ID,
      eventSlug: 'torneo-a',
      securityZone: { name: 'Puerta Norte', scope: 'gate_tickets' },
      ...extra,
    },
  }
}

/** Supabase mínimo: el evento del puesto, el ingreso previo y la telemetría que se escribe. */
function supabaseDouble({ existingCheckIn = null, scanTrail = null } = {}) {
  const telemetry = []
  const trail = {
    select: () => trail,
    eq: () => trail,
    order: () => trail,
    limit: async () => ({ data: scanTrail ? [scanTrail] : [], error: null }),
  }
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
      if (table === 'checkin_scan_events' && scanTrail) {
        return {
          ...trail,
          upsert: (rows) => {
            telemetry.push(...rows)
            return { select: async () => ({ data: [], error: null }) }
          },
          insert: async () => ({ data: null, error: null }),
        }
      }
      if (table === 'events') {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: openEvent }) }) }) }
      }
      return {
        upsert: (rows) => {
          telemetry.push(...rows)
          return { select: async () => ({ data: [], error: null }) }
        },
        insert: async () => ({ data: null, error: null }),
      }
    },
  }
}

function appWith(repo, supabase = supabaseDouble()) {
  return createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: supabase,
    ticketRepository: {
      locateTicketForCheckIn: vi.fn(async () => ({ id: 'ticket-1', event_id: EVENT_ID })),
      checkIn: vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } })),
      checkInForce: vi.fn(),
      checkInRegistration: vi.fn(async () => ({ checkIn: { id: 'in-2' } })),
      getRegistrationEventId: vi.fn(async () => EVENT_ID),
      allowlistRevision: vi.fn(async () => 'rev-1'),
      allowlist: vi.fn(async () => ({
        tickets: [{ qrToken: QR_TOKEN, gateCode: 'K4M-7QP', attendeeDni: '30123456' }],
        registrations: [
          { credentialToken: ATHLETE_TOKEN, qrToken: null, registrationId: REGISTRATION_ID, athleteDocument: '28999111' },
        ],
      })),
      ...repo,
    },
    env: { ...process.env, NODE_ENV: 'test' },
  })
}

function sync(server, body) {
  return fetch(`${server.url}/api/tickets/checkin/station/sync`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ eventSlug: 'torneo-a', deviceId: DEVICE_ID, clientId: LOCAL_ID, ...body }),
  })
}

afterEach(() => vi.clearAllMocks())

describe('lista sin señal del puesto', () => {
  it('la baja la cuenta de Seguridad de su evento, con huellas y la zona en el estado', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const server = listen(appWith({}))
    try {
      const response = await fetch(`${server.url}/api/tickets/checkin/station/torneo-a/allowlist`, { headers })
      expect(response.status).toBe(200)
      expect(response.headers.get('etag')).toBeTruthy()
      const text = await response.text()
      expect(text).not.toContain(ATHLETE_TOKEN)
      expect(text).not.toContain('28999111')
      expect(text).not.toContain('30123456')
      expect(JSON.parse(text).registrations[0].credentialHash).toMatch(/^[0-9a-f]{64}$/)

      const state = await fetch(`${server.url}/api/tickets/checkin/station/torneo-a`, { headers })
      expect(await state.json()).toMatchObject({ zoneScope: 'gate_tickets' })
    } finally {
      await server.close()
    }
  })

  it('no la baja una cuenta de otro evento ni una que no es del puesto', async () => {
    const server = listen(appWith({}))
    try {
      readSessionFromRequest.mockResolvedValue(stationSession())
      const other = await fetch(`${server.url}/api/tickets/checkin/station/torneo-b/allowlist`, { headers })
      expect(other.status).toBe(403)

      readSessionFromRequest.mockResolvedValue(stationSession({ role: 'admin_plu_arg' }))
      const admin = await fetch(`${server.url}/api/tickets/checkin/station/torneo-a/allowlist`, { headers })
      expect(admin.status).toBe(403)
    } finally {
      await server.close()
    }
  })
})

describe('sincronización del puesto', () => {
  it('registra la entrada con la zona de la cuenta y deja el rastro offline sin el token', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const supabase = supabaseDouble()
    const checkIn = vi.fn(async () => ({ checkIn: { id: 'in-1' } }))
    const server = listen(appWith({ checkIn }, supabase))
    try {
      const response = await sync(server, {
        kind: 'ticket',
        qrToken: QR_TOKEN,
        offlineScannedAt: new Date().toISOString(),
        // Lo que el puesto no tiene: una excepción no viaja por esta ruta.
        force: 'validity',
        reason: 'motivo suficientemente largo',
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(checkIn).toHaveBeenCalledWith(QR_TOKEN, 'Puerta Norte', expect.anything(), 'gate_tickets')
      expect(supabase.telemetry).toHaveLength(1)
      const row = supabase.telemetry[0]
      expect(row).toMatchObject({
        outcome: 'checked_in',
        kind: 'ticket',
        offline: true,
        device_id: `station:${DEVICE_ID}`,
        client_id: LOCAL_ID,
        event_id: EVENT_ID,
      })
      expect(JSON.stringify(row)).not.toContain(QR_TOKEN)
    } finally {
      await server.close()
    }
  })

  it('rechaza una entrada de otro evento sin acreditarla', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const checkIn = vi.fn()
    const server = listen(
      appWith({ checkIn, locateTicketForCheckIn: vi.fn(async () => ({ id: 't-9', event_id: OTHER_EVENT_ID })) }),
    )
    try {
      const response = await sync(server, { kind: 'ticket', qrToken: QR_TOKEN })
      expect(response.status).toBe(403)
      expect(await response.json()).toMatchObject({ code: 'event_scope' })
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  // B6: sin código, la cola lo tomaba por una falla de red y lo reintentaba
  // hasta agotarse; con PLU02 es un veredicto y se cierra como "no está".
  it('una entrada que no existe vuelve 404 con PLU02, un veredicto que la cola cierra', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const checkIn = vi.fn()
    const server = listen(appWith({ checkIn, locateTicketForCheckIn: vi.fn(async () => null) }))
    try {
      const response = await sync(server, { kind: 'ticket', qrToken: QR_TOKEN })
      expect(response.status).toBe(404)
      expect(await response.json()).toMatchObject({ code: 'PLU02' })
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('un PLU06 vuelve con quién lo registró para que la cola reconozca su propio ingreso', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const server = listen(
      appWith(
        {
          checkIn: vi.fn(async () => {
            throw new HttpError(409, 'Esta entrada ya fue utilizada.', { code: 'PLU06' })
          }),
        },
        supabaseDouble({
          existingCheckIn: {
            scanned_at: '2026-12-12T14:00:00Z',
            gate: 'Puerta Norte',
            scanned_by_label: 'puerta-1:puerta-1@plu.test',
          },
        }),
      ),
    )
    try {
      const response = await sync(server, { kind: 'ticket', qrToken: QR_TOKEN })
      expect(response.status).toBe(409)
      const body = await response.json()
      expect(body.code).toBe('PLU06')
      expect(body.details?.checkIn ?? body.checkIn).toMatchObject({ byCurrentAccount: true })
    } finally {
      await server.close()
    }
  })

  // t5-5: la misma cuenta abierta en dos teléfonos. El servidor dice si el
  // ingreso lo hizo este teléfono; el de otro es un doble ingreso.
  it.each([
    ['otro teléfono', { device_id: 'station:otro-telefono', metadata: {} }, false],
    ['este teléfono', { device_id: null, metadata: { stationDevice: `station:${DEVICE_ID}` } }, true],
  ])('un PLU06 de esta cuenta dice si fue %s', async (_label, scanTrail, expected) => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const server = listen(
      appWith(
        {
          checkIn: vi.fn(async () => {
            throw new HttpError(409, 'Esta entrada ya fue utilizada.', { code: 'PLU06' })
          }),
        },
        supabaseDouble({
          existingCheckIn: {
            scanned_at: '2026-12-12T14:00:00Z',
            gate: 'Puerta Norte',
            scanned_by_label: 'puerta-1:puerta-1@plu.test',
          },
          scanTrail,
        }),
      ),
    )
    try {
      const response = await sync(server, { kind: 'ticket', qrToken: QR_TOKEN })
      const body = await response.json()
      expect(body.details?.checkIn ?? body.checkIn).toMatchObject({ byCurrentAccount: true, byThisDevice: expected })
    } finally {
      await server.close()
    }
  })

  // B7: una entrada de un solo uso que pasó sin señal a las 23:30 y se
  // sincronizó a las 00:10, cuando ya había vencido. Cerrarla como vencida
  // borraba el ingreso de alguien que ya estaba adentro.
  describe('vencida al sincronizar, escaneada dentro de la vigencia', () => {
    const expiredRepo = (validUntil) => ({
      locateTicketForCheckIn: vi.fn(async () => ({
        id: 'ticket-1',
        event_id: EVENT_ID,
        valid_from: new Date(Date.now() - 6 * 60 * 60_000).toISOString(),
        valid_until: validUntil,
      })),
      checkIn: vi.fn(async () => {
        throw new HttpError(409, 'Esta entrada ya venció.', { code: 'PLU15' })
      }),
    })

    it('queda para revisión (PLU17), no se cierra como vencida', async () => {
      readSessionFromRequest.mockResolvedValue(stationSession())
      const scannedAt = new Date(Date.now() - 40 * 60_000).toISOString()
      const validUntil = new Date(Date.now() - 10 * 60_000).toISOString()
      const server = listen(appWith(expiredRepo(validUntil)))
      try {
        const response = await sync(server, { kind: 'ticket', qrToken: QR_TOKEN, offlineScannedAt: scannedAt })
        expect(response.status).toBe(409)
        expect(await response.json()).toMatchObject({ code: 'PLU17' })
      } finally {
        await server.close()
      }
    })

    it('escaneada después de vencer sigue siendo vencida (PLU15)', async () => {
      readSessionFromRequest.mockResolvedValue(stationSession())
      const validUntil = new Date(Date.now() - 40 * 60_000).toISOString()
      const scannedAt = new Date(Date.now() - 10 * 60_000).toISOString()
      const server = listen(appWith(expiredRepo(validUntil)))
      try {
        const response = await sync(server, { kind: 'ticket', qrToken: QR_TOKEN, offlineScannedAt: scannedAt })
        expect(await response.json()).toMatchObject({ code: 'PLU15' })
      } finally {
        await server.close()
      }
    })

    it('una hora de escaneo en el futuro o sin hora no abre la revisión', async () => {
      readSessionFromRequest.mockResolvedValue(stationSession())
      const validUntil = new Date(Date.now() + 60 * 60_000).toISOString()
      const server = listen(appWith(expiredRepo(validUntil)))
      try {
        const future = new Date(Date.now() + 30 * 60_000).toISOString()
        const ahead = await sync(server, { kind: 'ticket', qrToken: QR_TOKEN, offlineScannedAt: future })
        expect(await ahead.json()).toMatchObject({ code: 'PLU15' })
        const none = await sync(server, { kind: 'ticket', qrToken: QR_TOKEN })
        expect(await none.json()).toMatchObject({ code: 'PLU15' })
      } finally {
        await server.close()
      }
    })
  })

  describe('telemetría de un PLU06 al sincronizar', () => {
    const plu06Repo = () => ({
      checkIn: vi.fn(async () => {
        throw new HttpError(409, 'Esta entrada ya fue utilizada.', { code: 'PLU06' })
      }),
    })
    const syncedRows = (supabase) => supabase.telemetry.filter((row) => row.offline === true)

    it('su propio ingreso en vivo, con la respuesta perdida, no se anota como "ya usada" sin señal', async () => {
      readSessionFromRequest.mockResolvedValue(stationSession())
      const supabase = supabaseDouble({
        existingCheckIn: {
          scanned_at: '2026-12-12T14:00:05Z',
          gate: 'Puerta Norte',
          scanned_by_label: 'puerta-1:puerta-1@plu.test',
        },
      })
      const server = listen(appWith(plu06Repo(), supabase))
      try {
        const response = await sync(server, { kind: 'ticket', qrToken: QR_TOKEN, offlineScannedAt: '2026-12-12T14:00:00.000Z' })
        expect(response.status).toBe(409)
        expect((await response.json()).code).toBe('PLU06')
        expect(syncedRows(supabase)).toHaveLength(0)
      } finally {
        await server.close()
      }
    })

    it('la cola de la mesa: su propio ingreso con la respuesta perdida tampoco se anota como "ya usada"', async () => {
      // Auditoría 10/12: el panel sincroniza por /checkin/:qr con offlineScannedAt.
      readSessionFromRequest.mockResolvedValue({
        user: { id: 'staff-1', email: 'staff-1@plu.test', permissions: ['admin.checkin.execute'] },
      })
      const runCase = async (label) => {
        const supabase = supabaseDouble({
          existingCheckIn: { scanned_at: '2026-12-12T14:00:05Z', gate: 'Mesa', scanned_by_label: label },
        })
        const server = listen(appWith({ ...plu06Repo(), resolveEventIdBySlug: vi.fn(async () => EVENT_ID) }, supabase))
        try {
          const response = await fetch(`${server.url}/api/tickets/checkin/${QR_TOKEN}`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ eventSlug: 'torneo-a', offlineScannedAt: '2026-12-12T14:00:00.000Z' }),
          })
          expect(response.status).toBe(409)
          return supabase.telemetry.filter((row) => row.outcome === 'already_used')
        } finally {
          await server.close()
        }
      }
      expect(await runCase('staff-1:staff-1@plu.test')).toHaveLength(0)
      expect(await runCase('staff-2:staff-2@plu.test')).toHaveLength(1)
    })

    it('si lo registró otra cuenta, el choque sí queda en la telemetría', async () => {
      readSessionFromRequest.mockResolvedValue(stationSession())
      const supabase = supabaseDouble({
        existingCheckIn: {
          scanned_at: '2026-12-12T14:00:05Z',
          gate: 'Puerta Sur',
          scanned_by_label: 'puerta-2:puerta-2@plu.test',
        },
      })
      const server = listen(appWith(plu06Repo(), supabase))
      try {
        await sync(server, { kind: 'ticket', qrToken: QR_TOKEN, offlineScannedAt: '2026-12-12T14:00:00.000Z' })
        expect(syncedRows(supabase)).toEqual([expect.objectContaining({ outcome: 'already_used' })])
      } finally {
        await server.close()
      }
    })

    it('si esta cuenta lo había registrado antes del escaneo sin señal, es un segundo ingreso y se anota', async () => {
      readSessionFromRequest.mockResolvedValue(stationSession())
      const supabase = supabaseDouble({
        existingCheckIn: {
          scanned_at: '2026-12-12T13:00:00Z',
          gate: 'Puerta Norte',
          scanned_by_label: 'puerta-1:puerta-1@plu.test',
        },
      })
      const server = listen(appWith(plu06Repo(), supabase))
      try {
        await sync(server, { kind: 'ticket', qrToken: QR_TOKEN, offlineScannedAt: '2026-12-12T14:00:00.000Z' })
        expect(syncedRows(supabase)).toEqual([expect.objectContaining({ outcome: 'already_used' })])
      } finally {
        await server.close()
      }
    })

    it('si esta cuenta lo registró mucho después del escaneo sin señal (la captura al volver la red), es doble ingreso y se anota', async () => {
      readSessionFromRequest.mockResolvedValue(stationSession())
      const supabase = supabaseDouble({
        existingCheckIn: {
          scanned_at: '2026-12-12T14:05:00Z',
          gate: 'Puerta Norte',
          scanned_by_label: 'puerta-1:puerta-1@plu.test',
        },
      })
      const server = listen(appWith(plu06Repo(), supabase))
      try {
        const response = await sync(server, { kind: 'ticket', qrToken: QR_TOKEN, offlineScannedAt: '2026-12-12T14:00:00.000Z' })
        expect((await response.json()).code).toBe('PLU06')
        expect(syncedRows(supabase)).toEqual([
          expect.objectContaining({ outcome: 'already_used', error_code: 'PLU06' }),
        ])
      } finally {
        await server.close()
      }
    })
  })

  describe('falla técnica al sincronizar (auditoría 10/12)', () => {
    // Antes se anotaba como `invalid` con el device_id/client_id del ingreso:
    // el reintento, con el mismo id, chocaba con el índice único y el ingreso
    // real no quedaba en el rastro (y el tablero mostraba un conflicto falso).
    const offlineRows = (supabase) => supabase.telemetry.filter((row) => row.offline === true)

    it.each([
      ['una base caída (503)', () => new HttpError(503, 'Base caída.')],
      ['un límite (429)', () => new HttpError(429, 'Demasiados pedidos.')],
      ['un error sin status (red, timeout)', () => new Error('fetch failed')],
    ])('%s no deja rechazo, y el reintento deja el ingreso', async (_caso, failure) => {
      readSessionFromRequest.mockResolvedValue(stationSession())
      const supabase = supabaseDouble()
      let down = true
      const checkIn = vi.fn(async (token) => {
        if (down) throw failure()
        return { ticket: { qr_token: token }, checkIn: { id: 'in-1' } }
      })
      const server = listen(appWith({ checkIn }, supabase))
      try {
        const body = { kind: 'ticket', qrToken: QR_TOKEN, offlineScannedAt: new Date().toISOString() }
        const failed = await sync(server, body)
        expect(failed.status).toBeGreaterThanOrEqual(429)
        expect(offlineRows(supabase)).toEqual([])

        down = false
        expect((await sync(server, body)).status).toBe(200)
        expect(offlineRows(supabase)).toEqual([
          expect.objectContaining({ outcome: 'checked_in', client_id: LOCAL_ID, device_id: `station:${DEVICE_ID}` }),
        ])
      } finally {
        await server.close()
      }
    })

    it('lo mismo con la credencial de atleta', async () => {
      readSessionFromRequest.mockResolvedValue(stationSession())
      const supabase = supabaseDouble()
      const checkInRegistration = vi.fn(async () => {
        throw new HttpError(503, 'Base caída.')
      })
      const server = listen(appWith({ checkInRegistration }, supabase))
      try {
        const response = await sync(server, {
          kind: 'registration',
          registrationId: REGISTRATION_ID,
          offlineScannedAt: new Date().toISOString(),
        })
        expect(response.status).toBe(503)
        expect(offlineRows(supabase)).toEqual([])
      } finally {
        await server.close()
      }
    })

    it('un rechazo de verdad (PLU05) sí queda en el rastro', async () => {
      readSessionFromRequest.mockResolvedValue(stationSession())
      const supabase = supabaseDouble()
      const checkIn = vi.fn(async () => {
        throw new HttpError(409, 'La entrada no está pagada.', { code: 'PLU05' })
      })
      const server = listen(appWith({ checkIn }, supabase))
      try {
        await sync(server, { kind: 'ticket', qrToken: QR_TOKEN, offlineScannedAt: new Date().toISOString() })
        expect(offlineRows(supabase)).toEqual([expect.objectContaining({ outcome: 'not_ready', error_code: 'PLU05' })])
      } finally {
        await server.close()
      }
    })
  })

  it('un competidor escaneado otra jornada queda para revisión (PLU17)', async () => {
    readSessionFromRequest.mockResolvedValue(
      stationSession({ securityZone: { name: 'Puerta Atletas', scope: 'athletes_only' } }),
    )
    const checkInRegistration = vi.fn()
    const server = listen(appWith({ checkInRegistration }))
    try {
      const response = await sync(server, {
        kind: 'registration',
        registrationId: REGISTRATION_ID,
        offlineScannedAt: '2026-01-01T15:00:00.000Z',
      })
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'PLU17' })
      expect(checkInRegistration).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('valida que la inscripción sea del evento y la acredita con la misma RPC', async () => {
    readSessionFromRequest.mockResolvedValue(
      stationSession({ securityZone: { name: 'Puerta Atletas', scope: 'athletes_only' } }),
    )
    const checkInRegistration = vi.fn(async () => ({ checkIn: { id: 'in-2' } }))
    const getRegistrationEventId = vi.fn(async () => OTHER_EVENT_ID)
    const server = listen(appWith({ checkInRegistration, getRegistrationEventId }))
    try {
      const other = await sync(server, { kind: 'registration', registrationId: REGISTRATION_ID })
      expect(other.status).toBe(403)
      expect(checkInRegistration).not.toHaveBeenCalled()

      getRegistrationEventId.mockResolvedValue(EVENT_ID)
      const ok = await sync(server, {
        kind: 'registration',
        registrationId: REGISTRATION_ID,
        offlineScannedAt: new Date().toISOString(),
      })
      expect(ok.status).toBe(200)
      expect(checkInRegistration).toHaveBeenCalledWith(
        REGISTRATION_ID,
        'Puerta Atletas',
        expect.anything(),
        'athletes_only',
      )

      // Una zona que no lee credenciales de competidor tampoco las acredita al sincronizar.
      readSessionFromRequest.mockResolvedValue(
        stationSession({ securityZone: { name: 'Staff', scope: 'staff_only' } }),
      )
      const wrongZone = await sync(server, { kind: 'registration', registrationId: REGISTRATION_ID })
      expect(wrongZone.status).toBe(409)
      expect(await wrongZone.json()).toMatchObject({ code: 'PLU16' })
    } finally {
      await server.close()
    }
  })

  it('pide la credencial que corresponde al tipo y no acepta cuentas que no son del puesto', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const server = listen(appWith({}))
    try {
      expect((await sync(server, { kind: 'ticket', registrationId: REGISTRATION_ID })).status).toBe(400)
      expect((await sync(server, { kind: 'ticket', qrToken: 'no-es-un-token' })).status).toBe(400)
      readSessionFromRequest.mockResolvedValue(stationSession({ role: 'admin_plu_arg' }))
      expect((await sync(server, { kind: 'ticket', qrToken: QR_TOKEN })).status).toBe(403)
    } finally {
      await server.close()
    }
  })
})

/**
 * Pase de 1 día con juego (Espectador + ENTRENADOR): el sábado el puesto hace
 * pasar al espectador sin señal y la cola recién sube el domingo. No se acredita
 * hoy (PLU17), pero el día del juego tiene que quedar trabado en el sábado: si
 * no, el domingo el QR de entrenador (o el mismo, en otro puesto) volvía a abrir.
 */
describe('cola sin señal de otra jornada en un pase de 1 día', () => {
  const dayPass = { id: 'ticket-1', event_id: EVENT_ID, access_usage_mode: 'once_per_event_day' }

  it('queda para revisión y traba el día del juego en el día del escaneo', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const checkIn = vi.fn()
    const lockTicketDayFromPaper = vi.fn(async () => ({ locked: 2, activatedAt: '2026-12-12T22:30:00.000Z' }))
    const server = listen(
      appWith({ locateTicketForCheckIn: vi.fn(async () => dayPass), checkIn, lockTicketDayFromPaper }),
    )
    try {
      const response = await sync(server, {
        kind: 'ticket',
        qrToken: QR_TOKEN,
        offlineScannedAt: '2026-01-01T15:00:00.000Z',
      })
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'PLU17', dayLocked: true })
      expect(lockTicketDayFromPaper).toHaveBeenCalledWith(
        'ticket-1',
        '2026-01-01T15:00:00.000Z',
        expect.stringContaining('puerta-1'),
        `Sin señal station:${DEVICE_ID}`,
      )
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('si el día no se pudo trabar, igual queda para revisión (no se acredita)', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const checkIn = vi.fn()
    const lockTicketDayFromPaper = vi.fn(async () => {
      throw new Error('base caída')
    })
    const server = listen(
      appWith({ locateTicketForCheckIn: vi.fn(async () => dayPass), checkIn, lockTicketDayFromPaper }),
    )
    try {
      const response = await sync(server, {
        kind: 'ticket',
        qrToken: QR_TOKEN,
        offlineScannedAt: '2026-01-01T15:00:00.000Z',
      })
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'PLU17', dayLockFailed: true })
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('la misma jornada no traba nada aparte: el ingreso lo hace la RPC', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const lockTicketDayFromPaper = vi.fn()
    const server = listen(
      appWith({ locateTicketForCheckIn: vi.fn(async () => dayPass), lockTicketDayFromPaper }),
    )
    try {
      const response = await sync(server, {
        kind: 'ticket',
        qrToken: QR_TOKEN,
        offlineScannedAt: new Date().toISOString(),
      })
      expect(response.status).toBe(200)
      expect(lockTicketDayFromPaper).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })
})

describe('pase de 1 día de uso único (once_total) sincronizado otro día', () => {
  it('no se acredita hoy: traba el día del juego en el del escaneo y queda para revisión', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const checkIn = vi.fn()
    const lockTicketDayFromPaper = vi.fn(async () => ({ locked: 2, activatedAt: '2026-01-01T15:00:00.000Z' }))
    const server = listen(
      appWith({
        locateTicketForCheckIn: vi.fn(async () => ({
          id: 'ticket-1',
          event_id: EVENT_ID,
          access_usage_mode: 'once_total',
          qr_validity_mode: 'first_entry_day',
        })),
        checkIn,
        lockTicketDayFromPaper,
      }),
    )
    try {
      const response = await sync(server, {
        kind: 'ticket',
        qrToken: QR_TOKEN,
        offlineScannedAt: '2026-01-01T15:00:00.000Z',
      })
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'PLU17', dayLocked: true })
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('una entrada de uso único que no es de 1 día sigue acreditándose pasada la medianoche', async () => {
    readSessionFromRequest.mockResolvedValue(stationSession())
    const lockTicketDayFromPaper = vi.fn()
    const server = listen(
      appWith({
        locateTicketForCheckIn: vi.fn(async () => ({
          id: 'ticket-1',
          event_id: EVENT_ID,
          access_usage_mode: 'once_total',
          qr_validity_mode: 'event_days',
        })),
        lockTicketDayFromPaper,
      }),
    )
    try {
      const response = await sync(server, {
        kind: 'ticket',
        qrToken: QR_TOKEN,
        offlineScannedAt: '2026-01-01T15:00:00.000Z',
      })
      expect(response.status).toBe(200)
      expect(lockTicketDayFromPaper).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })
})
