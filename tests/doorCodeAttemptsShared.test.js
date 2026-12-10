import { describe, expect, it } from 'vitest'
import { createDoorCodeAttemptGuard } from '../server/lib/doorCodeAttempts.js'
import { createStationDniGuard } from '../server/modules/checkin/stationDniLookup.js'
import { staffLoginIpKey } from '../server/middleware/rateLimit.js'

/*
 * Los frenos de la puerta (código XXX-XXX, número de socio, DNI) vivían en un
 * Map por instancia: en Vercel cada lambda contaba aparte y el tope real era
 * tope × instancias. Acá dos guards con el mismo cliente simulan dos lambdas
 * sobre la misma base (consume_rate_limit en memoria).
 */

/** consume_rate_limit / release_rate_limit mínimos, en memoria. */
function sharedDb() {
  const buckets = new Map()
  const calls = []
  const client = {
    rpc: async (fn, args) => {
      calls.push({ fn, key: args.p_key })
      if (fn === 'release_rate_limit') {
        buckets.delete(args.p_key)
        return { data: null, error: null }
      }
      const hits = (buckets.get(args.p_key) ?? 0) + args.p_cost
      buckets.set(args.p_key, hits)
      return {
        data: { allowed: hits <= args.p_limit, hits, retryAfterSeconds: args.p_window_seconds, resetAt: null },
        error: null,
      }
    },
  }
  return { client, calls }
}

const env = { NODE_ENV: 'test' }

describe('freno de código compartido entre instancias', () => {
  it('12 fallos repartidos en dos lambdas traban la cuenta (antes hacían falta 24)', async () => {
    const { client } = sharedDb()
    const a = createDoorCodeAttemptGuard({ name: 'door-code', getClient: () => client, env })
    const b = createDoorCodeAttemptGuard({ name: 'door-code', getClient: () => client, env })
    for (let index = 0; index < 11; index += 1) {
      const guard = index % 2 ? b : a
      expect((await guard.record('puesto-1', false)).ok).toBe(true)
    }
    // Ninguna llegó a 12 local; la suma sí.
    expect(a.check('puesto-1').ok).toBe(true)
    const twelfth = await b.record('puesto-1', false)
    expect(twelfth.ok).toBe(false)
    expect(b.check('puesto-1').ok).toBe(false)
    // La otra lambda se entera en su siguiente fallo, sin otra tanda de 12.
    expect((await a.record('puesto-1', false)).ok).toBe(false)
    expect(a.check('puesto-1').ok).toBe(false)
  })

  it('cada cuenta tiene su balde: los fallos de un puesto no traban a otro', async () => {
    const { client } = sharedDb()
    const guard = createDoorCodeAttemptGuard({ name: 'door-code', getClient: () => client, env })
    for (let index = 0; index < 12; index += 1) await guard.record('puesto-1', false)
    expect(guard.check('puesto-1').ok).toBe(false)
    expect(guard.check('puesto-2').ok).toBe(true)
  })

  it('un acierto no va a la base ni perdona fallos', async () => {
    const { client, calls } = sharedDb()
    const guard = createDoorCodeAttemptGuard({ name: 'door-code', getClient: () => client, env })
    await guard.record('puesto-1', true)
    expect(calls).toHaveLength(0)
    await guard.record('puesto-1', false)
    expect(calls).toHaveLength(1)
    expect(calls[0].key).toBe('door-guard:door-code:puesto-1')
  })

  it('si la base no responde sigue el freno local: no traba la puerta ni da 500', async () => {
    const broken = { rpc: async () => ({ data: null, error: { message: 'timeout' } }) }
    const guard = createDoorCodeAttemptGuard({ name: 'door-code', getClient: () => broken, env })
    for (let index = 0; index < 11; index += 1) {
      expect((await guard.record('puesto-1', false)).ok).toBe(true)
    }
    expect((await guard.record('puesto-1', false)).ok).toBe(false)
  })

  it('sin nombre queda como siempre, sólo en memoria', async () => {
    const guard = createDoorCodeAttemptGuard({ maxFailures: 2 })
    await guard.record('k', false)
    expect(guard.check('k').ok).toBe(true)
    await guard.record('k', false)
    expect(guard.check('k').ok).toBe(false)
  })
})

describe('freno de DNI compartido', () => {
  it('8 DNI sin coincidencia entre dos lambdas traban la búsqueda', async () => {
    const { client } = sharedDb()
    const a = createStationDniGuard({ shared: true, getClient: () => client, env })
    const b = createStationDniGuard({ shared: true, getClient: () => client, env })
    for (let index = 0; index < 8; index += 1) await (index % 2 ? b : a).record('puesto-1', false)
    expect(b.check('puesto-1').ok).toBe(false)
    await a.record('puesto-1', false)
    expect(a.check('puesto-1').ok).toBe(false)
  })
})

describe('login de la puerta: balde por IP propio', () => {
  const req = (body) => ({ body, ip: '200.1.2.3', get: () => '' })

  it('con eventSlug cuenta aparte de los logins de /acceder de la misma IP', () => {
    const door = staffLoginIpKey(req({ email: 'g@plu.test', eventSlug: 'pitbull-classic-2026' }))
    const athlete = staffLoginIpKey(req({ email: 'atleta@x.test' }))
    expect(door).not.toBe(athlete)
    expect(door.endsWith('|puerta')).toBe(true)
  })

  it('todas las puertas de la sede comparten su balde (sigue siendo por IP)', () => {
    expect(staffLoginIpKey(req({ email: 'a@plu.test', eventSlug: 'x' }))).toBe(
      staffLoginIpKey(req({ email: 'b@plu.test', eventSlug: 'y' })),
    )
  })
})
