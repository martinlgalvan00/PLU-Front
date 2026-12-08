import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'
import {
  authHeaders,
  buildStaffUser,
  createPrismaDouble,
  loginStaff,
} from './integration/helpers/staffSession.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

// Competidor que también entrena (20271204100000): la puerta pide el dato a
// la base y lo suma a la credencial de staff; el ingreso viaja con la zona de
// la CUENTA, nunca del cuerpo del request.

const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const REGISTRATION_ID = '22222222-2222-4222-8222-222222222222'
const COACH_ATHLETE_ID = '33333333-3333-4333-8333-333333333333'
const WARMUP_ZONE = { id: 'zone-warm', eventId: EVENT_ID, name: 'Calentamiento', scope: 'athletes_coaches', sortOrder: 2 }

const warmup = {
  allowed: true,
  reason: 'coach',
  competes_day: '2026-12-13',
  coaching: [{ registration_id: 'r-lola', name: 'Lola Atleta', day: '2026-12-12', today: true }],
  check_in: { id: 'c-warm', gate: 'Calentamiento', scanned_at: '2026-12-12T13:00:00.000Z' },
}

function credential() {
  return {
    athlete: { id: 'a1', full_name: 'Marco Entrenador' },
    membership: null,
    registration: {
      id: REGISTRATION_ID,
      status: 'confirmada',
      event_slug: 'pitbull',
      check_in: { id: 'c-gate', gate: 'Puerta', scanned_at: '2026-12-12T11:00:00.000Z' },
    },
    registrations: [],
  }
}

async function doorApp({ zone = null, ticketRepository = {}, athleteRepository = {} } = {}) {
  const staff = await buildStaffUser({ email: zone ? 'calor@plu.test' : 'puerta@plu.test' })
  if (zone) staff.securityZoneId = zone.id
  const app = createApp({
    prisma: createPrismaDouble([staff], { zones: zone ? [zone] : [] }),
    supabaseAdmin: null,
    ticketRepository,
    athleteRepository,
    env: { ...process.env, NODE_ENV: 'test' },
  })
  return { server: listen(app), email: staff.email }
}

describe('credencial de competidor en la puerta', () => {
  it('suma la entrada en calor; en esa zona el ingreso que cuenta es el de calor', async () => {
    const registrationWarmupAccess = vi.fn(async () => warmup)
    const staffCredential = vi.fn(async () => credential())
    const { server, email } = await doorApp({
      zone: WARMUP_ZONE,
      ticketRepository: { registrationWarmupAccess },
      athleteRepository: { staffCredential },
    })
    try {
      const { cookie } = await loginStaff(server.url, { email })
      const response = await fetch(`${server.url}/api/tickets/credentials/PLU-1?eventSlug=pitbull`, {
        headers: authHeaders(cookie),
      })
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(registrationWarmupAccess).toHaveBeenCalledWith(REGISTRATION_ID)
      expect(body.registration.warmup.reason).toBe('coach')
      // Quien entró por la puerta no se lee "ya ingresó" en calor: cuenta el de calor.
      expect(body.registration.check_in.id).toBe('c-warm')
    } finally {
      await server.close()
    }
  })

  it('en la puerta general conserva el ingreso de la puerta', async () => {
    const { server, email } = await doorApp({
      ticketRepository: { registrationWarmupAccess: async () => warmup },
      athleteRepository: { staffCredential: async () => credential() },
    })
    try {
      const { cookie } = await loginStaff(server.url, { email })
      const response = await fetch(`${server.url}/api/tickets/credentials/PLU-1?eventSlug=pitbull`, {
        headers: authHeaders(cookie),
      })
      const body = await response.json()
      expect(body.registration.check_in.id).toBe('c-gate')
      expect(body.registration.warmup.coaching[0].name).toBe('Lola Atleta')
    } finally {
      await server.close()
    }
  })

  it('el ingreso viaja con la zona de la cuenta, no con la del cuerpo', async () => {
    const checkInRegistration = vi.fn(async () => ({ registration: { id: REGISTRATION_ID }, checkIn: {} }))
    const { server, email } = await doorApp({
      zone: WARMUP_ZONE,
      ticketRepository: {
        checkInRegistration,
        getRegistrationEventId: async () => EVENT_ID,
      },
    })
    try {
      const { cookie } = await loginStaff(server.url, { email })
      const response = await fetch(`${server.url}/api/tickets/registrations/${REGISTRATION_ID}/checkin`, {
        method: 'POST',
        headers: authHeaders(cookie),
        body: JSON.stringify({ gate: 'Puerta', zoneScope: 'gate_tickets' }),
      })
      expect(response.status).toBe(200)
      // El cuerpo dice gate_tickets; manda la zona asignada a la cuenta.
      expect(checkInRegistration).toHaveBeenCalledWith(
        REGISTRATION_ID,
        expect.any(String),
        expect.any(String),
        'athletes_coaches',
      )
    } finally {
      await server.close()
    }
  })
})

