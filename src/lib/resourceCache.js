import { useCallback, useEffect, useState } from 'react'

/**
 * Caché de lecturas públicas, por clave, durante la visita.
 *
 * - Un pedido por clave: si dos lugares lo piden a la vez, comparten la
 *   respuesta en vuelo.
 * - Mostrar ya, actualizar detrás: con datos en memoria la página arranca
 *   pintada (sin "Cargando…") y, si son viejos (`maxAgeMs`), se vuelven a
 *   pedir en segundo plano.
 * - Un error no pisa lo que ya se mostraba; sin datos, queda 'error' y
 *   `retry` lo vuelve a intentar.
 * - `prefetchResource` lo pide antes de entrar (routePreload, al pasar el
 *   mouse por el link): al llegar a la página, los datos ya están.
 */

const DEFAULT_MAX_AGE_MS = 60_000
const entries = new Map()

function entryFor(key) {
  let entry = entries.get(key)
  if (!entry) {
    entry = { data: undefined, at: 0, promise: null, listeners: new Set() }
    entries.set(key, entry)
  }
  return entry
}

function hasData(entry) {
  return entry.at > 0
}

/** Lo que hay en memoria para `key` (aunque sea viejo), o `undefined`. */
export function peekResource(key) {
  const entry = entries.get(key)
  return entry && hasData(entry) ? entry.data : undefined
}

/**
 * Devuelve los datos de `key`: los de memoria si tienen menos de `maxAgeMs`,
 * si no los pide (una sola vez aunque lo llamen varios).
 */
export function fetchResource(key, fetcher, { maxAgeMs = DEFAULT_MAX_AGE_MS, force = false } = {}) {
  const entry = entryFor(key)
  const fresh = hasData(entry) && Date.now() - entry.at < maxAgeMs
  if (fresh && !force) return Promise.resolve(entry.data)
  if (entry.promise) return entry.promise
  entry.promise = Promise.resolve()
    .then(fetcher)
    .then(
      (data) => {
        entry.data = data
        entry.at = Date.now()
        entry.promise = null
        entry.listeners.forEach((listener) => listener())
        return data
      },
      (error) => {
        entry.promise = null
        throw error
      },
    )
  return entry.promise
}

/** Pide `key` sin esperar ni fallar: para precargar antes de navegar. */
export function prefetchResource(key, fetcher, options) {
  return fetchResource(key, fetcher, options).then(
    () => true,
    () => false,
  )
}

/**
 * `{ data, status, retry }` de `key`. `status`: 'loading' (sin datos todavía),
 * 'ready' (hay datos; puede estar actualizándose detrás) o 'error' (falló y
 * no hay nada para mostrar). `enabled: false` no pide nada y queda 'ready'
 * con `data` en `undefined`.
 */
export function useResource(key, fetcher, { maxAgeMs = DEFAULT_MAX_AGE_MS, enabled = true } = {}) {
  const [state, setState] = useState(() => {
    if (!enabled) return { key, data: undefined, status: 'ready' }
    const cached = peekResource(key)
    return cached === undefined
      ? { key, data: undefined, status: 'loading' }
      : { key, data: cached, status: 'ready' }
  })
  const [attempt, setAttempt] = useState(0)

  // Cambió la clave: arranca desde lo que haya en memoria para la nueva.
  if (enabled && state.key !== key) {
    const cached = peekResource(key)
    setState(
      cached === undefined
        ? { key, data: undefined, status: 'loading' }
        : { key, data: cached, status: 'ready' },
    )
  }

  useEffect(() => {
    if (!enabled) return undefined
    let active = true
    const entry = entryFor(key)
    // Otro lugar actualizó esta clave (una precarga, un reintento): se refleja.
    const sync = () => {
      if (active) setState({ key, data: entry.data, status: 'ready' })
    }
    entry.listeners.add(sync)
    fetchResource(key, fetcher, { maxAgeMs, force: attempt > 0 })
      .then((data) => {
        if (active) setState({ key, data, status: 'ready' })
      })
      .catch(() => {
        if (!active) return
        setState((current) =>
          current.key === key && current.status === 'ready'
            ? current
            : { key, data: undefined, status: 'error' },
        )
      })
    return () => {
      active = false
      entry.listeners.delete(sync)
    }
    // `fetcher` no entra: cambia de identidad en cada render y la clave ya
    // dice qué se pide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, maxAgeMs, attempt])

  const retry = useCallback(() => {
    setState((current) =>
      current.status === 'error'
        ? { key: current.key, data: undefined, status: 'loading' }
        : current,
    )
    setAttempt((value) => value + 1)
  }, [])

  return { data: state.data, status: state.status, retry }
}

/**
 * Olvida las claves que empiezan con `prefix`. Las lecturas del panel van con
 * 'admin:' y se borran al cambiar de sesión: lo que vio una cuenta no se le
 * muestra a la siguiente en el mismo navegador.
 */
export function clearResources(prefix) {
  for (const key of entries.keys()) {
    if (key.startsWith(prefix)) entries.delete(key)
  }
}

/** Solo para tests. */
export function resetResourceCache() {
  entries.clear()
}
