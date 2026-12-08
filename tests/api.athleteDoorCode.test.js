import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { doorCodeAttempts } from '../server/lib/doorCodeAttempts.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * Código XXX-XXX del atleta (20280112100000): alias del token de su QR. Se le
 * dicta a Seguridad cuando el QR no se lee. Tiene que abrir lo mismo que el QR
 * y nada más: sólo en el evento del puesto, con el mismo freno de intentos que
 * el código de las entradas, y sin devolver el token al puesto.
 */

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const OTHER_EVENT_ID = 'a9999999-9999-4999-8999-999999999999'
const REGISTRATION_ID = 'c3333333-3333-4333-8333-333333333333'
const ATHLETE_TOKEN = 'd4444444-4444-4444-8444-444444444444'
const ATHLETE_CODE = 'KPR-7XM'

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

function supabaseDouble(event = openEvent) {
  const checkIns = {
    select: () => checkIns,
    eq: () => checkIns,
    like: () => checkIns,
    not: () => checkIns,
    order: () => checkIns,
    limit: async () => ({ data: [], error: null }),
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

/** El atleta del código, inscripto en `eventId`. */
function athleteRepoFor(eventId) {
  return {
    findCredentialTokenByGateCode: vi.fn(async (code) => (code === ATHLETE_CODE ? ATHLETE_TOKEN : null)),
    staffCredential: vi.fn(async (code) => {
      if (code !== ATHLETE_TOKEN) throw Object.assign(new Error('no'), { status: 404 })
      return {
        athlete: { full_name: 'Atleta Ficticia', document_id: '30123456', birth_date: '2000-01-01' },
        registration: { id: REGISTRATION_ID, event_id: eventId, category: 'Raw', division: 'Open' },
      }
    }),
  }
}

function appWith({ athleteRepository, ticketRepository = {} }) {
  return createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: supabaseDouble(),
    athleteRepository,
    ticketRepository: {
      // Ninguna entrada tiene este código: es de un atleta.
      findQrTokenByGateCode: vi.fn(async () => null),
      verify: vi.fn(),
      checkIn: vi.fn(),
      checkInRegistration: vi.fn(async () => ({ checkIn: { id: 'in-1' } })),
      getRegistrationEventId: vi.fn(async () => EVENT_ID),
      resolveEventIdBySlug: vi.fn(async (slug) => (slug === 'torneo-a' ? EVENT_ID : OTHER_EVENT_ID)),
      ...ticketRepository,
    },
    env: { ...process.env, NODE_ENV: 'test' },
  })
}

afterEach(() => vi.clearAllMocks())

describe('puesto de Seguridad: código dictado del atleta', () => {
  function scan(server, code) {
    return fetch(`${server.url}/api/tickets/checkin/station`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ eventSlug: 'torneo-a', code }),
    })
  }

  it('acredita al atleta como su QR y no devuelve token ni documento', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg' }))
    const record = vi.spyOn(doorCodeAttempts, 'record')
    const checkInRegistration = vi.fn(async () => ({ checkIn: { id: 'in-1' } }))
    const server = listen(
      appWith({ athleteRepository: athleteRepoFor(EVENT_ID), ticketRepository: { checkInRegistration } }),
    )
    try {
      // Dictado sin guion y en minúsculas: la puerta lo normaliza.
      const response = await scan(server, 'kpr7xm')
      const text = await response.text()
      expect(response.status).toBe(200)
      expect(text).not.toContain(ATHLETE_TOKEN)
      expect(text).not.toContain('30123456')
      expect(JSON.parse(text)).toMatchObject({
        person: { kind: 'athlete', name: 'Atleta Ficticia', detail: 'Raw · Open' },
      })
      expect(checkInRegistration.mock.calls[0][0]).toBe(REGISTRATION_ID)
      expect(record).toHaveBeenCalledWith('puerta-1', true)
    } finally {
      record.mockRestore()
      await server.close()
    }
  })

  it('el código de un atleta de otro evento responde como inexistente y suma al freno', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg' }))
    const record = vi.spyOn(doorCodeAttempts, 'record')
    const checkInRegistration = vi.fn()
    const server = listen(
      appWith({ athleteRepository: athleteRepoFor(OTHER_EVENT_ID), ticketRepository: { checkInRegistration } }),
    )
    try {
      const response = await scan(server, ATHLETE_CODE)
      expect(await response.json()).toMatchObject({ outcome: 'not_found' })
      expect(record).toHaveBeenCalledWith('puerta-1', false)
      expect(checkInRegistration).not.toHaveBeenCalled()
    } finally {
      record.mockRestore()
      await server.close()
    }
  })

  it('las entradas siguen primero: un código de entrada no consulta atletas', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg' }))
    const athleteRepository = athleteRepoFor(EVENT_ID)
    const server = listen(
      appWith({
        athleteRepository,
        ticketRepository: {
          findQrTokenByGateCode: vi.fn(async () => 'b2222222-2222-4222-8222-222222222222'),
          locateTicketForCheckIn: vi.fn(async () => ({
            ticket: { id: 'ticket-1', event_id: EVENT_ID, status: 'pagada' },
            event: { slug: 'torneo-a' },
          })),
          verify: vi.fn(async () => ({
            ticket: { id: 'ticket-1', event_id: EVENT_ID, status: 'pagada' },
            event: { slug: 'torneo-a' },
          })),
          checkIn: vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } })),
        },
      }),
    )
    try {
      await scan(server, 'ABC-DEF')
      expect(athleteRepository.findCredentialTokenByGateCode).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })
})