describe('repositorio: base sin la migración', () => {
  function clientWith(responses) {
    const calls = []
    return {
      calls,
      client: {
        rpc: async (name, args) => {
          calls.push({ name, args })
          return responses.shift()
        },
        from: () => ({}),
      },
    }
  }

  it('si la RPC con zona no existe, la puerta general conserva el ingreso de siempre', async () => {
    const { client, calls } = clientWith([
      { data: null, error: { code: 'PGRST202', message: 'Could not find the function in the schema cache' } },
      { data: { checkIn: { id: 'c1' } }, error: null },
    ])
    const repo = createSupabaseTicketRepository(client)
    const result = await repo.checkInRegistration(REGISTRATION_ID, 'Puerta', 'actor', 'gate_tickets')
    expect(result.checkIn.id).toBe('c1')
    expect(calls[0].args.p_zone_scope).toBe('gate_tickets')
    expect(calls[1].args).not.toHaveProperty('p_zone_scope')
  })

  it('si falta la RPC con zona, la entrada en calor no registra un ingreso de puerta', async () => {
    const { client, calls } = clientWith([
      { data: null, error: { code: 'PGRST202', message: 'schema cache' } },
    ])
    await expect(
      createSupabaseTicketRepository(client).checkInRegistration(REGISTRATION_ID, 'Calor', 'actor', 'athletes_coaches'),
    ).rejects.toThrow()
    expect(calls).toHaveLength(1)
  })

  it('sin la migración no hay dato de entrada en calor (no rompe la tarjeta)', async () => {
    const { client } = clientWith([
      { data: null, error: { code: 'PGRST202', message: 'schema cache' } },
    ])
    expect(await createSupabaseTicketRepository(client).registrationWarmupAccess(REGISTRATION_ID)).toBeNull()
  })

  it('un rechazo real de la base (PLU16) no se esconde con el reintento', async () => {
    const { client, calls } = clientWith([
      { data: null, error: { code: 'PLU16', message: 'Hoy no compite ni entrena a nadie que compita hoy.' } },
    ])
    await expect(
      createSupabaseTicketRepository(client).checkInRegistration(REGISTRATION_ID, 'C', 'a', 'athletes_coaches'),
    ).rejects.toMatchObject({ status: 409 })
    expect(calls).toHaveLength(1)
  })
})

