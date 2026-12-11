import { createSharedStore } from './defense/sharedRateLimitStore.js'

/**
 * Freno de adivinanza del código hablado.
 *
 * El código es corto a propósito. Una cuenta de puerta
 * comprometida no puede probarlos en ráfaga: 12 fallos en un minuto traban
 * esa cuenta 30 segundos. Un acierto no perdona fallos: con el perdón de uno
 * por acierto, alternar un código válido conocido (el de cualquier entrada
 * propia) con cada intento recorría el espacio sin trabarse nunca. Los fallos
 * vencen solos al minuto, y nadie que tipea códigos reales en una fila falla
 * 12 veces en ese minuto.
 * El código en sí no se guarda.
 *
 * Compartido entre instancias (`name`). En Vercel cada lambda tiene su propia
 * memoria: con el contador sólo local, el "12 por minuto" era 12 por minuto
 * POR INSTANCIA, y la cantidad de instancias la decide quien hace la ráfaga.
 * Con `name`, cada fallo se cuenta además en la base (sharedRateLimitStore,
 * modo estricto: los fallos son pocos y cada uno ya costó una búsqueda). Al
 * pasar el tope entre todas, la instancia que registra el fallo traba la
 * cuenta. Si la base no responde, sigue el contador local (falla abierto, como
 * el resto de los límites): un corte de Supabase no puede trabar la puerta.
 *
 * `check` sigue siendo sincrónico (mira el bloqueo local). `record` devuelve
 * una promesa sólo con balde compartido; el conteo local se hace antes de ir a
 * la base, así que quien no la espera conserva el freno de siempre.
 */
export function createDoorCodeAttemptGuard({
  now = () => Date.now(),
  maxFailures = 12,
  windowMs = 60_000,
  lockMs = 30_000,
  name = null,
  getClient,
  env = process.env,
} = {}) {
  const buckets = new Map()
  const shared = name ? createSharedStore({ name: `door-guard:${name}`, mode: 'strict', getClient, env }) : undefined
  // El balde compartido bloquea al superar `limit`: con maxFailures - 1, el
  // fallo número maxFailures (sumando todas las instancias) traba.
  shared?.init({ windowMs, limit: Math.max(0, maxFailures - 1) })

  function bucketFor(key) {
    const current = buckets.get(key)
    if (current) return current
    const created = { failures: [], lockedUntil: 0 }
    buckets.set(key, created)
    return created
  }

  function lock(key, clock) {
    const bucket = bucketFor(key)
    bucket.lockedUntil = clock + lockMs
    bucket.failures = []
    return { ok: false, retryAt: bucket.lockedUntil }
  }

  function recordLocal(key, clock) {
    const bucket = bucketFor(key)
    bucket.failures = bucket.failures.filter((at) => clock - at < windowMs)
    bucket.failures.push(clock)
    if (bucket.failures.length >= maxFailures) return lock(key, clock)
    return { ok: true }
  }

  return {
    check(key) {
      if (!key) return { ok: true }
      const bucket = buckets.get(key)
      const clock = now()
      if (!bucket || !bucket.lockedUntil || bucket.lockedUntil <= clock) return { ok: true }
      return { ok: false, retryAt: bucket.lockedUntil }
    },
    /**
     * Sin balde compartido devuelve el resultado directo; con balde, una
     * promesa (el conteo local ya quedó hecho antes de ir a la base).
     */
    record(key, found) {
      if (!key) return { ok: true }
      if (found) return { ok: true }
      const local = recordLocal(key, now())
      if (!local.ok || !shared) return local
      return shared
        .increment(String(key))
        .then((result) => (Number(result?.totalHits) > maxFailures - 1 ? lock(key, now()) : local))
        // increment ya falla abierto; esto cubre un store roto.
        .catch(() => local)
    },
  }
}

export const doorCodeAttempts = createDoorCodeAttemptGuard({ name: 'door-code' })

/**
 * Mismo freno para el número de socio dictado (`26 865`). Es correlativo, así
 * que cuenta como acierto sólo si la persona está inscripta en el evento del
 * puesto. Va aparte para que un acierto de un tipo no limpie los fallos del otro.
 */
export const memberCodeAttempts = createDoorCodeAttemptGuard({ name: 'member-code' })
