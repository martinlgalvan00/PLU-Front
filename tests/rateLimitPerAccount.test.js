import express from 'express'
import { describe, expect, it } from 'vitest'
import { doorCodeLookupLimiter } from '../server/middleware/rateLimit.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * El día del evento todos los puestos salen por el NAT del wifi del estadio.
 * Los topes de la puerta cuentan por cuenta de staff (`req.auth`, que deja el
 * guard), no por IP: un guardia que agota su cupo no deja sin búsquedas al
 * resto de la puerta. Sin sesión, el tope sigue cayendo a la IP.
 */
function buildApp() {
  const app = express()
  app.use((req, _res, next) => {
    const staffId = req.get('x-test-staff')
    if (staffId) req.auth = { user: { id: staffId } }
    next()
  })
  app.post('/lookup', doorCodeLookupLimiter, (_req, res) => res.json({ ok: true }))
  return app
}

async function hit(url, staffId) {
  const response = await fetch(`${url}/lookup`, {
    method: 'POST',
    headers: staffId ? { 'x-test-staff': staffId } : {},
  })
  return response.status
}

describe('topes de la puerta por cuenta', () => {
  it('agotar el cupo de un guardia no frena a otro detrás de la misma IP', async () => {
    const target = listen(buildApp())
    try {
      const first = await Promise.all(Array.from({ length: 90 }, () => hit(target.url, 'usr-guardia-a')))
      expect(first.every((status) => status === 200)).toBe(true)

      expect(await hit(target.url, 'usr-guardia-a')).toBe(429)
      expect(await hit(target.url, 'usr-guardia-b')).toBe(200)
    } finally {
      await target.close()
    }
  })

  it('sin sesión cuenta por IP: las cuentas no se suman a ese balde', async () => {
    const target = listen(buildApp())
    try {
      const anonymous = await Promise.all(Array.from({ length: 90 }, () => hit(target.url)))
      expect(anonymous.every((status) => status === 200)).toBe(true)

      expect(await hit(target.url)).toBe(429)
      expect(await hit(target.url, 'usr-guardia-c')).toBe(200)
    } finally {
      await target.close()
    }
  })
})
