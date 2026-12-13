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
