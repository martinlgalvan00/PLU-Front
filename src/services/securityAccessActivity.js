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

/**
 * ¿El enlace de este mail lleva a otro despliegue que el panel en el que se
 * mira? Mientras Seguridad prueba en desarrollo, un enlace al sitio oficial (o
 * al revés, después del pase) deja a la persona en el lugar equivocado.
 */
export function inviteLinkMismatch(invite, deployment) {
  if (!invite?.linkTarget || !deployment?.target) return false
  return invite.linkTarget !== deployment.target
}

/**
 * Embudo de habilitación de las cuentas de puerta activas: a cuántas les llegó
 * el mail de acceso, cuántas ya entraron y quiénes faltan. `byUser` es null
 * mientras no cargó o si falló: sin datos no se inventa un embudo.
 * `invitesAvailable` en false = el registro de mails no respondió: los conteos
 * de mail quedan en null, los de ingreso siguen valiendo.
 */
export function buildOnboardingFunnel({ people = [], byUser, invitesAvailable = true, deployment = null }) {
  if (!byUser) return null
  const enabled = people.filter((person) => person.enabled)
  const mail = { delivered: 0, sent: 0, pending: 0, failed: 0, none: 0, mismatch: 0 }
  const waiting = []
  let entered = 0

  for (const person of enabled) {
    const activity = byUser.get(person.user.id)
    if (activity?.firstLoginAt) entered += 1
    else waiting.push(person.user)

    const invite = activity?.invite
    if (!invite) mail.none += 1
    else {
      mail[invite.status] = (mail[invite.status] ?? 0) + 1
      if (inviteLinkMismatch(invite, deployment)) mail.mismatch += 1
    }
  }

  return {
    total: enabled.length,
    entered,
    waiting,
    mail: invitesAvailable ? mail : null,
  }
}
