import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * Torneos que piden "¿Quién es tu entrenador/a?" al inscribirse (p. ej. Virtus,
 * `events.registration_asks_coach`, 20271204100000). Sin respuesta no se crea
 * la orden; la respuesta que viaja con la inscripción se guarda en el perfil
 * (declarado: no habilita accesos, se valida en el pesaje).
 */

const ATHLETE_ID = '11111111-1111-4111-8111-111111111111'
const COACH_ID = '22222222-2222-4222-8222-222222222222'
let ipCounter = 0

function headers() {
  ipCounter += 1
  return {
    Origin: 'http://localhost:5173',
    'Content-Type': 'application/json',
    'X-PLU-Request': 'browser',
    'x-vercel-forwarded-for': `10.77.0.${ipCounter}`,
    Cookie: 'plu_athlete_session=test-session-token',
  }
}

function authenticatedSupabase() {
  return {
    from: vi.fn((table) => {
      if (table !== 'athlete_sessions') throw new Error(`Tabla inesperada: ${table}`)
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                id: 'session-1',
                athlete_id: ATHLETE_ID,
                expires_at: '2099-01-01T00:00:00Z',
                revoked_at: null,
              },
              error: null,
            }),
          }),
        }),
        update: () => ({ eq: () => ({}) }),
      }
    }),
  }
}

function buildApp({ asksCoach, savedAnswer = null }) {
  const createRegistration = vi.fn().mockResolvedValue({ order: { id: 'order-registration' } })
  const setCoach = vi.fn().mockResolvedValue({ coach_answered_at: '2026-12-03T12:00:00Z' })
  const app = createApp({
    env: { PAID_CHECKOUT_ENABLED: 'true' },
    supabaseAdmin: authenticatedSupabase(),
    registrationAccessRepository: {
      findActiveGate: vi.fn().mockResolvedValue(null),
      recordUse: vi.fn(),
    },
    platformSettingsRepository: { get: vi.fn().mockResolvedValue({}) },
    athleteRepository: {
      findContact: vi.fn().mockResolvedValue({ email_verified_at: '2026-08-01T00:00:00Z' }),
      findDocumentPack: vi.fn().mockResolvedValue({
        birthDate: '1995-01-01',
        documentsGrandfathered: false,
        documents: [{ kind: 'dni_front' }, { kind: 'dni_back' }, { kind: 'medical_certificate' }],
        unavailable: false,
      }),
      findCompetitionProfile: vi.fn().mockResolvedValue({
        full_name: 'Atleta de Prueba',
        birth_date: '1995-01-01',
        sex: 'Masculino',
        gym: 'Test Gym',
        phone: '1122334455',
        country: 'Argentina',
        province: 'Buenos Aires',
        division: 'Open',
        category: 'Raw',
        estimated_weight: 90,
      }),
      findEventPricing: vi.fn().mockResolvedValue({
        slug: 'virtus-open-2027',
        price: 85000,
        manual_price: 75000,
      }),
      discountCodeManualEligibility: vi.fn().mockResolvedValue(false),
      discountCodeChannelPolicy: vi
        .fn()
        .mockResolvedValue({ found: false, manualChannels: [], mercadoPagoEnabled: true }),
      eventAsksCoach: vi.fn().mockResolvedValue(asksCoach),
      findCoachAnswer: vi.fn().mockResolvedValue(savedAnswer),
      setCoach,
      createRegistration,
    },
  })
  return { target: listen(app), createRegistration, setCoach }
}

function register(target, extra = {}) {
  return fetch(`${target.url}/api/athletes/me/registrations`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      eventSlug: 'virtus-open-2027',
      division: 'Open',
      category: 'Raw',
      modalities: ['full_power'],
      bodyweightKg: 90,
      declaredWeightClass: '90',
      competitionBestTotalKg: 500,
      paymentMethod: 'mercado_pago',
      idempotencyKey: crypto.randomUUID(),
      ...extra,
    }),
  })
}

describe('inscripción a un torneo que pide el entrenador', () => {
  it('sin respuesta (ni ahora ni en el perfil) no crea la orden', async () => {
    const { target, createRegistration, setCoach } = buildApp({ asksCoach: true })
    try {
      const response = await register(target)
      expect(response.status).toBe(422)
      expect(await response.json()).toMatchObject({ code: 'COACH_REQUIRED' })
      expect(createRegistration).not.toHaveBeenCalled()
      expect(setCoach).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('un nombre de una letra no cuenta como respuesta', async () => {
    const { target, createRegistration } = buildApp({ asksCoach: true })
    try {
      const response = await register(target, { coach: { name: 'P' } })
      expect(response.status).toBe(422)
      expect(createRegistration).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('con la respuesta en el pedido la guarda en el perfil y sigue', async () => {
    const { target, createRegistration, setCoach } = buildApp({ asksCoach: true })
    try {
      const response = await register(target, {
        coach: { athleteId: COACH_ID, name: 'Emanuel Castelli' },
      })
      expect(response.status).toBe(201)
      expect(setCoach).toHaveBeenCalledWith(ATHLETE_ID, {
        athleteId: COACH_ID,
        name: 'Emanuel Castelli',
        selfCoached: false,
      })
      expect(createRegistration).toHaveBeenCalledTimes(1)
    } finally {
      await target.close()
    }
  })

  it('"me entreno solo/a" también es una respuesta', async () => {
    const { target, createRegistration, setCoach } = buildApp({ asksCoach: true })
    try {
      const response = await register(target, { coach: { selfCoached: true } })
      expect(response.status).toBe(201)
      expect(setCoach).toHaveBeenCalledWith(ATHLETE_ID, {
        athleteId: null,
        name: null,
        selfCoached: true,
      })
      expect(createRegistration).toHaveBeenCalledTimes(1)
    } finally {
      await target.close()
    }
  })

  it('alcanza con lo que ya respondió antes en el perfil', async () => {
    const { target, createRegistration, setCoach } = buildApp({
      asksCoach: true,
      savedAnswer: {
        coach_athlete_id: null,
        coach_name: 'Marta Díaz',
        coach_self_coached: false,
        coach_answered_at: '2026-11-20T10:00:00Z',
      },
    })
    try {
      const response = await register(target)
      expect(response.status).toBe(201)
      expect(setCoach).not.toHaveBeenCalled()
      expect(createRegistration).toHaveBeenCalledTimes(1)
    } finally {
      await target.close()
    }
  })

  it('un torneo que no lo pide no pregunta ni guarda nada', async () => {
    const { target, createRegistration, setCoach } = buildApp({ asksCoach: false })
    try {
      const response = await register(target, { coach: { name: 'Marta Díaz' } })
      expect(response.status).toBe(201)
      expect(setCoach).not.toHaveBeenCalled()
      expect(createRegistration).toHaveBeenCalledTimes(1)
    } finally {
      await target.close()
    }
  })
})
