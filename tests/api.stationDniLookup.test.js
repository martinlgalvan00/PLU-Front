import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

/*
 * Búsqueda por DNI en el puesto de Seguridad (decisión del 10/12/2026): la
 * tercera vía cuando el QR no se lee y el código XXX-XXX tampoco. Lo que se
 * exige acá son los resguardos: DNI completo, sólo el evento del puesto, la
 * misma ficha que un escaneo (sin DNI ni token ni lista de candidatos), el
 * mismo control de uso único al confirmar, freno por cuenta y un rastro con
 * huella con clave, nunca el número.
 */

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const GATE_TOKEN = 'b2222222-2222-4222-8222-222222222222'
const WARMUP_TOKEN = 'b3333333-3333-4333-8333-333333333333'
const DNI = '30123456'

const headers = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

const openEvent = {
  id: EVENT_ID,
  slug: 'torneo-a',
  ends_at: '2000-01-01T12:00:00Z',
  event_days: [{ date: '2099-12-06' }, { date: '2099-12-05' }],
}

let userSeq = 0
function securitySession(extra = {}) {
  userSeq += 1
  return {
    user: {
      // Una cuenta por test: el freno por cuenta vive en memoria del proceso.
      id: `puesto-dni-${userSeq}`,
      email: `puesto-dni-${userSeq}@plu.test`,
      role: 'seguridad_plu_arg',
      permissions: ['admin.checkin.execute'],
      eventId: EVENT_ID,
      eventSlug: 'torneo-a',
      ...extra,
    },
  }
}

/** Supabase mínimo: lecturas de check_ins/eventos y captura de la telemetría. */
function supabaseDouble({ existingCheckIn = null, inserts = [] } = {}) {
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
    from: (table) => {
      if (table === 'check_ins') return checkIns
      if (table === 'events') {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: openEvent }) }) }) }
      }
      return {
        upsert: (row) => {
          inserts.push(...(Array.isArray(row) ? row : [row]))
          return { select: async () => ({ data: [], error: null }) }
        },
        insert: async (row) => {
          inserts.push(row)
          return { data: null, error: null }
        },
      }
    },
  }
}

const coachTickets = {
  [GATE_TOKEN]: {
    id: 'ticket-gate',
    event_id: EVENT_ID,
    status: 'pagada',
    holder: {
      attendee_name: 'Coach Ficticio',
      credential_label: 'Espectador',
      ticket_type_name: 'ENTRENADOR 1 DÍA',
      credential_scopes: ['gate_tickets'],
    },
  },
  [WARMUP_TOKEN]: {
    id: 'ticket-warmup',
    event_id: EVENT_ID,
    status: 'pagada',
    holder: {
      attendee_name: 'Coach Ficticio',
      credential_label: 'ENTRENADOR',
      ticket_type_name: 'ENTRENADOR 1 DÍA',
      credential_scopes: ['athletes_coaches'],
    },
  },
}

function appWith(repo, { supabase = supabaseDouble() } = {}) {
  return createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: supabase,
    athleteRepository: { staffCredential: async () => null },
    ticketRepository: {
      resolveEventIdBySlug: vi.fn(async (slug) => (slug === 'torneo-a' ? EVENT_ID : null)),
      lookupCheckinCredentials: vi.fn(async () => [
        { kind: 'ticket', code: GATE_TOKEN, status: 'pagada' },
        { kind: 'ticket', code: WARMUP_TOKEN, status: 'pagada' },
      ]),
      locateTicketForCheckIn: vi.fn(async (token) => coachTickets[token] ?? null),
      verify: vi.fn(async (token) => ({ ticket: coachTickets[token]?.holder ?? null })),
      checkIn: vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } })),
      getRegistrationEventId: vi.fn(async () => EVENT_ID),
      ...repo,
    },
    env: { ...process.env, NODE_ENV: 'test' },
  })
}

function scan(server, code, extra = {}) {
  return fetch(`${server.url}/api/tickets/checkin/station`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ eventSlug: 'torneo-a', code, ...extra }),
  })
}

