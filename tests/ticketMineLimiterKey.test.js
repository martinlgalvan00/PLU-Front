import { describe, expect, it } from 'vitest'
import { ticketAccountOrClientKey, ticketMineLimitFor } from '../server/middleware/rateLimit.js'

// Pedido mínimo: lo que leen clientKey y el keyGenerator.
function fakeRequest({ ip = '200.10.10.10', lookup } = {}) {
  const headers = { 'x-vercel-forwarded-for': ip }
  return {
    ip,
    get: (name) => headers[name.toLowerCase()],
    ...(lookup ? { ticketAccountLookup: lookup } : {}),
  }
}

describe('Mis entradas: el límite cuenta por cuenta cuando hay sesión', () => {
  it('dos personas detrás del mismo wifi tienen baldes distintos', async () => {
    const ana = fakeRequest({ lookup: Promise.resolve({ kind: 'athlete', id: 'a-1' }) })
    const beto = fakeRequest({ lookup: Promise.resolve({ kind: 'athlete', id: 'a-2' }) })

    const [anaKey, betoKey] = await Promise.all([ticketAccountOrClientKey(ana), ticketAccountOrClientKey(beto)])

    expect(anaKey).toBe('account:athlete:a-1')
    expect(betoKey).toBe('account:athlete:a-2')
    expect(ticketMineLimitFor(ana)).toBe(60)
  })

  it('staff y atleta con el mismo id no comparten balde', async () => {
    const staff = await ticketAccountOrClientKey(fakeRequest({ lookup: Promise.resolve({ kind: 'staff', id: 'x' }) }))
    const athlete = await ticketAccountOrClientKey(fakeRequest({ lookup: Promise.resolve({ kind: 'athlete', id: 'x' }) }))
    expect(staff).not.toBe(athlete)
  })

  it('sin sesión cuenta por IP, con el balde más amplio', async () => {
    const anonymous = fakeRequest({ lookup: Promise.resolve(null) })
    const key = await ticketAccountOrClientKey(anonymous)

    expect(key).not.toMatch(/^account:/)
    expect(key).toBe(await ticketAccountOrClientKey(fakeRequest()))
    expect(ticketMineLimitFor(anonymous)).toBe(150)
  })

  it('si la lectura de la cuenta falla, cae a la IP y no rompe el pedido', async () => {
    const failing = Promise.reject(new Error('supabase caído'))
    failing.catch(() => {})
    const req = fakeRequest({ lookup: failing })

    await expect(ticketAccountOrClientKey(req)).resolves.not.toMatch(/^account:/)
    expect(ticketMineLimitFor(req)).toBe(150)
  })

  it('una cookie inventada no da cupo nuevo: sin cuenta verificada la clave es la IP', async () => {
    const forged = [1, 2, 3].map(() => fakeRequest({ lookup: Promise.resolve(null) }))
    const keys = await Promise.all(forged.map(ticketAccountOrClientKey))
    expect(new Set(keys).size).toBe(1)
  })
})
