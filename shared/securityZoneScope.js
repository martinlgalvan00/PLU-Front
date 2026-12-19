/**
 * Zona "control de ingreso": una segunda puerta que está después de la
 * principal (12/12, Pitbull: el puesto "Puerta" rechazaba como "Ya ingresó" a
 * cada competidor que había entrado minutos antes por la Puerta principal).
 *
 * Para validar y registrar ingresos es la puerta general: abre las mismas
 * credenciales y quien todavía no entró hoy entra por acá. Lo único distinto
 * es el "ya ingresó": si fue hoy, por cualquier puerta, pasa en verde sin
 * escribir nada. Las RPC de la base no conocen este alcance: todo lo que
 * valida o registra recibe `checkinZoneScope(...)`.
 */
export const GATE_CONTROL_SCOPE = 'gate_control'

const DOOR_TIME_ZONE = 'America/Argentina/Buenos_Aires'

export function isGateControl(scope) {
  return scope === GATE_CONTROL_SCOPE
}

/** El alcance con el que se valida y se registra el ingreso. */
export function checkinZoneScope(scope) {
  return isGateControl(scope) ? 'gate_tickets' : (scope ?? null)
}

function doorDay(date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: DOOR_TIME_ZONE }).format(date)
}

/** ¿El ingreso anterior fue hoy, en el día de la sede? Sin hora, no se afirma. */
export function enteredToday(at, now = new Date()) {
  const when = at ? new Date(at) : null
  if (!when || Number.isNaN(when.getTime())) return false
  return doorDay(when) === doorDay(now)
}

/**
 * Zona del pesaje ("Pesaje" en las zonas sugeridas): sólo competidores.
 * 12/12, Pitbull: el control del pesaje escaneó 81 atletas que ya habían
 * entrado por la puerta y a todos les salió "Ya ingresó".
 */
export const WEIGH_IN_SCOPE = 'athletes_only'

/**
 * ¿Este puesto está después de la puerta? En el control de ingreso y en el
 * pesaje, quien ya entró hoy (por cualquier puerta) pasa en verde en vez de
 * "Ya ingresó". Un ingreso de otro día sigue sin pasar.
 */
export function verifiesTodaysEntry(scope) {
  return isGateControl(scope) || scope === WEIGH_IN_SCOPE
}

/**
 * ¿Este puesto ofrece «Dejar reingresar» a quien ya entró hoy? (13/12,
 * Pitbull: 101 atletas rebotaron con "ya usado" al volver a entrar el mismo
 * día). Sólo la puerta: un puesto sin zona o de puerta general. El control
 * de ingreso y el pesaje ya pasan en verde a quien entró hoy; la entrada en
 * calor tiene su propio ingreso del día. El reingreso no escribe otro
 * ingreso: queda en la auditoría (20280201100000).
 */
export function offersSameDayReentry(scope) {
  return scope == null || scope === 'gate_tickets'
}
