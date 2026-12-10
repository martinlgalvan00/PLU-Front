import { competitorAccessWindowKey } from '../../../src/lib/ticketValidityPolicy.js'
import { credentialOpensZone } from '../../../src/services/securityZoneService.js'
import { WARMUP_ZONE_SCOPE } from '../../../src/lib/warmupAccess.js'

/**
 * Veredicto de SOLO LECTURA para el preview del puesto de Seguridad.
 *
 * Antes el preview decía "identificado" (con el sonido de "puede entrar") para
 * cualquier credencial del evento: una entrada cancelada, la captura de un QR
 * que ya entró hoy o un espectador en la entrada en calor abrían la ficha
 * "Cotejá y confirmá" y recién el Confirmar rebotaba. Con la fila apurada la
 * persona pasaba con el pitido.
 *
 * Regla de oro: acá sólo se adelanta un rechazo que el ingreso confirmado
 * (`staff_check_in_ticket` / `staff_check_in_registration`) daría SEGURO.
 * Nunca un falso rechazo: lo que no se puede decidir sin la ventana de acceso
 * del tipo (vigencia, jornada elegida, día trabado) lo sigue decidiendo el
 * commit, que es la autoridad.
 *
 * - Entrada sin pago acreditado → `not_ready` (PLU05, primer chequeo del SQL).
 * - Inscripción que no está `confirmada` → `not_ready` (PLU05, primer chequeo
 *   de `staff_check_in_registration`). Antes abría la ficha y el rechazo
 *   llegaba recién al confirmar.
 * - Credencial que no abre la zona del puesto → `wrong_zone` (PLU16; misma
 *   regla que el SQL: sin scopes es puerta general).
 * - Ya entró en la jornada de hoy → `already_used`. Sólo con la clave
 *   `event_day:<hoy AR>` (o `warmup:event_day:<hoy AR>`): cuando el commit
 *   pasa la vigencia, su clave es exactamente ésa, así que el insert chocaría.
 *   Las claves `once_total` no se miran (dependen del modo de vigencia del
 *   tipo, que esta lectura no trae).
 * - Competidor en la entrada en calor sin turno hoy (`warmup.allowed === false`
 *   con la misma RPC que usa el commit) → `wrong_zone`.
 *
 * Una lectura que falla no rechaza: devuelve `null` y el preview sigue como
 * antes (identifica y el commit decide).
 *
 * @returns {Promise<null | { outcome: string, errorCode: string }>}
 */
export async function stationPreviewVerdict(client, { target, ticket, zoneScope, person, now = new Date() }) {
  if (!target) return null

  if (target.ticketId) {
    if (ticket?.status && ticket.status !== 'pagada') {
      return { outcome: 'not_ready', errorCode: 'PLU05' }
    }
    const scopes = target.holder?.credential_scopes ?? ticket?.credential_scopes ?? null
    if (zoneScope && !credentialOpensZone(scopes, zoneScope)) {
      return { outcome: 'wrong_zone', errorCode: 'PLU16' }
    }
    // Una entrada de un solo uso registra su ingreso con 'once_total', no con
    // la clave del día: sin mirarla, el puesto abría "Cotejá y confirmá" para
    // alguien que ya entró y el rechazo recién llegaba al confirmar.
    const today = competitorAccessWindowKey(now)
    const keys = today ? [today, 'once_total'] : ['once_total']
    if (await hasCheckInWithKey(client, { ticketId: target.ticketId }, keys)) {
      return { outcome: 'already_used', errorCode: 'PLU06' }
    }
    return null
  }

  if (target.registrationId) {
    const warmup = zoneScope === WARMUP_ZONE_SCOPE
    if (warmup && person?.warmup && person.warmup.allowed === false) {
      return { outcome: 'wrong_zone', errorCode: 'PLU16' }
    }
    const status = await registrationStatus(client, target.registrationId)
    if (status && status !== 'confirmada') {
      return { outcome: 'not_ready', errorCode: 'PLU05' }
    }
    const today = competitorAccessWindowKey(now)
    const key = today ? (warmup ? `warmup:${today}` : today) : null
    if (key && (await hasCheckInWithKey(client, { registrationId: target.registrationId }, key))) {
      return { outcome: 'already_used', errorCode: 'PLU06' }
    }
  }
  return null
}

async function hasCheckInWithKey(client, { ticketId = null, registrationId = null }, key) {
  const keys = (Array.isArray(key) ? key : [key]).filter(Boolean)
  if (!client?.from || (!ticketId && !registrationId) || keys.length === 0) return false
  try {
    let query = client.from('check_ins').select('id')
    query = ticketId ? query.eq('ticket_id', ticketId) : query.eq('registration_id', registrationId)
    const { data, error } = await query.in('access_window_key', keys).limit(1)
    if (error || !Array.isArray(data)) return false
    return data.length > 0
  } catch {
    return false
  }
}

/** Estado de la inscripción; `null` si no se pudo leer (el commit decide). */
async function registrationStatus(client, registrationId) {
  if (!client?.from || !registrationId) return null
  try {
    const { data, error } = await client
      .from('event_registrations')
      .select('status')
      .eq('id', registrationId)
      .maybeSingle()
    if (error || !data) return null
    return typeof data.status === 'string' ? data.status : null
  } catch {
    return null
  }
}
