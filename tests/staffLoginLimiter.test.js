import express from 'express'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { staffLoginAccountLimiter, staffLoginIpLimiter } from '../server/middleware/rateLimit.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * /acceder prueba el login de staff primero en cada intento, también los de
 * atletas. El día del torneo todos salen por el wifi del estadio: con un solo
 * balde de 20 por IP, veinte atletas dejaban a los coordinadores de Seguridad
 * sin poder entrar. Ahora el cupo chico es por IP + email y el de IP es amplio.
 */

// Los limiters de auth se saltean en NODE_ENV=test; acá se miden de verdad.
afterEach(() => vi.unstubAllEnvs())

function buildApp() {
  const app = express()
  app.use(express.json())
  app.post('/login', staffLoginIpLimiter, staffLoginAccountLimiter, (_req, res) => res.json({ ok: true }))
  return app
}

async function login(url, email) {
  const response = await fetch(`${url}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'x' }),
  })
  return response.status
}

describe('cupo del login de staff detrás del wifi del estadio', () => {
  it('veinte atletas desde la misma IP no le gastan el cupo al coordinador de Seguridad', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('E2E_DISABLE_AUTH_RATE_LIMIT', '')
    const target = listen(buildApp())
    try {
      const athletes = await Promise.all(
        Array.from({ length: 40 }, (_, index) => login(target.url, `atleta${index}@mail.test`)),
      )
      expect(athletes.every((status) => status === 200)).toBe(true)
      expect(await login(target.url, 'coordinacion@plu.test')).toBe(200)
    } finally {
      await target.close()
    }
  })

  it('una misma cuenta sigue frenada a los 20 intentos (mayúsculas incluidas)', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('E2E_DISABLE_AUTH_RATE_LIMIT', '')
    const target = listen(buildApp())
    try {
      const tries = await Promise.all(
        Array.from({ length: 20 }, (_, index) => login(target.url, index % 2 ? 'Clave@Plu.test' : 'clave@plu.test')),
      )
      expect(tries.every((status) => status === 200)).toBe(true)
      expect(await login(target.url, 'clave@plu.test')).toBe(429)
      expect(await login(target.url, 'otra@plu.test')).toBe(200)
    } finally {
      await target.close()
    }
  })
})