beforeEach(() => {
  vi.stubEnv('AUTH_SECRET', 'secreto-de-prueba-para-huellas')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe('puesto de Seguridad: búsqueda por DNI', () => {
  it('identifica con la misma ficha que un QR, sin DNI, token ni candidatos', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession({
      securityZone: { name: 'Puerta general', scope: 'gate_tickets' },
    }))
    const inserts = []
    const lookupCheckinCredentials = vi.fn(async () => [
      { kind: 'ticket', code: GATE_TOKEN, status: 'pagada' },
      { kind: 'ticket', code: WARMUP_TOKEN, status: 'pagada' },
    ])
    const checkIn = vi.fn()
    const server = listen(appWith({ lookupCheckinCredentials, checkIn }, { supabase: supabaseDouble({ inserts }) }))
    try {
      const response = await scan(server, 'DNI:30.123.456', { mode: 'preview' })
      expect(response.status).toBe(200)
      const text = await response.text()
      expect(text).not.toContain(DNI)
      expect(text).not.toContain(GATE_TOKEN)
      expect(text).not.toContain(WARMUP_TOKEN)
      const body = JSON.parse(text)
      expect(body).toMatchObject({
        outcome: 'identified',
        person: { kind: 'ticket', name: 'Coach Ficticio', credential: 'Espectador' },
      })
      expect(body).not.toHaveProperty('matches')
      expect(body).not.toHaveProperty('candidates')
      // Sólo dentro del evento del puesto y con el número completo, normalizado.
      expect(lookupCheckinCredentials).toHaveBeenCalledWith(EVENT_ID, { dni: DNI })
      // El preview no escribe nada.
      expect(checkIn).not.toHaveBeenCalled()
      expect(inserts).toEqual([])
    } finally {
      await server.close()
    }
  })

  it('en la entrada en calor elige la credencial de ENTRENADOR del mismo DNI', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession({
      securityZone: { name: 'Entrada en calor', scope: 'athletes_coaches' },
    }))
    const server = listen(appWith({}))
    try {
      const body = await (await scan(server, `DNI:${DNI}`, { mode: 'preview' })).json()
      expect(body).toMatchObject({ outcome: 'identified', person: { credential: 'ENTRENADOR' } })
    } finally {
      await server.close()
    }
  })

  it('confirmar registra el ingreso de esa credencial y deja el rastro con huella, no el DNI', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession({
      securityZone: { name: 'Puerta general', scope: 'gate_tickets' },
    }))
    const inserts = []
    const checkIn = vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } }))
    const server = listen(appWith({ checkIn }, { supabase: supabaseDouble({ inserts }) }))
    try {
      const body = await (await scan(server, `DNI:${DNI}`, { mode: 'commit' })).json()
      expect(body.outcome).toBe('checked_in')
      // El mismo camino que el QR: el ingreso es el de la entrada de tribuna.
      expect(checkIn).toHaveBeenCalledOnce()
      expect(checkIn.mock.calls[0][0]).toBe(GATE_TOKEN)
      const rows = inserts.filter((row) => row?.outcome === 'checked_in')
      expect(rows).toHaveLength(1)
      expect(rows[0].metadata.lookup).toEqual({ via: 'dni_typed', fingerprint: expect.stringMatching(/^[0-9a-f]{32}$/) })
      expect(JSON.stringify(inserts)).not.toContain(DNI)
    } finally {
      await server.close()
    }
  })

  it('una entrada ya usada sale "ya ingresó", igual que con el QR', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession({
      securityZone: { name: 'Puerta general', scope: 'gate_tickets' },
    }))
    const supabase = supabaseDouble({
      existingCheckIn: { scanned_at: '2099-12-05T13:20:00Z', gate: 'Puerta general', scanned_by_label: 'otra:x@plu.test', access_window_key: 'once_total' },
    })
    const server = listen(appWith({}, { supabase }))
    try {
      const body = await (await scan(server, `DNI:${DNI}`, { mode: 'preview' })).json()
      expect(body.outcome).toBe('already_used')
    } finally {
      await server.close()
    }
  })

  it('un DNI que no está en el evento sale "no encontrada" y no busca en otros eventos', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession())
    const lookupCheckinCredentials = vi.fn(async () => [])
    const locateTicketForCheckIn = vi.fn()
    const server = listen(appWith({ lookupCheckinCredentials, locateTicketForCheckIn }))
    try {
      const body = await (await scan(server, 'DNI:29999999', { mode: 'preview' })).json()
      expect(body.outcome).toBe('not_found')
      expect(lookupCheckinCredentials).toHaveBeenCalledWith(EVENT_ID, { dni: '29999999' })
      expect(locateTicketForCheckIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('no hay búsquedas parciales: menos de 7 dígitos no consulta nada', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession())
    const lookupCheckinCredentials = vi.fn(async () => [])
    const server = listen(appWith({ lookupCheckinCredentials }))
    try {
      for (const code of ['DNI:3012', 'DNI:301234567', 'DNI:Pérez']) {
        const response = await scan(server, code, { mode: 'preview' })
        const body = await response.json().catch(() => ({}))
        expect(['invalid', undefined]).toContain(body.outcome)
      }
      // Un número suelto sigue sin buscar por DNI (lo exige doorPrivacyRoutes).
      await scan(server, DNI, { mode: 'preview' })
      expect(lookupCheckinCredentials).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('frena a la cuenta que prueba DNI al azar', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession())
    const lookupCheckinCredentials = vi.fn(async () => [])
    const server = listen(appWith({ lookupCheckinCredentials }))
    try {
      const statuses = []
      for (let index = 0; index < 9; index += 1) {
        const response = await scan(server, `DNI:2000000${index}`, { mode: 'preview' })
        statuses.push(response.status)
      }
      expect(statuses.slice(0, 8).every((status) => status === 200)).toBe(true)
      expect(statuses[8]).toBe(429)
      // Trabada, ya ni consulta la base.
      expect(lookupCheckinCredentials).toHaveBeenCalledTimes(8)
    } finally {
      await server.close()
    }
  })
})

