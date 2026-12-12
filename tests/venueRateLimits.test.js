import express from 'express'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  athleteAuthAccountLimiter,
  athleteAuthLimiter,
  ticketOrderLookupBucket,
} from '../server/middleware/rateLimit.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * El día del torneo el público sale por el wifi de la sede: una sola IP. Con
 * 40 logins de atleta por IP y 15 aperturas del link del mail por IP (y el
 * bloqueo que escala), un pico dejaba a toda la sede sin login ni QR.
 */

afterEach(() => vi.unstubAllEnvs())

function measureForReal() {
  // Los limiters de auth se saltean en NODE_ENV=test; acá se miden de verdad.
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('E2E_DISABLE_AUTH_RATE_LIMIT', '')
}

function loginApp() {
  const app = express()
  app.use(express.json())
  app.post('/login', athleteAuthLimiter, athleteAuthAccountLimiter, (_req, res) => res.json({ ok: true }))
  return app
}

function lookupApp() {
  const app = express()
  app.get('/orders/lookup', ticketOrderLookupBucket, (_req, res) => res.json({ ok: true }))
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

describe('login de atleta detrás del wifi de la sede', () => {
  it('cien personas distintas desde la misma IP entran (antes cortaba en 40)', async () => {
    measureForReal()
    const target = listen(loginApp())
    try {
      const statuses = await Promise.all(
        Array.from({ length: 100 }, (_, index) => login(target.url, `publico${index}@mail.test`)),
      )
      expect(statuses.every((status) => status === 200)).toBe(true)
    } finally {
      await target.close()
    }
  })

  it('una misma cuenta sigue frenada a los 20 intentos', async () => {
    measureForReal()
    const target = listen(loginApp())
    try {
      const tries = await Promise.all(Array.from({ length: 20 }, () => login(target.url, 'misma@mail.test')))
      expect(tries.every((status) => status === 200)).toBe(true)
      expect(await login(target.url, 'Misma@Mail.test')).toBe(429)
      expect(await login(target.url, 'otra@mail.test')).toBe(200)
    } finally {
      await target.close()
    }
  })
})

describe('abrir la entrada desde el link del mail', () => {
  it('el link firmado (k) no comparte el cupo chico: 60 aperturas desde la sede pasan', async () => {
    measureForReal()
    const target = listen(lookupApp())
    try {
      const statuses = await Promise.all(
        Array.from({ length: 60 }, (_, index) =>
          fetch(`${target.url}/orders/lookup?reference=TORD-${index}&k=firma${index}`).then((r) => r.status),
        ),
      )
      expect(statuses.every((status) => status === 200)).toBe(true)
    } finally {
      await target.close()
    }
  })

  it('la búsqueda con referencia + mail sigue en el balde chico de 15', async () => {
    measureForReal()
    const target = listen(lookupApp())
    try {
      const statuses = []
      for (let index = 0; index < 16; index += 1) {
        const response = await fetch(
          `${target.url}/orders/lookup?reference=TORD-${index}&email=a${index}@mail.test`,
        )
        statuses.push(response.status)
      }
      expect(statuses.slice(0, 15).every((status) => status === 200)).toBe(true)
      expect(statuses[15]).toBe(429)
    } finally {
      await target.close()
    }
  })
})
