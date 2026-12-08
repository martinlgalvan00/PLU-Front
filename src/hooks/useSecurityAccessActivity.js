import { useCallback, useEffect, useRef, useState } from 'react'

// Se relee con cada foto del tablero, pero no más seguido que esto: el conteo de
// sesiones no cambia a ese ritmo y cada lectura recorre las sesiones del evento.
const MIN_RELOAD_MS = 20_000

/**
 * Cómo entró cada cuenta de puerta del evento. Devuelve un mapa userId → fila,
 * o null mientras no cargó o si falló: la pantalla muestra "—", nunca un cero
 * inventado. Solo lectura.
 */
export function useSecurityAccessActivity({ enabled, eventId, onLoad, refreshKey }) {
  const [byUser, setByUser] = useState(null)
  const lastLoadRef = useRef(0)
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  const load = useCallback(async () => {
    lastLoadRef.current = Date.now()
    try {
      const { activity } = await onLoad(eventId)
      if (aliveRef.current) setByUser(new Map((activity ?? []).map((row) => [row.userId, row])))
    } catch {
      if (aliveRef.current) setByUser(null)
    }
  }, [eventId, onLoad])

  useEffect(() => {
    if (!enabled || !eventId) return
    if (lastLoadRef.current && Date.now() - lastLoadRef.current < MIN_RELOAD_MS) return
    void load()
  }, [enabled, eventId, load, refreshKey])

  const reload = useCallback(() => {
    if (enabled && eventId) void load()
  }, [enabled, eventId, load])

  return { byUser, reload }
}
