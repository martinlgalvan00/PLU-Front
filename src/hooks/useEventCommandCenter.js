import { useCallback, useEffect, useRef, useState } from 'react'
import { useBroadcastTopic } from './useBroadcastTopic.js'
import { getEventCommandCenter } from '../services/ticketApi.js'

// Con Realtime conectado el aviso de cada ingreso relee (agrupado); el sondeo
// queda de respaldo. Sin Realtime, el sondeo es lo único que actualiza.
const POLL_LIVE_MS = 30_000
const POLL_FALLBACK_MS = 15_000
// Más viejo que esto, el tablero se marca "desactualizado" aunque se vea.
const STALE_AFTER_MS = 45_000

/**
 * Foto en vivo del operativo (Command Center) para quien la muestre: la lee al
 * abrir, cuando llega un aviso de ingreso y por sondeo de respaldo. Conserva la
 * última foto ante un error. Lectura sola; nunca acredita.
 */
export function useEventCommandCenter(eventSlug, onLoad = getEventCommandCenter) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadedAt, setLoadedAt] = useState(null)
  const [now, setNow] = useState(() => Date.now())
  const inflightRef = useRef(false)
  const skewRef = useRef(0)

  const load = useCallback(async () => {
    if (inflightRef.current || document.visibilityState === 'hidden') return
    inflightRef.current = true
    try {
      const next = await onLoad(eventSlug)
      const serverNow = Date.parse(next?.serverNow)
      skewRef.current = Number.isFinite(serverNow) ? serverNow - Date.now() : 0
      setData(next)
      setError(null)
      setLoadedAt(Date.now())
    } catch (loadError) {
      // Se conserva la última foto: el aviso de desactualizado lo deja claro.
      setError(loadError)
    } finally {
      inflightRef.current = false
      setLoading(false)
    }
  }, [eventSlug, onLoad])

  const { connected } = useBroadcastTopic(
    eventSlug ? `event-checkin:${eventSlug}` : null,
    ['checkin-changed', 'tickets-changed', 'registrations-changed'],
    load,
    // Al volver a la pestaña relee el efecto de abajo: sin esto pedía dos veces.
    { debounceMs: 800, maxWaitMs: 3000, refreshOnVisible: false },
  )

  useEffect(() => {
    void load()
    const poll = setInterval(() => void load(), connected ? POLL_LIVE_MS : POLL_FALLBACK_MS)
    return () => clearInterval(poll)
  }, [connected, load])

  // Con la pestaña oculta no se relee (load lo saltea); al volver, la foto se
  // pide en el momento en vez de quedar "desactualizada" hasta el sondeo.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [load])

  // Reloj de la pantalla para "hace X s" y el aviso de desactualizado.
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 5_000)
    return () => clearInterval(tick)
  }, [])

  return {
    data,
    error,
    loading,
    loadedAt,
    connected,
    reload: load,
    now,
    serverNow: now + skewRef.current,
    stale: Boolean(loadedAt) && now - loadedAt > STALE_AFTER_MS,
  }
}
