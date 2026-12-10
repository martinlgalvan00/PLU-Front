import { useEffect } from 'react'
import { runPendingMaintenance } from '../services/adminMaintenanceService.js'

export const ADMIN_MAINTENANCE_TICK_MS = 5 * 60_000
// El primer pulso espera a que el panel termine de cargar sus datos.
export const ADMIN_MAINTENANCE_FIRST_TICK_MS = 15_000

/**
 * Mientras el panel está abierto, cada 5 minutos dispara las tareas
 * programadas pendientes. Sigue con la pestaña en segundo plano (el navegador
 * frena los timers, pero no los corta): el servidor evita las repeticiones.
 * Una falla no se muestra: es mantenimiento de fondo y el próximo pulso
 * vuelve a intentar.
 */
export function useAdminMaintenanceTick(enabled) {
  useEffect(() => {
    if (!enabled) return undefined
    let inFlight = false
    const tick = () => {
      if (inFlight) return
      inFlight = true
      runPendingMaintenance()
        .catch(() => {})
        .finally(() => {
          inFlight = false
        })
    }
    const first = window.setTimeout(tick, ADMIN_MAINTENANCE_FIRST_TICK_MS)
    const timer = window.setInterval(tick, ADMIN_MAINTENANCE_TICK_MS)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(timer)
    }
  }, [enabled])
}
