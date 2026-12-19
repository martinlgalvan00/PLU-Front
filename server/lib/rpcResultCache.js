import { createSessionCache } from './sessionCache.js'

/**
 * rpcResultCache.js — PLU ARG
 *
 * Resultados de RPC de lectura en memoria, con TTL corto.
 *
 * El problema: las RPC del informe de analítica y del estado operativo son las
 * más caras por llamada de toda la base (pg_stat_statements en producción:
 * `get_access_metrics` 260 ms de media y picos de 3,7 s,
 * `get_analytics_dashboard_summary` con miles de llamadas). Cada pestaña del
 * panel las recalcula al entrar y el tablero repregunta el resumen cada
 * minuto, y sobre la instancia Nano eso compite por CPU con el check-in de la
 * puerta durante un evento. Un número de tráfico con un minuto de atraso no
 * cambia ninguna decisión; una puerta lenta sí.
 *
 * Reglas:
 *   - La clave es el nombre de la RPC más sus argumentos exactos, y los
 *     argumentos llevan `p_organization_id`: dos alcances distintos nunca
 *     comparten entrada.
 *   - Solo se usa desde el repositorio, que se llama dentro del handler: la
 *     sesión y el permiso de la ruta ya se validaron antes de llegar acá.
 *   - Solo se guarda lo que salió bien. Un error no se cachea, y un `null`
 *     tampoco (el almacén lo ignora): el próximo pedido vuelve a consultar.
 *   - Por instancia del proceso y best-effort, igual que la caché de sesión:
 *     un cold start la vacía.
 */

export const RPC_RESULT_TTL_MS = 60_000

/** Rangos x organización x RPC: un panel real usa decenas, no cientos. */
const MAX_ENTRIES = 200

export function createRpcResultCache({
  ttlMs = RPC_RESULT_TTL_MS,
  maxEntries = MAX_ENTRIES,
  now = Date.now,
} = {}) {
  const store = createSessionCache({ ttlMs, maxEntries })

  return {
    async read(name, args, load) {
      const key = `${name}:${JSON.stringify(args)}`
      const cached = store.get(key, now())
      if (cached != null) return cached
      const value = await load()
      store.set(key, value, { now: now() })
      return value
    },
  }
}