describe('mesa: POST /api/tickets/door-code/athlete', () => {
  function lookup(server, body) {
    return fetch(`${server.url}/api/tickets/door-code/athlete`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    })
  }

  it('un atleta inscripto en el evento de la mesa devuelve el token de su QR', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const record = vi.spyOn(doorCodeAttempts, 'record')
    const server = listen(appWith({ athleteRepository: athleteRepoFor(EVENT_ID) }))
    try {
      const response = await lookup(server, { code: ATHLETE_CODE, eventSlug: 'torneo-a' })
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('private, no-store')
      expect(await response.json()).toEqual({ credentialToken: ATHLETE_TOKEN })
      expect(record).toHaveBeenCalledWith('puerta-1', true)
    } finally {
      record.mockRestore()
      await server.close()
    }
  })

  it('de otro evento o inexistente: 404 igual, sin token, y suma al freno', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const record = vi.spyOn(doorCodeAttempts, 'record')
    const server = listen(appWith({ athleteRepository: athleteRepoFor(OTHER_EVENT_ID) }))
    try {
      for (const code of [ATHLETE_CODE, 'ZZZ-ZZZ']) {
        const response = await lookup(server, { code, eventSlug: 'torneo-a' })
        expect(response.status, code).toBe(404)
        expect(await response.text(), code).not.toContain(ATHLETE_TOKEN)
      }
      expect(record.mock.calls).toEqual([
        ['puerta-1', false],
        ['puerta-1', false],
      ])
    } finally {
      record.mockRestore()
      await server.close()
    }
  })

  it('trabada por el freno, no consulta el código', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ id: 'puerta-trabada' }))
    const check = vi.spyOn(doorCodeAttempts, 'check').mockReturnValue({ ok: false, retryAt: 0 })
    const athleteRepository = athleteRepoFor(EVENT_ID)
    const server = listen(appWith({ athleteRepository }))
    try {
      const response = await lookup(server, { code: ATHLETE_CODE, eventSlug: 'torneo-a' })
      expect(response.status).toBe(429)
      expect(athleteRepository.findCredentialTokenByGateCode).not.toHaveBeenCalled()
    } finally {
      check.mockRestore()
      await server.close()
    }
  })

  it('un código mal formado es 400 sin consultar', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const athleteRepository = athleteRepoFor(EVENT_ID)
    const server = listen(appWith({ athleteRepository }))
    try {
      const response = await lookup(server, { code: 'KPR-7X', eventSlug: 'torneo-a' })
      expect(response.status).toBe(400)
      expect(athleteRepository.findCredentialTokenByGateCode).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })
})

describe('mesa: un XXX-XXX que no es de una entrada', () => {
  function preview(server, code) {
    return fetch(`${server.url}/api/tickets/checkin/preview`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ code, eventSlug: 'torneo-a' }),
    })
  }

  it('si es de un atleta del evento, el 404 lo avisa y no suma al freno', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const record = vi.spyOn(doorCodeAttempts, 'record')
    const server = listen(appWith({ athleteRepository: athleteRepoFor(EVENT_ID) }))
    try {
      const response = await preview(server, ATHLETE_CODE)
      const text = await response.text()
      expect(response.status).toBe(404)
      expect(JSON.parse(text).code).toBe('athlete_door_code')
      // El aviso no entrega el token: lo pide la mesa por su ruta, con freno.
      expect(text).not.toContain(ATHLETE_TOKEN)
      expect(record).not.toHaveBeenCalled()
    } finally {
      record.mockRestore()
      await server.close()
    }
  })

  it('un typo suma un solo fallo y el 404 no menciona atletas', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const record = vi.spyOn(doorCodeAttempts, 'record')
    const server = listen(appWith({ athleteRepository: athleteRepoFor(EVENT_ID) }))
    try {
      const response = await preview(server, 'ZZZ-ZZZ')
      expect(response.status).toBe(404)
      expect((await response.json()).code).toBeUndefined()
      expect(record.mock.calls).toEqual([['puerta-1', false]])
    } finally {
      record.mockRestore()
      await server.close()
    }
  })

  it('el atleta de otro evento cuenta como typo', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const record = vi.spyOn(doorCodeAttempts, 'record')
    const server = listen(appWith({ athleteRepository: athleteRepoFor(OTHER_EVENT_ID) }))
    try {
      const response = await preview(server, ATHLETE_CODE)
      expect(response.status).toBe(404)
      expect((await response.json()).code).toBeUndefined()
      expect(record.mock.calls).toEqual([['puerta-1', false]])
    } finally {
      record.mockRestore()
      await server.close()
    }
  })
})

describe('mesa operada por una cuenta por evento (coordinación de seguridad)', () => {
  function coordinator(eventId, eventSlug) {
    return doorSession({
      id: 'coord-1',
      role: 'coordinador_seguridad',
      eventScoped: true,
      eventAccess: [{ eventId, eventSlug }],
    })
  }

  function lookup(server) {
    return fetch(`${server.url}/api/tickets/door-code/athlete`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: ATHLETE_CODE, eventSlug: 'torneo-a' }),
    })
  }

  it('resuelve el código del atleta de su evento (antes: 403 y la mesa se cerraba)', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator(EVENT_ID, 'torneo-a'))
    const server = listen(appWith({ athleteRepository: athleteRepoFor(EVENT_ID) }))
    try {
      const response = await lookup(server)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ credentialToken: ATHLETE_TOKEN })
    } finally {
      await server.close()
    }
  })

  it('el atleta de un evento que no le asignaron responde como inexistente', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator(OTHER_EVENT_ID, 'torneo-b'))
    const server = listen(appWith({ athleteRepository: athleteRepoFor(EVENT_ID) }))
    try {
      const response = await lookup(server)
      expect(response.status).toBe(404)
      expect(await response.text()).not.toContain(ATHLETE_TOKEN)
    } finally {
      await server.close()
    }
  })
})
