/**
 * Actividad de ingreso de las cuentas de puerta — PLU ARG
 *
 * El enlace de puerta se puede abrir varias veces y cada apertura crea una
 * sesión nueva. Una persona con más dispositivos o sesiones abiertas de las
 * esperables es la señal de un enlace que circuló. El conteo lo calcula el
 * servidor; acá solo se decide cuándo avisar y cómo nombrar un dispositivo.
 *
 * "Dispositivo" = user agent distinto entre las sesiones abiertas. Dos
 * teléfonos iguales cuentan como uno, así que el umbral de dispositivos es una
 * cota inferior y por eso hay un segundo umbral por sesiones.
 */

export const REVIEW_DEVICES = 3
export const REVIEW_SESSIONS = 5

/** ¿Esta cuenta tiene más accesos abiertos de los que explica una persona? */
export function accessNeedsReview(activity) {
  if (!activity) return false
  return activity.activeDevices >= REVIEW_DEVICES || activity.activeSessions >= REVIEW_SESSIONS
}

const BROWSERS = [
  [/Edg(?:e|A|iOS)?\//, 'Edge'],
  [/OPR\//, 'Opera'],
  [/(?:CriOS|Chrome)\//, 'Chrome'],
  [/(?:FxiOS|Firefox)\//, 'Firefox'],
  [/Safari\//, 'Safari'],
]

// iOS antes que macOS: el user agent del iPhone dice "like Mac OS X".
const SYSTEMS = [
  [/Android/, 'Android'],
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Windows/, 'Windows'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Linux/, 'Linux'],
]

/** "Chrome · Android", o solo una de las dos partes; vacío si no se reconoce. */
export function describeDevice(userAgent) {
  const text = String(userAgent ?? '')
  const browser = BROWSERS.find(([pattern]) => pattern.test(text))?.[1]
  const system = SYSTEMS.find(([pattern]) => pattern.test(text))?.[1]
  return [browser, system].filter(Boolean).join(' · ')
}
