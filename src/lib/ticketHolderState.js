import { firstEntryDayWindow, TICKET_ACCESS_POLICY_MODE } from './ticketValidityPolicy.js'
import { TICKET_VALIDITY_STATUS, ticketValidityStatus } from './ticketValidity.js'
import { credentialSharesGateAndWarmup, isWarmupWindowKey } from './ticketEntryZone.js'

export const HOLDER_CREDENTIAL_STATE = Object.freeze({
  LIVE: 'live',
  USED: 'used',
  EXPIRED: 'expired',
})

function validityModeOf(ticket) {
  return ticket?.qr_validity_mode ?? ticket?.qrValidityMode ?? ticket?.validityMode ?? null
}

function activatedAtOf(ticket) {
  return ticket?.access_activated_at ?? ticket?.accessActivatedAt ?? null
}

/**
 * Si ESTA credencial registró un ingreso. `null` cuando la lectura no trajo
 * los ingresos (payload viejo): ahí se conserva la regla anterior.
 */
export function credentialEntryAt(ticket) {
  const direct = ticket?.checked_in_at ?? ticket?.checkedInAt
  if (direct) return direct
  const rows = ticket?.check_ins ?? ticket?.checkIns
  if (!Array.isArray(rows)) return null
  const times = rows
    .map((row) => row?.scanned_at ?? row?.scannedAt)
    .filter(Boolean)
    .sort()
  return times[0] ?? ''
}

/** El último ingreso de ESTA credencial (el de hoy, en un pase de varios días). */
export function credentialLastEntryAt(ticket) {
  const direct = ticket?.last_checked_in_at ?? ticket?.lastCheckedInAt
  if (direct) return direct
  const rows = ticket?.check_ins ?? ticket?.checkIns
  if (!Array.isArray(rows)) return ticket?.checked_in_at ?? ticket?.checkedInAt ?? null
  const times = rows
    .map((row) => row?.scanned_at ?? row?.scannedAt)
    .filter(Boolean)
    .sort()
  return times[times.length - 1] ?? null
}

/**
 * Excepción de acceso que cargó el staff ("Habilitar acceso"): una ventana
 * propia que la puerta mira antes que la regla del tipo. null si no hay.
 */
export function ticketAccessOverride(ticket) {
  const enabled = ticket?.access_override_enabled ?? ticket?.accessOverrideEnabled
  const from = ticket?.access_override_valid_from ?? ticket?.accessOverrideValidFrom ?? null
  const until = ticket?.access_override_valid_until ?? ticket?.accessOverrideValidUntil ?? null
  if (enabled === false || !from || !until) return null
  const fromMs = new Date(from).getTime()
  const untilMs = new Date(until).getTime()
  if (!Number.isFinite(fromMs) || !Number.isFinite(untilMs) || untilMs <= fromMs) return null
  return { validFrom: from, validUntil: until, fromMs, untilMs }
}

/**
 * Un QR que abre la puerta y la entrada en calor (pase de entrenador de un
 * solo QR, 20280131) sigue sirviendo después de entrar por la puerta: todavía
 * le queda el calor. Se agota con los dos ingresos. `null` si la lectura no
 * trajo los ingresos con su clave: ahí manda la regla de siempre.
 */
function sharedCredentialSpent(ticket) {
  const scopes = ticket?.credential_scopes ?? ticket?.credentialScopes
  if (!credentialSharesGateAndWarmup(scopes)) return null
  const rows = ticket?.check_ins ?? ticket?.checkIns
  if (!Array.isArray(rows)) return null
  const keys = rows.map((row) => row?.access_window_key ?? row?.accessWindowKey)
  if (keys.some((key) => key === undefined)) return null
  return keys.some((key) => !isWarmupWindowKey(key)) && keys.some((key) => isWarmupWindowKey(key))
}

/**
 * Qué ve el dueño de la credencial.
 * Un día trabado y todavía vigente es "ya la usaste": el QR no se vuelve a mostrar.
 * El día siguiente, aunque no hayan pasado 24 horas, es "credencial vencida".
 *
 * Con dos QRs en la misma compra (Espectador + ENTRENADOR) el primer ingreso
 * de cualquiera fija el día de los dos, pero "usada" es sólo la que entró: la
 * otra sigue viva ese día, porque todavía tiene que mostrarse en su puesto.
 */
export function holderCredentialState(ticket, now = new Date()) {
  const clock = now instanceof Date ? now : new Date(now)
  const mode = validityModeOf(ticket)
  const activatedAt = activatedAtOf(ticket)

  // Dentro de la ventana de la excepción vale lo que dice la excepción: un
  // ingreso más. Sin esto, el pase de 1 día usado el sábado y habilitado el
  // domingo seguía diciendo "Credencial vencida" y escondía el QR que abre.
  const override = ticketAccessOverride(ticket)
  if (override && clock.getTime() >= override.fromMs && clock.getTime() < override.untilMs) {
    const lastEntry = credentialLastEntryAt(ticket)
    const lastMs = lastEntry ? new Date(lastEntry).getTime() : NaN
    return Number.isFinite(lastMs) && lastMs >= override.fromMs
      ? HOLDER_CREDENTIAL_STATE.USED
      : HOLDER_CREDENTIAL_STATE.LIVE
  }

  if (mode === TICKET_ACCESS_POLICY_MODE.FIRST_ENTRY_DAY && activatedAt) {
    const window = firstEntryDayWindow(activatedAt)
    if (!window) return HOLDER_CREDENTIAL_STATE.LIVE
    if (clock.getTime() >= window.validUntil.getTime()) return HOLDER_CREDENTIAL_STATE.EXPIRED
    const shared = sharedCredentialSpent(ticket)
    if (shared !== null) return shared ? HOLDER_CREDENTIAL_STATE.USED : HOLDER_CREDENTIAL_STATE.LIVE
    // '' = se leyeron los ingresos y esta credencial no tiene ninguno.
    return credentialEntryAt(ticket) === ''
      ? HOLDER_CREDENTIAL_STATE.LIVE
      : HOLDER_CREDENTIAL_STATE.USED
  }

  const temporal = ticketValidityStatus(
    {
      validFrom: ticket?.valid_from ?? ticket?.validFrom,
      validUntil: ticket?.valid_until ?? ticket?.validUntil,
    },
    clock,
  )
  if (temporal === TICKET_VALIDITY_STATUS.EXPIRED) return HOLDER_CREDENTIAL_STATE.EXPIRED
  return HOLDER_CREDENTIAL_STATE.LIVE
}

export function holderMayShowQr(state) {
  return state === HOLDER_CREDENTIAL_STATE.LIVE
}
