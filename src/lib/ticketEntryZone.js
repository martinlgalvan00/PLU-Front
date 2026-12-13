/**
 * Zona del ingreso de una entrada — PLU ARG
 *
 * Una credencial que abre la puerta general y la entrada en calor (el pase de
 * entrenador de un solo QR) da dos ingresos por jornada con el mismo QR: uno
 * por la puerta y otro por el calor. El de la entrada en calor se guarda con
 * su propia clave, `warmup:<clave de la jornada>`, la misma convención que el
 * competidor (`plu_private.warmup_access_window_key`). Así la unicidad de
 * `check_ins` (entrada, clave) deja un ingreso por zona y la regla de una
 * persona por juego en la puerta general no cuenta el del calor.
 *
 * Una credencial de una sola zona (Espectador, o el ENTRENADOR de los pases
 * de dos QR) sigue con la clave de siempre: nada cambia para lo ya emitido.
 *
 * Misma regla que `plu_private.ticket_zone_window_key` (20280131100000).
 * Vive en `lib/` porque la usan el servidor, el puesto y la lista sin señal.
 */

export const TICKET_GATE_SCOPE = 'gate_tickets'
export const TICKET_WARMUP_SCOPE = 'athletes_coaches'
export const WARMUP_WINDOW_PREFIX = 'warmup:'

function scopeList(scopes) {
  return Array.isArray(scopes) && scopes.length > 0 ? scopes : [TICKET_GATE_SCOPE]
}

/** ¿La credencial abre la puerta general Y la entrada en calor? */
export function credentialSharesGateAndWarmup(scopes) {
  const list = scopeList(scopes)
  return list.includes(TICKET_GATE_SCOPE) && list.includes(TICKET_WARMUP_SCOPE)
}

/** ¿Este ingreso es el de la entrada en calor, aparte del de la puerta? */
export function ticketEntryIsWarmupApart(scopes, zoneScope) {
  return zoneScope === TICKET_WARMUP_SCOPE && credentialSharesGateAndWarmup(scopes)
}

/** Clave con que se guarda el ingreso de esta credencial en esta zona. */
export function ticketZoneWindowKey(baseKey, scopes, zoneScope) {
  if (!baseKey) return baseKey ?? null
  return ticketEntryIsWarmupApart(scopes, zoneScope) ? `${WARMUP_WINDOW_PREFIX}${baseKey}` : baseKey
}

/** ¿El ingreso guardado es de la entrada en calor? */
export function isWarmupWindowKey(key) {
  return String(key ?? '').startsWith(WARMUP_WINDOW_PREFIX)
}
