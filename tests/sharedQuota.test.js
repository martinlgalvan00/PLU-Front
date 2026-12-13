import { describe, expect, it } from 'vitest'
import { createSharedQuota } from '../server/lib/defense/sharedQuota.js'

/*
 * Cupo de la lista de respaldo de la puerta (auditoría 13/12): el tope de seis
 * bajadas se chequeaba en memoria y se contaba después de entregar, así que
 * pedidos simultáneos pasaban todos y cada lambda entregaba una de más. Acá
 * dos cupos con el mismo cliente simulan dos lambdas sobre la misma base.
 */

const WINDOW_MS = 10 * 60_000
const env = { NODE_ENV: 'test' }

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

/**
 * consume_rate_limit y rate_limit_buckets mínimos, en memoria. El RPC espera
 * un turno antes de tocar la fila para que los pedidos se intercalen como en
 * la red; el upsert en sí es atómico, como en Postgres.
 */
function sharedDb({ clock = () => Date.now() } = {}) {
  const rows = new Map()
  const client = {
    rpc: async (fn, args) => {
      await tick()
      if (fn !== 'consume_rate_limit') return { data: null, error: { message: `rpc ${fn}` } }
      const at = clock()
      let row = rows.get(args.p_key)
      if (!row || Date.parse(row.window_started_at) + args.p_window_seconds * 1000 <= at) {
        row = { hits: 0, window_started_at: new Date(at).toISOString(), blocked_until: null }
        rows.set(args.p_key, row)
      }
      row.hits += args.p_cost
      const resetAt = new Date(
        Date.parse(row.window_started_at) + args.p_window_seconds * 1000,
      ).toISOString()
      if (row.blocked_until && Date.parse(row.blocked_until) > at) {
        return { data: { allowed: false, hits: row.hits, retryAfterSeconds: 60 }, error: null }
      }
      if (row.hits > args.p_limit) {
        row.blocked_until = new Date(at + args.p_window_seconds * 1000).toISOString()
        return {
          data: { allowed: false, hits: row.hits, retryAfterSeconds: args.p_window_seconds },
          error: null,
        }
      }
      return { data: { allowed: true, hits: row.hits, resetAt }, error: null }
    },
    from: (table) => {
      expect(table).toBe('rate_limit_buckets')
      const filters = {}
      let patch = null
      const builder = {
        select: () => builder,
        update: (values) => {
          patch = values
          return builder
        },
        eq: (column, value) => {
          filters[column] = value
          return builder
        },
        maybeSingle: async () => {
          await tick()
          const row = rows.get(filters.bucket_key)
          return {
            data: row ? { hits: row.hits, window_started_at: row.window_started_at } : null,
            error: null,
          }
        },
        then: (resolve) => {
          // update(...).eq(...).select(): compare-and-set sobre hits y ventana.
          const row = rows.get(filters.bucket_key)
          const matches =
            row && row.hits === filters.hits && row.window_started_at === filters.window_started_at
          if (matches && patch) Object.assign(row, patch)
          return Promise.resolve({
            data: matches ? [{ bucket_key: filters.bucket_key }] : [],
            error: null,
          }).then(resolve)
        },
      }
      return builder
    },
  }
  return { client, rows }
}

function quota(client, extra = {}) {
  return createSharedQuota({
    name: 'door-list-test',
    max: 6,
    windowMs: WINDOW_MS,
    getClient: () => client,
    env,
    ...extra,
  })
}

describe('cupo compartido con reserva previa', () => {
  it('pedidos simultáneos de la misma cuenta en una sola instancia: exactamente seis', async () => {
    const local = createSharedQuota({ name: 'door-list-test', max: 6, windowMs: WINDOW_MS, env })
    const results = await Promise.all(Array.from({ length: 10 }, () => local.reserve('puesto-1')))
    expect(results.filter((result) => result.ok)).toHaveLength(6)
  })

  it('dos lambdas en ráfaga sobre la misma base: seis entre las dos, no seis cada una', async () => {
    const { client } = sharedDb()
    const a = quota(client)
    const b = quota(client)
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, index) => (index % 2 ? b : a).reserve('puesto-1')),
    )
    expect(results.filter((result) => result.ok)).toHaveLength(6)
    // La que quedó afuera se entera sin otra ida a la base.
    expect((await a.reserve('puesto-1')).ok).toBe(false)
    expect((await b.reserve('puesto-1')).ok).toBe(false)
  })

  it('una entrega que falla devuelve su lugar, también en la base', async () => {
    const { client, rows } = sharedDb()
    const a = quota(client)
    const b = quota(client)
    const failed = await a.reserve('puesto-1')
    expect(failed.ok).toBe(true)
    await failed.release()
    await failed.release()
    expect(rows.get('door-list-test:puesto-1').hits).toBe(0)
    for (let index = 0; index < 6; index += 1) {
      expect((await (index % 2 ? b : a).reserve('puesto-1')).ok).toBe(true)
    }
    expect((await b.reserve('puesto-1')).ok).toBe(false)
  })

  it('no devuelve en una ventana nueva un lugar de la anterior', async () => {
    let clock = Date.parse('2099-12-06T13:00:00Z')
    const { client, rows } = sharedDb({ clock: () => clock })
    const a = quota(client, { now: () => clock })
    const old = await a.reserve('puesto-1')
    clock += WINDOW_MS + 1
    const fresh = await a.reserve('puesto-1')
    expect(fresh.ok).toBe(true)
    await old.release()
    expect(rows.get('door-list-test:puesto-1').hits).toBe(1)
  })

  it('cada cuenta tiene su cupo', async () => {
    const { client } = sharedDb()
    const a = quota(client)
    for (let index = 0; index < 6; index += 1) await a.reserve('puesto-1')
    expect((await a.reserve('puesto-1')).ok).toBe(false)
    expect((await a.reserve('puesto-2')).ok).toBe(true)
  })

  it('si la base no responde sigue el cupo local: ni 500 ni puerta trabada', async () => {
    const broken = { rpc: async () => ({ data: null, error: { message: 'timeout' } }) }
    const a = quota(broken)
    const results = await Promise.all(Array.from({ length: 8 }, () => a.reserve('puesto-1')))
    expect(results.filter((result) => result.ok)).toHaveLength(6)
    await results[0].release()
    expect((await a.reserve('puesto-1')).ok).toBe(true)
  })
})
