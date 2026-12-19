import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { doorCodeAttempts, memberCodeAttempts } from '../server/lib/doorCodeAttempts.js'
import { HttpError } from '../server/lib/errors.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const QR_TOKEN = 'b2222222-2222-4222-8222-222222222222'
const REGISTRATION_ID = 'c3333333-3333-4333-8333-333333333333'
const ATHLETE_TOKEN = 'd4444444-4444-4444-8444-444444444444'

const headers = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

function doorSession(extra = {}) {
  return {
    user: {
      id: 'puerta-1',
      email: 'puerta-1@plu.test',
      permissions: ['admin.checkin.execute'],
      eventId: EVENT_ID,
      eventSlug: 'torneo-a',
      ...extra,
    },
  }
}

/** Supabase mínimo: lectura de check_ins y la telemetría que la ruta escribe. */
function supabaseDouble(existingCheckIn = null, event = null) {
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
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: event }) }) }) }
      }
      return {
        upsert: () => ({ select: async () => ({ data: [], error: null }) }),
        insert: async () => ({ data: null, error: null }),
      }
    },
  }
}

function appWith(repo, { supabase = supabaseDouble(), athleteRepository } = {}) {
  return createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: supabase,
    athleteRepository,
    ticketRepository: {
      verify: vi.fn(async () => ({
        ticket: { id: 'ticket-1', event_id: EVENT_ID, status: 'pagada' },
        event: { slug: 'torneo-a' },
      })),
      checkIn: vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } })),
      getRegistrationEventId: vi.fn(async () => EVENT_ID),
      ...repo,
    },
    env: { ...process.env, NODE_ENV: 'test' },
  })
}

afterEach(() => vi.clearAllMocks())

const openEvent = {
  id: EVENT_ID,
  slug: 'torneo-a',
  ends_at: '2000-01-01T12:00:00Z',
  event_days: [{ date: '2099-12-06' }, { date: '2099-12-05' }],
}
const CONTROL = { name: 'Puerta 2', scope: 'gate_control' }

function scan(server, code, extra = {}) {
  return fetch(`${server.url}/api/tickets/checkin/station`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ eventSlug: 'torneo-a', code, ...extra }),
  })
}

const paidTicket = () => ({
  id: 'ticket-1',
  event_id: EVENT_ID,
  status: 'pagada',
  holder: { attendee_name: 'Persona Ficticia', credential_scopes: ['gate_tickets'] },
})

describe('puesto de control de ingreso (segunda puerta)', () => {
  it('preview: quien ya entró hoy por la principal pasa en verde, sin registrar nada', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg', securityZone: CONTROL }))
    const checkIn = vi.fn()
    const earlier = { scanned_at: new Date().toISOString(), gate: 'Puerta principal', scanned_by_label: 'otro:x' }
    const server = listen(appWith({ locateTicketForCheckIn: vi.fn(async () => paidTicket()), checkIn }, {
      supabase: supabaseDouble(earlier, openEvent),
    }))
    try {
      const body = await (await scan(server, QR_TOKEN, { mode: 'preview' })).json()
      expect(body.outcome).toBe('entry_verified')
      expect(body.previous).toMatchObject({ gate: 'Puerta principal' })
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('confirmado: el competidor que entró hoy pasa en verde; la base valida como puerta general', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg', securityZone: CONTROL }))
    const checkInRegistration = vi.fn(async () => {
      throw new HttpError(409, 'Este competidor ya ingreso hoy.', { code: 'PLU06' })
    })
    const earlier = { scanned_at: new Date().toISOString(), gate: 'Puerta principal', scanned_by_label: 'otro:x' }
    const server = listen(appWith({
      locateTicketForCheckIn: async () => null,
      checkInRegistration,
      registrationWarmupAccess: async () => ({ reason: 'not_today', coaching: [] }),
    }, {
      supabase: supabaseDouble(earlier, openEvent),
      athleteRepository: {
        staffCredential: async () => ({
          athlete: { full_name: 'Atleta Ficticia', document_id: '30123456', birth_date: '2000-01-01' },
          registration: { id: REGISTRATION_ID, event_id: EVENT_ID, category: 'Raw', division: 'Open' },
        }),
      },
    }))
    try {
      const body = await (await scan(server, ATHLETE_TOKEN)).json()
      expect(body).toMatchObject({ outcome: 'entry_verified', previous: { gate: 'Puerta principal' } })
      expect(checkInRegistration).toHaveBeenCalledWith(REGISTRATION_ID, 'Puerta 2', expect.any(String), 'gate_tickets')
    } finally {
      await server.close()
    }
  })

  it('un ingreso de otro día no pasa: sigue siendo "ya usada"', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg', securityZone: CONTROL }))
    const checkIn = vi.fn(async () => {
      throw new HttpError(409, 'Ya ingresó', { code: 'PLU06' })
    })
    const earlier = { scanned_at: '2026-01-10T15:00:00Z', gate: 'Puerta principal', scanned_by_label: 'otro:x' }
    const server = listen(appWith({ locateTicketForCheckIn: vi.fn(async () => paidTicket()), checkIn }, {
      supabase: supabaseDouble(earlier, openEvent),
    }))
    try {
      const body = await (await scan(server, QR_TOKEN)).json()
      expect(body.outcome).toBe('already_used')
    } finally {
      await server.close()
    }
  })

  it('quien todavía no entró hoy entra por esta puerta, como en la general', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg', securityZone: CONTROL }))
    const checkIn = vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } }))
    const server = listen(appWith({ locateTicketForCheckIn: vi.fn(async () => paidTicket()), checkIn }, {
      supabase: supabaseDouble(null, openEvent),
    }))
    try {
      const body = await (await scan(server, QR_TOKEN)).json()
      expect(body.outcome).toBe('checked_in')
      expect(checkIn).toHaveBeenCalledWith(QR_TOKEN, 'Puerta 2', expect.any(String), 'gate_tickets')
    } finally {
      await server.close()
    }
  })

  it('en la puerta principal, entrar dos veces el mismo día sigue sin pasar', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({
      role: 'seguridad_plu_arg',
      securityZone: { name: 'Puerta principal', scope: 'gate_tickets' },
    }))
    const earlier = { scanned_at: new Date().toISOString(), gate: 'Puerta principal', scanned_by_label: 'otro:x' }
    const server = listen(appWith({ locateTicketForCheckIn: vi.fn(async () => paidTicket()), checkIn: vi.fn() }, {
      supabase: supabaseDouble(earlier, openEvent),
    }))
    try {
      const body = await (await scan(server, QR_TOKEN, { mode: 'preview' })).json()
      expect(body.outcome).toBe('already_used')
    } finally {
      await server.close()
    }
  })
})

