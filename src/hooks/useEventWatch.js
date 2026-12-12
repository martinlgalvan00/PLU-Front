import { useCallback, useEffect, useRef, useState } from 'react'
import { useBroadcastTopic } from './useBroadcastTopic.js'

/** Fuentes de la puerta: un aviso de ingreso las relee (agrupado). */
const DOOR_SOURCE_IDS = new Set(['commandCenter', 'scanReport'])
/** Un aviso de compra o inscripción relee estas. */
const SALES_SOURCE_IDS = new Set(['sales', 'pending'])

function emptySource(enabled) {
  return { enabled, data: null, error: null, failures: 0, loadedAt: null, loading: enabled }
}

/**
 * Sondeo del capítulo Seguimiento: varias fuentes, cada una con su ritmo, sin
 * que la caída de una tumbe a las demás. Mismo patrón que
 * `useEventCommandCenter`: lee al abrir, por sondeo y cuando llega un aviso de
 * Realtime; no pide mientras la pestaña está oculta y relee al volver; nunca
 * dos pedidos a la vez de la misma fuente. Ante un error conserva lo último
 * que llegó (con su hora), guarda el error aparte y cuenta las fallas seguidas
 * (`failures`), que vuelven a cero con la primera respuesta buena.
 *
 * @param {Record<string, { enabled: boolean, load: () => Promise<any>, intervalMs: number }>} sources
 * @param {{ topic?: string | null }} options
 */
export function useEventWatch(sources, { topic = null } = {}) {
  const ids = Object.keys(sources)
  const idsKey = ids.join('|')
  const enabledKey = ids.map((id) => `${id}:${sources[id]?.enabled ? 1 : 0}`).join('|')
  const sourcesRef = useRef(sources)
  sourcesRef.current = sources
  const inflightRef = useRef(new Set())
  const aliveRef = useRef(true)
  const [state, setState] = useState(() =>
    Object.fromEntries(ids.map((id) => [id, emptySource(Boolean(sources[id]?.enabled))])),
  )
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  // Si cambia qué fuentes están habilitadas (permisos), el estado se rearma.
  useEffect(() => {
    setState((current) =>
      Object.fromEntries(
        idsKey.split('|').filter(Boolean).map((id) => {
          const enabled = Boolean(sourcesRef.current[id]?.enabled)
          const previous = current[id]
          return [id, previous && previous.enabled === enabled ? previous : emptySource(enabled)]
        }),
      ),
    )
  }, [enabledKey, idsKey])

  const loadOne = useCallback(async (id, { force = false } = {}) => {
    const source = sourcesRef.current[id]
    if (!source?.enabled || typeof source.load !== 'function') return
    if (inflightRef.current.has(id)) return
    if (!force && typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    inflightRef.current.add(id)
    setState((current) => ({ ...current, [id]: { ...current[id], loading: true } }))
    try {
      const data = await source.load()
      if (!aliveRef.current) return
      setState((current) => ({
        ...current,
        [id]: { ...current[id], enabled: true, data, error: null, failures: 0, loadedAt: Date.now(), loading: false },
      }))
    } catch (error) {
      if (!aliveRef.current) return
      // Se conserva lo último que llegó: la pantalla dice desde cuándo.
      setState((current) => ({
        ...current,
        [id]: { ...current[id], error, failures: (current[id]?.failures ?? 0) + 1, loading: false },
      }))
    } finally {
      inflightRef.current.delete(id)
      if (aliveRef.current) setNow(Date.now())
    }
  }, [])

  const reload = useCallback(
    (which = 'all') => {
      const targets =
        which === 'all' ? Object.keys(sourcesRef.current) : [].concat(which).filter(Boolean)
      return Promise.all(targets.map((id) => loadOne(id, { force: true })))
    },
    [loadOne],
  )

  const onBroadcast = useCallback(() => {
    for (const id of Object.keys(sourcesRef.current)) {
      if (DOOR_SOURCE_IDS.has(id) || SALES_SOURCE_IDS.has(id)) void loadOne(id)
    }
  }, [loadOne])

  const { connected } = useBroadcastTopic(
    topic,
    ['checkin-changed', 'tickets-changed', 'registrations-changed'],
    onBroadcast,
    // Al volver a la pestaña ya relee el efecto de abajo: no pedir dos veces.
    { debounceMs: 800, maxWaitMs: 3000, refreshOnVisible: false },
  )

  // Un sondeo por fuente, con su propio ritmo. Con Realtime conectado las de
  // la puerta van más espaciadas: los avisos ya las releen.
  useEffect(() => {
    const timers = []
    for (const id of idsKey.split('|').filter(Boolean)) {
      const source = sourcesRef.current[id]
      if (!source?.enabled) continue
      void loadOne(id)
      const base = Number(source.intervalMs) || 30_000
      const interval = connected && DOOR_SOURCE_IDS.has(id) ? Math.max(base, 30_000) : base
      timers.push(setInterval(() => void loadOne(id), interval))
    }
    return () => timers.forEach(clearInterval)
  }, [connected, enabledKey, idsKey, loadOne])

  // Pestaña oculta: no se pide nada. Al volver se relee todo de una vez.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    function onVisibility() {
      if (document.visibilityState === 'visible') {
        for (const id of Object.keys(sourcesRef.current)) void loadOne(id)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [loadOne])

  // Reloj de la pantalla para "Actualizado hace N s".
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 5_000)
    return () => clearInterval(tick)
  }, [])

  return { sources: state, now, connected, reload }
}
