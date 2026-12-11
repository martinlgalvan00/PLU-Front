/**
 * loginFallback.js — PLU ARG
 *
 * El login prueba primero la cuenta de staff y, si no entra, la de atleta
 * (mismo formulario). Esto decide cuándo vale la pena el segundo intento.
 */

// Respuestas que el servidor da recién con la contraseña de staff ya
// validada: la persona es esa cuenta de puerta, y lo que le pasa es eso.
const DOOR_ACCOUNT_VERDICTS = new Set(['security_access_expired', 'temp_password_expired'])

/**
 * @param {{status?: number, body?: {code?: string}}} error  El error del login de staff.
 * @param {{eventSlug?: string}} credentials  Lo que se mandó (con `eventSlug` desde la puerta).
 */
export function shouldTryAthleteLogin(error, credentials) {
  if (error?.status !== 401 && error?.status !== 429) return false
  const fromDoor = Boolean(credentials?.eventSlug)
  // Desde la puerta un 429 se muestra tal cual: caer al atleta lo tapaba con
  // "credenciales inválidas".
  if (fromDoor && error.status === 429) return false
  // Acceso vencido o invitación vencida: caer al atleta mostraba
  // "credenciales inválidas" (y la persona reintentaba creyendo que tipeó
  // mal) o, con la clave de atleta, dejaba una sesión de ATLETA en la puerta
  // (auditoría 10/12).
  if (fromDoor && DOOR_ACCOUNT_VERDICTS.has(error?.body?.code)) return false
  return true
}