describe('entrenadores en el pesaje (admin)', () => {
  async function adminApp(athleteRepository) {
    const staff = await buildStaffUser({ email: 'pesaje@plu.test' })
    const app = createApp({
      prisma: createPrismaDouble([staff]),
      supabaseAdmin: null,
      athleteRepository,
      env: { ...process.env, NODE_ENV: 'test' },
    })
    return { server: listen(app), email: staff.email }
  }

  it('guarda la lista de entrenadores y devuelve los vínculos', async () => {
    const setRegistrationCoaches = vi.fn(async () => [
      { registration_id: REGISTRATION_ID, coach_athlete_id: COACH_ATHLETE_ID, coach_name: 'Marco' },
    ])
    const { server, email } = await adminApp({
      findRegistrationWeightClassContext: async () => ({ id: REGISTRATION_ID, event: { id: EVENT_ID } }),
      setRegistrationCoaches,
    })
    try {
      const { cookie } = await loginStaff(server.url, { email })
      const response = await fetch(
        `${server.url}/api/athletes/admin/registrations/${REGISTRATION_ID}/coaches`,
        {
          method: 'PUT',
          headers: authHeaders(cookie),
          body: JSON.stringify({ coachAthleteIds: [COACH_ATHLETE_ID] }),
        },
      )
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.coaches[0].coach_name).toBe('Marco')
      expect(setRegistrationCoaches).toHaveBeenCalledWith(
        REGISTRATION_ID,
        [COACH_ATHLETE_ID],
        'weigh_in',
        expect.any(String),
      )
    } finally {
      await server.close()
    }
  })

  it('rechaza más de 3 entrenadores antes de llegar a la base', async () => {
    const setRegistrationCoaches = vi.fn()
    const { server, email } = await adminApp({ setRegistrationCoaches })
    try {
      const { cookie } = await loginStaff(server.url, { email })
      const response = await fetch(
        `${server.url}/api/athletes/admin/registrations/${REGISTRATION_ID}/coaches`,
        {
          method: 'PUT',
          headers: authHeaders(cookie),
          body: JSON.stringify({
            coachAthleteIds: [1, 2, 3, 4].map((n) => `4444444${n}-4444-4444-8444-444444444444`),
          }),
        },
      )
      expect(response.status).toBe(400)
      expect(setRegistrationCoaches).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('lista vínculos y sugerencias del perfil del evento', async () => {
    const { server, email } = await adminApp({
      listRegistrationCoaches: async () => [{ registration_id: REGISTRATION_ID }],
      listCoachSuggestions: async () => [{ registration_id: REGISTRATION_ID, coach_name: 'Profe' }],
    })
    try {
      const { cookie } = await loginStaff(server.url, { email })
      const response = await fetch(
        `${server.url}/api/athletes/admin/events/${EVENT_ID}/registration-coaches`,
        { headers: authHeaders(cookie) },
      )
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.coaches).toHaveLength(1)
      expect(body.suggestions[0].coach_name).toBe('Profe')
    } finally {
      await server.close()
    }
  })

  it('"sin entrenador" es una lista vacía, y también se guarda', async () => {
    const setRegistrationCoaches = vi.fn(async () => [])
    const { server, email } = await adminApp({
      findRegistrationWeightClassContext: async () => ({ id: REGISTRATION_ID, event: { id: EVENT_ID } }),
      setRegistrationCoaches,
    })
    try {
      const { cookie } = await loginStaff(server.url, { email })
      const response = await fetch(
        `${server.url}/api/athletes/admin/registrations/${REGISTRATION_ID}/coaches`,
        { method: 'PUT', headers: authHeaders(cookie), body: JSON.stringify({ coachAthleteIds: [] }) },
      )
      expect(response.status).toBe(200)
      expect(setRegistrationCoaches).toHaveBeenCalledWith(REGISTRATION_ID, [], 'weigh_in', expect.any(String))
    } finally {
      await server.close()
    }
  })

  it('busca entrenadores en toda la base y dice si están inscriptos (sin DNI ni mail)', async () => {
    const searchEventCoaches = vi.fn(async () => [
      {
        id: COACH_ATHLETE_ID,
        full_name: 'Emanuel Castelli',
        gym: 'Fuerza Sur',
        city: 'CABA',
        coached_count: 12,
        registration_id: 'reg-ema',
        is_coach: true,
        document_id: '30111222',
        email: 'ema@example.test',
      },
    ])
    const { server, email } = await adminApp({ searchEventCoaches })
    try {
      const { cookie } = await loginStaff(server.url, { email })
      const short = await fetch(
        `${server.url}/api/athletes/admin/events/${EVENT_ID}/coach-search?q=em`,
        { headers: authHeaders(cookie) },
      )
      expect((await short.json()).results).toEqual([])
      expect(searchEventCoaches).not.toHaveBeenCalled()

      const response = await fetch(
        `${server.url}/api/athletes/admin/events/${EVENT_ID}/coach-search?q=emma&registrationId=${REGISTRATION_ID}`,
        { headers: authHeaders(cookie) },
      )
      expect(response.status).toBe(200)
      const { results } = await response.json()
      expect(searchEventCoaches).toHaveBeenCalledWith(EVENT_ID, REGISTRATION_ID, 'emma')
      expect(results).toEqual([
        {
          id: COACH_ATHLETE_ID,
          fullName: 'Emanuel Castelli',
          gym: 'Fuerza Sur',
          city: 'CABA',
          coachedCount: 12,
          registrationId: 'reg-ema',
          isCoach: true,
        },
      ])
    } finally {
      await server.close()
    }
  })
})
