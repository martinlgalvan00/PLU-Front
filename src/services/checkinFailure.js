import { ApiError } from '../lib/api.js'

/**
 * Por qué falló un pedido de la puerta (resolver un QR o admitir un ingreso).
 *
 * `api.js` envuelve toda caída de red o timeout en un `ApiError` con
 * `status: 0`, nunca deja pasar el `TypeError` de `fetch`. Mirar sólo
 * `instanceof TypeError` hacía que el modo offline no arrancara jamás con un
 * corte real, y que un 429 o un 5xx se leyeran como "credencial no encontrada".
 *
 * - `network`: no hubo respuesta (sin señal, timeout, API caída).
 * - `rate_limited` / `server`: respondió, pero no es un veredicto sobre el QR.
 * - `auth`: la sesión del puesto venció o no alcanza el permiso.
 * - `not_found` / `rejected`: veredictos reales del servidor (404 y 409).
 */
export function classifyCheckinFailure(error) {
  if (error instanceof TypeError || error?.name === 'AuthRetryableFetchError') return 'network'
  if (!(error instanceof ApiError)) return 'other'
  const { status } = error
  if (status === 0 || status === 408) return 'network'
  // La sesión está bien: la entrada es de otro evento. Decir "volvé a
  // ingresar" hacía que el puesto cerrara sesión por nada.
  if (status === 403 && ['event_scope', 'event_not_assigned'].includes(error.body?.code)) return 'other_event'
  // Forzar sin el permiso: es un rechazo de este ingreso, no la sesión.
  if (status === 403 && error.body?.code === 'override_forbidden') return 'rejected'
  if (status === 401 || status === 403) return 'auth'
  // El primer envío de esta misma clave sigue en curso en la base: se
  // reintenta con la misma clave (no es un veredicto sobre el QR).
  if (status === 409 && error.body?.code === 'operation_pending') return 'server'
  if (status === 404) return 'not_found'
  if (status === 409) return 'rejected'
  if (status === 429) return 'rate_limited'
  if (status >= 500) return 'server'
  return 'other'
}

/**
 * Con el motor de acreditación: el primer envío de esta misma clave todavía
 * no terminó en la base. No es un rechazo del QR (puede terminar aceptado):
 * las acciones de puerta lo dejan subir para que `runDoorAttempts` reintente
 * con la misma clave, en vez de mostrarlo como "sin pago".
 */
export function isPendingOperation(error) {
  return error instanceof ApiError && error.status === 409 && error.body?.code === 'operation_pending'
}

/** El pedido puede reintentarse o resolverse con la lista local sin mentirle al operador. */
export function isRetryableCheckinFailure(error) {
  return ['network', 'rate_limited', 'server'].includes(classifyCheckinFailure(error))
}

/**
 * Un 409 del check-in sólo significa "alguien ya lo hizo pasar" cuando es
 * PLU06. Vencido, no vigente, zona incorrecta o sin pago también llegan como
 * 409 y NO son un conflicto de carrera entre dispositivos.
 */
export function isAlreadyAdmittedConflict(error) {
  const code = error?.body?.code
  if (code) return code === 'PLU06'
  return Boolean(error?.body?.alreadyUsed)
}

/** El pedido no tuvo respuesta dentro de su tope (api.js o `withDoorDeadline`). */
export function isDoorTimeout(error) {
  return error instanceof ApiError && error.status === 0 && Number.isFinite(error.body?.timeoutMs)
}

/**
 * Un ingreso que ya estaba registrado por ESTA cuenta, visto en un reintento
 * del mismo intento o al reenviar la cola offline: es el propio ingreso cuya
 * respuesta se perdió, no un QR usado por otro. `checkIn` es el detalle que
 * manda el servidor con el PLU06 (`{ at, gate, byCurrentAccount }`).
 */
export function isOwnLostAdmission(checkIn, { retried = false } = {}) {
  // La misma cuenta en otro teléfono no es "mi respuesta perdida": es otro
  // ingreso (el servidor lo dice con `byThisDevice: false`).
  return Boolean(retried) && checkIn?.byCurrentAccount === true && checkIn?.byThisDevice !== false
}

/** Detalle del ingreso con el que chocó un PLU06, normalizado. */
export function existingCheckIn(error) {
  const raw = error?.body?.checkIn
  if (!raw || typeof raw !== 'object') return null
  return {
    at: typeof raw.at === 'string' ? raw.at : null,
    gate: typeof raw.gate === 'string' ? raw.gate : null,
    byCurrentAccount: raw.byCurrentAccount === true,
    byThisDevice: typeof raw.byThisDevice === 'boolean' ? raw.byThisDevice : null,
  }
}

/** El servidor deja para revisión un ingreso offline de otra jornada (PLU17). */
export function isOfflineReviewRejection(error) {
  return error?.status === 409 && error?.body?.code === 'PLU17'
}
