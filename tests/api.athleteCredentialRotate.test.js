import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

const ATHLETE_ID = '11111111-1111-4111-8111-111111111111'
const NEW_TOKEN = '22222222-2222-4222-8222-222222222222'
const ENV = {
  AUTH_SECRET: 'test-secret-credential-rotate-plu',
  APP_URL: 'https://www.powerliftingunited.ar',
}

const mutationHeaders = {
  Origin: 'http://localhost:5173',
  'Content-Type': 'application/json',
  'X-PLU-Request': 'browser',
}

function supabaseWithAthleteSession() {
  return {
    from: vi.fn((table) => {
      if (table === 'athlete_sessions') {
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
      }
      throw new Error(`Tabla inesperada: ${table}`)
    }),
  }
}

describe('POST /api/athletes/me/credential/rotate', () => {
  it('rota la credencial del atleta de la sesión, como acción del atleta', async () => {
    const rotateAthleteCredentialToken = vi.fn().mockResolvedValue({
      athlete: { id: ATHLETE_ID, full_name: 'Ana', credential_token: NEW_TOKEN },
    })
    // El código dictado rota con el QR (trigger de 20280112100000).
    const getAthleteGateCode = vi.fn().mockResolvedValue('KPR-7XM')
    const target = listen(
      createApp({
        env: ENV,
        supabaseAdmin: supabaseWithAthleteSession(),
        athleteRepository: { rotateAthleteCredentialToken, getAthleteGateCode },
      }),
    )
    try {
      const response = await fetch(`${target.url}/api/athletes/me/credential/rotate`, {
        method: 'POST',
        headers: { ...mutationHeaders, Cookie: 'plu_athlete_session=test-session-token' },
        body: '{}',
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('private, no-store')
      expect(await response.json()).toEqual({ credentialToken: NEW_TOKEN, gateCode: 'KPR-7XM' })
      expect(rotateAthleteCredentialToken).toHaveBeenCalledWith(
        ATHLETE_ID,
        `athlete:${ATHLETE_ID}`,
        'athlete',
      )
    } finally {
      await target.close()
    }
  })

  it('sin sesión de atleta no rota nada', async () => {
    const rotateAthleteCredentialToken = vi.fn()
    const target = listen(
      createApp({
        env: ENV,
        supabaseAdmin: supabaseWithAthleteSession(),
        athleteRepository: { rotateAthleteCredentialToken },
      }),
    )
    try {
      const response = await fetch(`${target.url}/api/athletes/me/credential/rotate`, {
        method: 'POST',
        headers: mutationHeaders,
        body: '{}',
      })
      expect(response.status).toBe(401)
      expect(rotateAthleteCredentialToken).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })
})

describe('GET /api/athletes/me/door-code', () => {
  it('devuelve el XXX-XXX sólo al titular de la sesión, sin caché', async () => {
    const getAthleteGateCode = vi.fn().mockResolvedValue('KPR-7XM')
    const target = listen(
      createApp({
        env: ENV,
        supabaseAdmin: supabaseWithAthleteSession(),
        athleteRepository: { getAthleteGateCode },
      }),
    )
    try {
      const response = await fetch(`${target.url}/api/athletes/me/door-code`, {
        headers: { Cookie: 'plu_athlete_session=test-session-token' },
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('private, no-store')
      expect(await response.json()).toEqual({ gateCode: 'KPR-7XM' })
      expect(getAthleteGateCode).toHaveBeenCalledWith(ATHLETE_ID)
    } finally {
      await target.close()
    }
  })

  it('sin sesión de atleta no lo revela', async () => {
    const getAthleteGateCode = vi.fn()
    const target = listen(
      createApp({
        env: ENV,
        supabaseAdmin: supabaseWithAthleteSession(),
        athleteRepository: { getAthleteGateCode },
      }),
    )
    try {
      const response = await fetch(`${target.url}/api/athletes/me/door-code`)
      expect(response.status).toBe(401)
      expect(getAthleteGateCode).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('sin la migración aplicada responde null, no un error', async () => {
    const target = listen(
      createApp({
        env: ENV,
        supabaseAdmin: supabaseWithAthleteSession(),
        athleteRepository: { getAthleteGateCode: vi.fn().mockResolvedValue(null) },
      }),
    )
    try {
      const response = await fetch(`${target.url}/api/athletes/me/door-code`, {
        headers: { Cookie: 'plu_athlete_session=test-session-token' },
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ gateCode: null })
    } finally {
      await target.close()
    }
  })
})
