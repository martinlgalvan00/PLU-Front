import { useCallback, useEffect, useRef, useState } from 'react'
import { useBroadcastTopic } from './useBroadcastTopic.js'
import { getStaffPulseBoard } from '../services/staffPulseApi.js'

// Con Realtime, cada respuesta avisa y se relee agrupado; el sondeo queda de
// respaldo. Sin Realtime, el sondeo es lo único que actualiza.
const POLL_LIVE_MS = 45_000
const POLL_FALLBACK_MS = 20_000
const STALE_AFTER_MS = 75_000

/**
 * Tablero del pulso ("¿Está todo OK?") para la pestaña Métricas. Lee al abrir,
 * cuando alguien contesta (aviso `pulse-changed`) y por sondeo. Conserva la
 * última foto ante un error. En segundo plano no pide nada.
 */
export function useStaffPulseBoard(eventSlug, onLoad = getStaffPulseBoard) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadedAt, setLoadedAt] = useState(null)
  const [now, setNow] = useState(() => Date.now())
  const inflightRef = useRef(null)
  const skewRef = useRef(0)

  const againRef = useRef(false)
  const load = useCallback(async () => {
    if (document.visibilityState === 'hidden') return
    // Un aviso que llega con una lectura en vuelo no la duplica, pero esa
    // lectura pudo salir antes del cambio: se relee una vez más al terminar.
    if (inflightRef.current) {
      againRef.current = true
      return inflightRef.current
    }
    const run = (async () => {
      try {
        do {
          againRef.current = false
          try {
            const next = await onLoad(eventSlug)
            const serverNow = Date.parse(next?.serverNow)
            skewRef.current = Number.isFinite(serverNow) ? serverNow - Date.now() : 0
            setData(next)
            setError(null)
            setLoadedAt(Date.now())
          } catch (loadError) {
            setError(loadError)
          }
        } while (againRef.current && document.visibilityState !== 'hidden')
      } finally {
        againRef.current = false
        inflightRef.current = null
        setLoading(false)
      }
    })()
    inflightRef.current = run
    return run
  }, [eventSlug, onLoad])

  const { connected } = useBroadcastTopic(
    eventSlug ? `event-checkin:${eventSlug}` : null,
    ['pulse-changed'],
    load,
    // Una respuesta suelta (un «No») aparece en 2,5 s. En tanda —después de
    // «Pedir chequeo ahora» contestan ~30 en un minuto— relee como mucho cada
    // 8 s por cada persona con Métricas abierta, no con cada respuesta.
    { debounceMs: 2_500, maxWaitMs: 8_000 },
  )

  useEffect(() => {
    void load()
    const poll = setInterval(() => void load(), connected ? POLL_LIVE_MS : POLL_FALLBACK_MS)
    return () => clearInterval(poll)
  }, [connected, load])

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(tick)
  }, [])

  return {
    data,
    error,
    loading,
    loadedAt,
    connected,
    reload: load,
    serverNow: now + skewRef.current,
    stale: Boolean(loadedAt) && now - loadedAt > STALE_AFTER_MS,
  }
}
