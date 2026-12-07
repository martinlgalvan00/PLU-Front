import { useEffect } from 'react'

/**
 * Mantiene la pantalla encendida mientras se muestra la credencial: en la fila
 * de la puerta nadie quiere que el teléfono se bloquee con el QR a medias. Si
 * el navegador no lo soporta, o lo niega, no pasa nada: es una ayuda.
 */
export function useScreenWakeLock() {
  useEffect(() => {
    let lock = null
    let released = false

    async function acquire() {
      try {
        lock = (await navigator.wakeLock?.request?.('screen')) ?? null
        if (released) lock?.release?.().catch(() => {})
      } catch {
        lock = null
      }
    }

    // El sistema libera el bloqueo al ocultar la pestaña: se vuelve a pedir.
    function handleVisibility() {
      if (document.visibilityState === 'visible' && (!lock || lock.released)) acquire()
    }

    acquire()
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      released = true
      document.removeEventListener('visibilitychange', handleVisibility)
      lock?.release?.().catch(() => {})
    }
  }, [])
}
