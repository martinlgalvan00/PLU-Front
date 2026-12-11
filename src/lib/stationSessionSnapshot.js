/**
 * stationSessionSnapshot.js — PLU ARG
 *
 * El puesto de Seguridad tiene que volver a abrir aunque la pestaña se recargue
 * sin señal (Android descarta pestañas en segundo plano: alcanza con pasar un
 * momento a WhatsApp). La sesión vive en una cookie httpOnly que sólo el
 * servidor puede confirmar; sin red, `/auth/me` no contesta y la app caía al
 * login, que necesita red. La lista y la cola del teléfono quedaban ahí, pero
 * inaccesibles hasta que volviera la señal.
 *
 * Acá se guarda una copia mínima de la cuenta del puesto (sin mail, sin token:
 * la cookie sigue siendo la única credencial) la última vez que el servidor la
 * confirmó. Se usa sólo cuando el servidor no pudo responder (red o 5xx), en la
 * ruta del puesto de ese mismo evento y dentro de su vigencia. No abre nada que
 * el teléfono no tuviera: sin lista guardada el puesto queda en "Sin conexión",
 * y el primer pedido con señal lo vuelve a juzgar el servidor (401 = sesión
 * vencida, que bloquea el puesto conservando la cola).
 */

export const STATION_SNAPSHOT_KEY = 'plu-station-session-v1'
// Igual que la vida máxima de la lista del teléfono: pasado eso, sin servidor
// el puesto no tendría con qué validar.
export const STATION_SNAPSHOT_MAX_AGE_MS = 36 * 60 * 60 * 1000

const SECURITY_ROLE = 'seguridad_plu_arg'

function storage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

/** ¿Es una sesión de puesto que vale la pena recordar? */
export function isStationSession(session) {
  return Boolean(
    session &&
      typeof session === 'object' &&
      session.role === SECURITY_ROLE &&
      session.id &&
      session.id !== 'demo-security' &&
      typeof session.eventSlug === 'string' &&
      session.eventSlug,
  )
}

/** Lo justo para que el puesto se dibuje: quién, qué evento, qué puesto. */
function pickStationFields(session) {
  return {
    id: String(session.id),
    name: typeof session.name === 'string' ? session.name : '',
    role: SECURITY_ROLE,
    roleKey: session.roleKey ?? SECURITY_ROLE,
    roleLabel: session.roleLabel ?? null,
    permissions: Array.isArray(session.permissions)
      ? session.permissions.filter((key) => key === 'admin.checkin.execute')
      : [],
    status: session.status ?? 'active',
    mustChangePassword: false,
    eventId: session.eventId ?? null,
    eventSlug: session.eventSlug,
    scope: 'global',
    eventScoped: false,
    securityZoneId: session.securityZoneId ?? null,
    securityZone: session.securityZone
      ? {
          id: session.securityZone.id ?? null,
          name: session.securityZone.name ?? null,
          scope: session.securityZone.scope ?? null,
          shiftStart: session.securityZone.shiftStart ?? null,
          shiftEnd: session.securityZone.shiftEnd ?? null,
        }
      : null,
  }
}

/**
 * Sigue a `setSession`: una sesión de puesto confirmada se recuerda; cualquier
 * otra cosa (logout, 401, otra cuenta) la borra.
 */
export function rememberStationSession(session, now = Date.now()) {
  const store = storage()
  if (!store) return
  try {
    if (isStationSession(session) && !session.restoredOffline) {
      store.setItem(STATION_SNAPSHOT_KEY, JSON.stringify({ savedAt: now, user: pickStationFields(session) }))
    } else if (!session?.restoredOffline) {
      store.removeItem(STATION_SNAPSHOT_KEY)
    }
  } catch {
    // Almacenamiento lleno o bloqueado: el puesto funciona igual con señal.
  }
}

/**
 * La sesión recordada para abrir el puesto de `eventSlug` sin servidor, o null.
 * Lleva `restoredOffline: true`: no se vuelve a guardar ni pisa la copia.
 */
export function readStationSessionSnapshot(eventSlug, now = Date.now()) {
  if (!eventSlug) return null
  const store = storage()
  if (!store) return null
  try {
    const parsed = JSON.parse(store.getItem(STATION_SNAPSHOT_KEY) ?? 'null')
    const savedAt = Number(parsed?.savedAt)
    const user = parsed?.user
    if (!Number.isFinite(savedAt) || savedAt > now + 5 * 60 * 1000) return null
    if (now - savedAt > STATION_SNAPSHOT_MAX_AGE_MS) return null
    if (!isStationSession(user) || user.eventSlug !== eventSlug) return null
    if (!user.permissions?.includes('admin.checkin.execute')) return null
    return { ...pickStationFields(user), restoredOffline: true }
  } catch {
    return null
  }
}