describe('puesto de Seguridad: DNI con varias credenciales o con fallas', () => {
  const gateZone = { securityZone: { name: 'Puerta general', scope: 'gate_tickets' } }

  it('una entrada cancelada del mismo DNI no se considera: identifica la vigente', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
    const locateTicketForCheckIn = vi.fn(async (token) => coachTickets[token] ?? null)
    const lookupCheckinCredentials = vi.fn(async () => [
      { kind: 'ticket', code: 'c9999999-9999-4999-8999-999999999999', status: 'cancelada' },
      { kind: 'ticket', code: GATE_TOKEN, status: 'pagada' },
    ])
    const server = listen(appWith({ lookupCheckinCredentials, locateTicketForCheckIn }))
    try {
      const body = await (await scan(server, `DNI:${DNI}`, { mode: 'preview' })).json()
      expect(body).toMatchObject({ outcome: 'identified', person: { credential: 'Espectador' } })
      expect(locateTicketForCheckIn.mock.calls.map(([token]) => token)).not.toContain(
        'c9999999-9999-4999-8999-999999999999',
      )
    } finally {
      await server.close()
    }
  })

  it('una credencial que ya no existe (reemitida o borrada) no frena a la otra del mismo DNI', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
    const STALE = 'c8888888-8888-4888-8888-888888888888'
    const lookupCheckinCredentials = vi.fn(async () => [
      { kind: 'ticket', code: STALE, status: 'pagada' },
      { kind: 'ticket', code: GATE_TOKEN, status: 'pagada' },
    ])
    const server = listen(appWith({ lookupCheckinCredentials }))
    try {
      const response = await scan(server, `DNI:${DNI}`, { mode: 'preview' })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ outcome: 'identified', person: { credential: 'Espectador' } })
    } finally {
      await server.close()
    }
  })

  it('si la base falla al ubicar una credencial, el puesto no recibe "no encontrada"', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
    const locateTicketForCheckIn = vi.fn(async () => {
      throw Object.assign(new Error('supabase caído'), { status: 503 })
    })
    const server = listen(appWith({ locateTicketForCheckIn }))
    try {
      const response = await scan(server, `DNI:${DNI}`, { mode: 'preview' })
      const body = await response.json().catch(() => ({}))
      // Una caída se reintenta o se valida con la lista; "no está" mandaría a la persona afuera.
      expect(response.status).toBeGreaterThanOrEqual(500)
      expect(body.outcome).not.toBe('not_found')
    } finally {
      await server.close()
    }
  })

  it('si solo tiene la credencial de otra zona, dice "otra zona" y no "no encontrada"', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession({
      securityZone: { name: 'Entrada en calor', scope: 'athletes_coaches' },
    }))
    const lookupCheckinCredentials = vi.fn(async () => [{ kind: 'ticket', code: GATE_TOKEN, status: 'pagada' }])
    const checkIn = vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } }))
    const server = listen(appWith({ lookupCheckinCredentials, checkIn }))
    try {
      const preview = await (await scan(server, `DNI:${DNI}`, { mode: 'preview' })).json()
      expect(preview.outcome).toBe('wrong_zone')
      // Confirmado igual, la zona del puesto viaja a la RPC, que es la que la hace cumplir.
      await scan(server, `DNI:${DNI}`, { mode: 'commit' })
      expect(checkIn).toHaveBeenCalledOnce()
      expect(checkIn.mock.calls[0][3]).toBe('athletes_coaches')
    } finally {
      await server.close()
    }
  })
})
