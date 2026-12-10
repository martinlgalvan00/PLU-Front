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

/**
 * Freno por cuenta. Los "fallos" de `misses` son DNI sin coincidencia en el
 * evento: 8 en 5 minutos traban la búsqueda 2 minutos. `volume` cuenta cada
 * búsqueda: 80 en 10 minutos (una ficha son dos pedidos, ver y confirmar)
 * traban 5 minutos. Una puerta real usa el DNI de respaldo, muy por debajo.
 */
export function createStationDniGuard({ now = () => Date.now() } = {}) {
  const misses = createDoorCodeAttemptGuard({ now, maxFailures: 8, windowMs: 5 * 60_000, lockMs: 2 * 60_000 })
  const volume = createDoorCodeAttemptGuard({ now, maxFailures: 80, windowMs: 10 * 60_000, lockMs: 5 * 60_000 })
  return {
    /** `{ ok }`: false si la cuenta está trabada por cualquiera de los dos. */
    check(key) {
      const a = misses.check(key)
      const b = volume.check(key)
      return a.ok && b.ok ? { ok: true } : { ok: false, retryAt: Math.max(a.retryAt ?? 0, b.retryAt ?? 0) }
    },
    /** Cada búsqueda suma al volumen; las que no encuentran, también a `misses`. */
    record(key, found) {
      volume.record(key, false)
      misses.record(key, found)
    },
  }
}

export const stationDniAttempts = createStationDniGuard()
