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

/**
 * Estado resumido de una persona del equipo de puerta, para saber ANTES del
 * evento a quién hay que destrabar (12/12: dos personas no podían entrar y
 * nadie lo supo hasta que llegaron a la puerta).
 *
 * - `ready`: ya entró al menos una vez en el sitio oficial.
 * - `waiting`: tiene acceso vigente y todavía no entró (o solo entró en la
 *   preview de dev, que el día del evento no es la puerta).
 * - `bounced`: el mail de acceso no llegó y todavía no entró.
 * - `no_access`: cuenta desactivada, sin acceso emitido o con el acceso vencido.
 *
 * Null mientras no hay datos de actividad: la pantalla no inventa un estado.
 */
export const DOOR_READINESS_STATES = ['ready', 'waiting', 'bounced', 'no_access']

function enteredOfficialSite(lastLoginAt, lastLogin) {
  return Boolean(lastLoginAt) && lastLogin?.deployment !== 'preview'
}

export function doorAccountReadiness(user, activity, now = Date.now()) {
  if (user?.status !== 'active') return 'no_access'
  if (!activity) return null
  if (activity.accessIssued === false) return 'no_access'
  const expiresAt = activity.accessExpiresAt ? Date.parse(activity.accessExpiresAt) : Number.NaN
  if (Number.isFinite(expiresAt) && expiresAt <= now) return 'no_access'
  if (enteredOfficialSite(activity.lastLoginAt ?? activity.firstLoginAt, activity.lastLogin)) return 'ready'
  if (activity.invite?.status === 'failed') return 'bounced'
  return 'waiting'
}

/** Responsable de Seguridad del evento: entra con su clave, sin link propio. */
export function coordinatorReadiness(coordinator) {
  if (coordinator?.status !== 'active') return 'no_access'
  return enteredOfficialSite(coordinator.lastLoginAt, coordinator.lastLogin) ? 'ready' : 'waiting'
}

/** Cuántas personas hay en cada estado; las que no tienen dato no cuentan. */
export function countDoorReadiness(states = []) {
  const counts = Object.fromEntries(DOOR_READINESS_STATES.map((state) => [state, 0]))
  for (const state of states) {
    if (state in counts) counts[state] += 1
  }
  return counts
}
