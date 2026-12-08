import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

// "¿Quién es tu entrenador/a?" desde el aviso de Mi cuenta (20271204100000):
// el atleta responde sólo eso, sin reenviar el perfil.

const ENV = { AUTH_SECRET: 'test-secret-coach-question-plu', APP_URL: 'http://localhost:5173' }
const ATHLETE_ID = '11111111-1111-4111-8111-111111111111'
const COACH_ID = '22222222-2222-4222-8222-222222222222'

const athleteHeaders = {
  Origin: 'http://localhost:5173',
  'Content-Type': 'application/json',
  'X-PLU-Request': 'browser',
  Cookie: 'plu_athlete_session=test-session-token',
}

function supabaseForAthlete() {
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

function appWith(athleteRepository) {
  return listen(createApp({ env: ENV, supabaseAdmin: supabaseForAthlete(), athleteRepository }))
}

describe('PUT /api/athletes/me/coach', () => {
  it('guarda una persona de la base, texto libre o "me entreno solo/a"', async () => {
    const setCoach = vi.fn(async (_athleteId, coach) => ({
      coach_athlete_id: coach.athleteId ?? null,
      coach_name: coach.athleteId ? 'Emanuel Castelli' : (coach.name ?? null),
      coach_self_coached: Boolean(coach.selfCoached),
      coach_answered_at: '2026-12-03T15:00:00.000Z',
    }))
    const target = appWith({ setCoach })
    try {
      const linked = await fetch(`${target.url}/api/athletes/me/coach`, {
        method: 'PUT',
        headers: athleteHeaders,
        body: JSON.stringify({ athleteId: COACH_ID, name: 'Emma' }),
      })
      expect(linked.status).toBe(200)
      expect((await linked.json()).coach.coach_name).toBe('Emanuel Castelli')
      expect(setCoach).toHaveBeenLastCalledWith(ATHLETE_ID, { athleteId: COACH_ID, name: 'Emma' })

      const self = await fetch(`${target.url}/api/athletes/me/coach`, {
        method: 'PUT',
        headers: athleteHeaders,
        body: JSON.stringify({ selfCoached: true }),
      })
      expect(self.status).toBe(200)
      expect((await self.json()).coach.coach_self_coached).toBe(true)
    } finally {
      await target.close()
    }
  })

  it('no acepta "solo/a" y un entrenador a la vez', async () => {
    const setCoach = vi.fn()
    const target = appWith({ setCoach })
    try {
      const response = await fetch(`${target.url}/api/athletes/me/coach`, {
        method: 'PUT',
        headers: athleteHeaders,
        body: JSON.stringify({ athleteId: COACH_ID, selfCoached: true }),
      })
      expect(response.status).toBe(400)
      expect(setCoach).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('sin sesión de atleta no guarda nada', async () => {
    const setCoach = vi.fn()
    const target = appWith({ setCoach })
    try {
      const { Cookie: _cookie, ...anonymous } = athleteHeaders
      const response = await fetch(`${target.url}/api/athletes/me/coach`, {
        method: 'PUT',
        headers: anonymous,
        body: JSON.stringify({ name: 'Profe' }),
      })
      expect(response.status).toBe(401)
      expect(setCoach).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('el buscador del perfil devuelve a cuántos entrena cada uno', async () => {
    const searchCoaches = vi.fn(async () => [
      { id: COACH_ID, full_name: 'Emanuel Castelli', gym: null, city: 'CABA', coached_count: 7 },
    ])
    const target = appWith({ searchCoaches })
    try {
      const response = await fetch(`${target.url}/api/athletes/me/coach-search?q=emma`, {
        headers: athleteHeaders,
      })
      const { results } = await response.json()
      expect(results).toEqual([
        { id: COACH_ID, fullName: 'Emanuel Castelli', gym: null, city: 'CABA', coachedCount: 7 },
      ])
    } finally {
      await target.close()
    }
  })
})

describe('PATCH /api/athletes/me con entrenador', () => {
  const PROFILE = {
    email: 'atleta@example.test',
    phone: '1122334455',
    city: 'CABA',
    province: 'Buenos Aires',
    division: 'Open',
    category: 'Raw',
    estimatedWeight: 90,
  }

  it('si la base rechaza el entrenador, no guarda el resto del perfil', async () => {
    const { HttpError } = await import('../server/lib/errors.js')
    const setCoach = vi.fn().mockRejectedValue(new HttpError(400, 'No podés elegirte a vos.'))
    const update = vi.fn().mockResolvedValue({ id: ATHLETE_ID })
    const target = appWith({ setCoach, update })
    try {
      const response = await fetch(`${target.url}/api/athletes/me`, {
        method: 'PATCH',
        headers: athleteHeaders,
        body: JSON.stringify({ ...PROFILE, coach: { athleteId: ATHLETE_ID } }),
      })
      expect(response.status).toBe(400)
      expect(setCoach).toHaveBeenCalledTimes(1)
      expect(update).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('con un entrenador válido guarda los dos y devuelve la respuesta', async () => {
    const setCoach = vi.fn().mockResolvedValue({
      coach_athlete_id: COACH_ID,
      coach_name: 'Emanuel Castelli',
      coach_self_coached: false,
      coach_answered_at: '2026-12-03T15:00:00.000Z',
    })
    const update = vi.fn().mockResolvedValue({ id: ATHLETE_ID })
    const target = appWith({ setCoach, update })
    try {
      const response = await fetch(`${target.url}/api/athletes/me`, {
        method: 'PATCH',
        headers: athleteHeaders,
        body: JSON.stringify({ ...PROFILE, coach: { athleteId: COACH_ID } }),
      })
      expect(response.status).toBe(200)
      expect(update).toHaveBeenCalledTimes(1)
      expect((await response.json()).athlete.coach_name).toBe('Emanuel Castelli')
    } finally {
      await target.close()
    }
  })

  it('"Soy entrenador/a" se guarda aparte y vuelve en el atleta', async () => {
    const setIsCoach = vi.fn().mockResolvedValue(true)
    const update = vi.fn().mockResolvedValue({ id: ATHLETE_ID })
    const target = appWith({ setIsCoach, update })
    try {
      const response = await fetch(`${target.url}/api/athletes/me`, {
        method: 'PATCH',
        headers: athleteHeaders,
        body: JSON.stringify({ ...PROFILE, isCoach: true }),
      })
      expect(response.status).toBe(200)
      expect(setIsCoach).toHaveBeenCalledWith(ATHLETE_ID, true)
      expect((await response.json()).athlete.is_coach).toBe(true)
    } finally {
      await target.close()
    }
  })

  it('sin isCoach en el cuerpo no lo toca (un cliente viejo no lo apaga)', async () => {
    const setIsCoach = vi.fn()
    const update = vi.fn().mockResolvedValue({ id: ATHLETE_ID })
    const target = appWith({ setIsCoach, update })
    try {
      const response = await fetch(`${target.url}/api/athletes/me`, {
        method: 'PATCH',
        headers: athleteHeaders,
        body: JSON.stringify(PROFILE),
      })
      expect(response.status).toBe(200)
      expect(setIsCoach).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('rechaza un isCoach que no es booleano', async () => {
    const setIsCoach = vi.fn()
    const update = vi.fn().mockResolvedValue({ id: ATHLETE_ID })
    const target = appWith({ setIsCoach, update })
    try {
      const response = await fetch(`${target.url}/api/athletes/me`, {
        method: 'PATCH',
        headers: athleteHeaders,
        body: JSON.stringify({ ...PROFILE, isCoach: 'si' }),
      })
      expect(response.status).toBe(400)
      expect(setIsCoach).not.toHaveBeenCalled()
      expect(update).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })
})