describe('pesaje y pase de 1 día (12/12)', () => {
  const WEIGH_IN = { name: 'Pesaje', scope: 'athletes_only' }
  const athleteRepository = {
    staffCredential: async () => ({
      athlete: { full_name: 'Atleta Ficticia', document_id: '30123456', birth_date: '2000-01-01' },
      registration: { id: REGISTRATION_ID, event_id: EVENT_ID, category: 'Raw', division: 'Open' },
    }),
  }

  it('pesaje: el competidor que ya entró hoy pasa en verde, no "ya ingresó"', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg', securityZone: WEIGH_IN }))
    const checkInRegistration = vi.fn(async () => {
      throw new HttpError(409, 'Este competidor ya ingreso hoy.', { code: 'PLU06' })
    })
    const earlier = { scanned_at: new Date().toISOString(), gate: 'Puerta principal', scanned_by_label: 'otro:x' }
    const server = listen(appWith({
      locateTicketForCheckIn: async () => null,
      checkInRegistration,
      registrationWarmupAccess: async () => ({ reason: 'competes', coaching: [] }),
    }, { supabase: supabaseDouble(earlier, openEvent), athleteRepository }))
    try {
      const body = await (await scan(server, ATHLETE_TOKEN)).json()
      expect(body).toMatchObject({ outcome: 'entry_verified', person: { kind: 'athlete' } })
      // La base valida con el alcance del pesaje: un espectador no pasa por acá.
      expect(checkInRegistration).toHaveBeenCalledWith(REGISTRATION_ID, 'Pesaje', expect.any(String), 'athletes_only')
    } finally {
      await server.close()
    }
  })

  it('pase de 1 día usado otro día: rechazo con cuándo y por dónde entró su juego', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg' }))
    const yesterday = new Date(Date.now() - 26 * 60 * 60 * 1000).toISOString()
    const queried = {}
    const checkIns = {
      select: () => checkIns,
      eq: () => checkIns,
      in: (_column, ids) => ((queried.ids = ids), checkIns),
      like: () => checkIns,
      not: () => checkIns,
      order: () => checkIns,
      limit: async () => ({ data: [{ scanned_at: yesterday, gate: 'Puerta principal' }], error: null }),
    }
    const supabase = {
      from: (table) => {
        if (table === 'check_ins') return checkIns
        if (table === 'events') {
          return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: openEvent }) }) }) }
        }
        if (table === 'tickets') {
          return {
            select: (columns) => ({
              eq: () =>
                columns === 'bundle_id'
                  ? { maybeSingle: async () => ({ data: { bundle_id: 'juego-1' } }) }
                  : Promise.resolve({ data: [{ id: 'ticket-1' }, { id: 'ticket-espectador' }] }),
            }),
          }
        }
        return {
          upsert: () => ({ select: async () => ({ data: [], error: null }) }),
          insert: async () => ({ data: null, error: null }),
        }
      },
    }
    const checkIn = vi.fn(async () => {
      throw new HttpError(409, 'Esta entrada ya venció.', { code: 'PLU15' })
    })
    const server = listen(appWith({ locateTicketForCheckIn: vi.fn(async () => paidTicket()), checkIn }, { supabase }))
    try {
      const body = await (await scan(server, QR_TOKEN)).json()
      expect(body).toMatchObject({ outcome: 'expired', previous: { at: yesterday, gate: 'Puerta principal' } })
      // Se busca el ingreso en todo el juego: el Espectador entró, no el ENTRENADOR.
      expect(queried.ids).toEqual(['ticket-1', 'ticket-espectador'])
    } finally {
      await server.close()
    }
  })
})
