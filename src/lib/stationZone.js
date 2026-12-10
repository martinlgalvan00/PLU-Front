/**
 * Zona del puesto de Seguridad para decidir sin señal.
 *
 * La zona decide qué credencial abre el puesto: en la entrada en calor no pasa
 * un espectador ni el atleta que no compite hoy. Con señal lo decide el
 * servidor; sin señal, el teléfono con la lista. Por eso no alcanza con "no sé
 * la zona = puerta general": un puesto de entrada en calor que abre en una
 * pestaña nueva con el servidor caído dejaba pasar a cualquiera de la lista.
 *
 * Tres valores:
 *   - un alcance (`'athletes_coaches'`, `'gate_tickets'`, …): la zona asignada;
 *   - `null`: la cuenta no tiene zona (puesto general, sin restricción);
 *   - `STATION_ZONE_UNKNOWN`: no se sabe. Sin señal no se aprueba a nadie.
 */
export const STATION_ZONE_UNKNOWN = 'station-zone:unknown'

// Por cuenta y evento: dos cuentas en el mismo teléfono no heredan la zona.
const zoneKey = (eventSlug, accountId) => `plu:station-zone:${eventSlug}:${accountId}`
const NO_ZONE = 'none'

/**
 * La zona según la sesión de la cuenta. La sesión trae `securityZone` con su
 * alcance cuando hay zona, y `null` cuando no. Con `securityZoneId` pero sin
 * el detalle (una lectura que no lo incluyó) no se sabe: no se asume "sin zona".
 */
export function sessionStationZone(session) {
  if (!session || typeof session !== 'object') return STATION_ZONE_UNKNOWN
  const scope = session.securityZone?.scope
  if (typeof scope === 'string' && scope) return scope
  if (!('securityZone' in session) || session.securityZone) return STATION_ZONE_UNKNOWN
  return session.securityZoneId == null ? null : STATION_ZONE_UNKNOWN
}

export function readStationZone(eventSlug, accountId, storage = safeSessionStorage()) {
  if (!eventSlug || !accountId || !storage) return STATION_ZONE_UNKNOWN
  try {
    const saved = storage.getItem(zoneKey(eventSlug, accountId))
    if (saved === NO_ZONE) return null
    return saved || STATION_ZONE_UNKNOWN
  } catch {
    return STATION_ZONE_UNKNOWN
  }
}

export function rememberStationZone(eventSlug, accountId, scope, storage = safeSessionStorage()) {
  if (!eventSlug || !accountId || !storage || scope === STATION_ZONE_UNKNOWN) return
  try {
    storage.setItem(zoneKey(eventSlug, accountId), scope ?? NO_ZONE)
  } catch {
    // Sin almacenamiento la zona vive solo en memoria.
  }
}

/** Zona con la que arranca el puesto: la de la sesión manda sobre lo guardado. */
export function initialStationZone({ eventSlug, accountId, sessionZone, storage }) {
  if (sessionZone !== STATION_ZONE_UNKNOWN && sessionZone !== undefined) return sessionZone
  return readStationZone(eventSlug, accountId, storage)
}

function safeSessionStorage() {
  try {
    return globalThis.sessionStorage ?? null
  } catch {
    return null
  }
}
