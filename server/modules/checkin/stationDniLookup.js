import { createHmac } from 'node:crypto'
import { createDoorCodeAttemptGuard } from '../../lib/doorCodeAttempts.js'

/**
 * Resguardos de la búsqueda por DNI del puesto de Seguridad (ver
 * shared/stationDniCode.js).
 *
 * Un DNI tiene pocos dígitos: con su hash pelado se recorre el padrón en
 * minutos. Por eso:
 * - el rastro guarda una huella con clave (HMAC con AUTH_SECRET), nunca el
 *   número ni un sha256 sin sal;
 * - cada cuenta tiene dos frenos: los DNI que no encuentran a nadie (probar
 *   números al azar) y el volumen total (recorrer números conocidos).
 */

/** Huella con clave del DNI para la auditoría. Null sin AUTH_SECRET. */
export function dniFingerprint(dni, secret = process.env.AUTH_SECRET) {
  const key = String(secret ?? '').trim()
  if (!dni || !key) return null
  return createHmac('sha256', key).update(`station-dni:${dni}`).digest('hex').slice(0, 32)
}

const VOLUME_WINDOW_MS = 10 * 60_000

/**
 * Freno por cuenta. Los "fallos" de `misses` son DNI sin coincidencia en el
 * evento: 8 distintos en 5 minutos traban la búsqueda 2 minutos. `volume`
 * cuenta DNI distintos: 80 en 10 minutos traban 5 minutos.
 *
 * Cuenta personas, no pedidos: una ficha son dos pedidos con el mismo DNI (ver
 * y confirmar, o ver y "No pasa"), y volver a buscar el mismo número mal
 * tipeado no es probar otro. Contando pedidos, un puesto que trabajaba por DNI
 * porque las cámaras fallaban se trababa a las 40 personas en 10 minutos.
 * Recorrer el padrón exige números distintos, que siguen sumando.
 */
export function createStationDniGuard({ now = () => Date.now(), shared = false, getClient, env } = {}) {
  // `shared`: los dos frenos cuentan también en la base (ver doorCodeAttempts.js).
  const misses = createDoorCodeAttemptGuard({
    now, maxFailures: 8, windowMs: 5 * 60_000, lockMs: 2 * 60_000,
    name: shared ? 'station-dni-miss' : null, getClient, env,
  })
  const volume = createDoorCodeAttemptGuard({
    now, maxFailures: 80, windowMs: VOLUME_WINDOW_MS, lockMs: 5 * 60_000,
    name: shared ? 'station-dni-volume' : null, getClient, env,
  })
  // Por cuenta: huella del DNI -> última vez que se buscó.
  const seen = new Map()
  function alreadyCounted(key, dniKey) {
    if (!dniKey) return false
    const clock = now()
    const forKey = seen.get(key) ?? new Map()
    for (const [fp, at] of forKey) if (clock - at >= VOLUME_WINDOW_MS) forKey.delete(fp)
    const counted = forKey.has(dniKey)
    forKey.set(dniKey, clock)
    seen.set(key, forKey)
    return counted
  }
  return {
    /** `{ ok }`: false si la cuenta está trabada por cualquiera de los dos. */
    check(key) {
      const a = misses.check(key)
      const b = volume.check(key)
      return a.ok && b.ok ? { ok: true } : { ok: false, retryAt: Math.max(a.retryAt ?? 0, b.retryAt ?? 0) }
    },
    /**
     * Cada DNI distinto suma al volumen; los que no encuentran, también a
     * `misses`. `dniKey` (la huella del DNI) es lo que hace contar una vez por
     * persona; sin ella cuenta cada pedido, como antes.
     */
    async record(key, found, dniKey = null) {
      if (alreadyCounted(key, dniKey)) return
      await Promise.all([volume.record(key, false), misses.record(key, found)])
    },
  }
}

export const stationDniAttempts = createStationDniGuard({ shared: true })
