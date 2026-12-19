import { getSupabaseAdmin } from '../supabaseAdmin.js'

/**
 * Cupo que se reserva ANTES de entregar algo y se devuelve si la entrega falla.
 *
 * Para lo que tiene un tope chico y exacto por cuenta (la lista de respaldo de
 * la puerta: seis bajadas cada 10 minutos). Un freno de "chequear antes,
 * contar después" deja pasar de más a los pedidos simultáneos: todos ven el
 * cupo libre antes de que el primero lo cuente, y en Vercel cada instancia
 * entrega una de más. Acá el chequeo y el conteo son el mismo paso:
 *
 *   - En la instancia: se anota la reserva sin `await` de por medio, así que
 *     dos pedidos de la misma lambda no pueden ver el mismo hueco.
 *   - Entre instancias: `consume_rate_limit` (fila trabada por el upsert) con
 *     `p_limit = max`; la reserva número max + 1 vuelve rechazada.
 *
 * `release()` devuelve el lugar cuando la entrega falló, así el tope cuenta
 * sólo lo entregado. En la base se descuenta con compare-and-set sobre
 * `rate_limit_buckets` (sin migración nueva) y sólo dentro de la misma
 * ventana: si la ventana ya rotó, la reserva vieja ya no ocupa nada.
 *
 * Si la base no responde sigue el cupo local (falla abierto, como el resto de
 * los límites): un corte de Supabase no puede sumar otro motivo para trabar la
 * puerta.
 */
export function createSharedQuota({
  name,
  max,
  windowMs,
  now = () => Date.now(),
  getClient,
  env = process.env,
} = {}) {
  const buckets = new Map()
  const windowSeconds = Math.max(1, Math.round(windowMs / 1000))
  // Mismas reglas de encendido que sharedRateLimitStore: apagado en los tests
  // unitarios que no inyectan cliente y con SHARED_RATE_LIMIT_ENABLED=false.
  const sharedEnabled =
    !(env.NODE_ENV === 'test' && !getClient) &&
    env.SHARED_RATE_LIMIT_ENABLED !== 'false' &&
    Boolean(getClient || env.SUPABASE_URL)
  const resolveClient = getClient ?? getSupabaseAdmin

  function bucketFor(key, clock) {
    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = { taken: [], lockedUntil: 0 }
      buckets.set(key, bucket)
    }
    bucket.taken = bucket.taken.filter((at) => clock - at < windowMs)
    return bucket
  }

  function dropLocal(key, stamp) {
    const bucket = buckets.get(key)
    const index = bucket ? bucket.taken.indexOf(stamp) : -1
    if (index >= 0) bucket.taken.splice(index, 1)
  }

  function sharedClient() {
    if (!sharedEnabled) return null
    try {
      const client = resolveClient?.()
      return client?.rpc ? client : null
    } catch {
      return null
    }
  }

  async function consumeShared(client, key) {
    try {
      const { data, error } = await client.rpc('consume_rate_limit', {
        p_key: `${name}:${key}`,
        p_window_seconds: windowSeconds,
        p_limit: max,
        p_cost: 1,
      })
      return error || !data ? null : data
    } catch {
      return null
    }
  }

  async function refundShared(client, key, resetAt) {
    const bucketKey = `${name}:${key}`.slice(0, 200)
    const expectedReset = Date.parse(resetAt)
    if (!Number.isFinite(expectedReset) || typeof client.from !== 'function') return
    try {
      // Pocos reintentos: la única carrera es otra reserva de la misma cuenta.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const { data: row, error } = await client
          .from('rate_limit_buckets')
          .select('hits, window_started_at')
          .eq('bucket_key', bucketKey)
          .maybeSingle()
        if (error || !row || !(Number(row.hits) > 0)) return
        // Otra ventana: la reserva que se devuelve ya venció sola.
        if (Date.parse(row.window_started_at) + windowSeconds * 1000 !== expectedReset) return
        const { data: updated, error: updateError } = await client
          .from('rate_limit_buckets')
          .update({ hits: Number(row.hits) - 1 })
          .eq('bucket_key', bucketKey)
          .eq('hits', row.hits)
          .eq('window_started_at', row.window_started_at)
          .select('bucket_key')
        if (updateError) return
        if (Array.isArray(updated) && updated.length > 0) return
      }
    } catch {
      // Devolver es best-effort: en el peor caso el lugar vuelve con la ventana.
    }
  }

  return {
    /**
     * @returns {Promise<{ok: true, release: () => Promise<void>} | {ok: false, retryAt: number}>}
     */
    async reserve(key) {
      const clock = now()
      const bucket = bucketFor(key, clock)
      if (bucket.lockedUntil > clock) return { ok: false, retryAt: bucket.lockedUntil }
      if (bucket.taken.length >= max) return { ok: false, retryAt: bucket.taken[0] + windowMs }
      // Reserva local sincrónica: nada entre el chequeo y el push.
      const stamp = clock
      bucket.taken.push(stamp)

      const client = sharedClient()
      const shared = client ? await consumeShared(client, key) : null
      if (shared?.allowed === false) {
        dropLocal(key, stamp)
        const retryAt =
          now() + Math.max(1, Number(shared.retryAfterSeconds) || windowSeconds) * 1000
        bucket.lockedUntil = retryAt
        return { ok: false, retryAt }
      }

      let released = false
      return {
        ok: true,
        async release() {
          if (released) return
          released = true
          dropLocal(key, stamp)
          if (shared?.allowed === true && shared.resetAt)
            await refundShared(client, key, shared.resetAt)
        },
      }
    },
  }
}
