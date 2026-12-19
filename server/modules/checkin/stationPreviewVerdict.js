import { competitorAccessWindowKey } from '../../../src/lib/ticketValidityPolicy.js'
import { credentialOpensZone } from '../../../src/services/securityZoneService.js'
import { WARMUP_ZONE_SCOPE } from '../../../src/lib/warmupAccess.js'
import { WARMUP_WINDOW_PREFIX, ticketZoneWindowKey } from '../../../src/lib/ticketEntryZone.js'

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
 * - La otra credencial de su juego ya entró hoy y esta es la puerta general →
 *   `already_used` (PLU06, una persona por juego: 20280115).
 * - Ya entró en la jornada de hoy → `already_used`. Sólo con la clave
 *   `event_day:<hoy AR>` (o `warmup:event_day:<hoy AR>`): cuando el commit
 *   pasa la vigencia, su clave es exactamente ésa, así que el insert chocaría.
 *   Las claves `once_total` no se miran (dependen del modo de vigencia del
 *   tipo, que esta lectura no trae).
 * - Competidor sin afiliación vigente hoy (si el evento la exige) →
 *   `not_ready` (PLU05, la misma lectura que el commit).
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
    // 12/12 (20280130): en la puerta general, la credencial que no la abre
    // entra con la hermana del juego que sí la abre. Desde acá los chequeos
    // miran a la hermana: es la que registra el ingreso.
    let admitVia = null
    let ticketId = target.ticketId
    if (zoneScope && !credentialOpensZone(scopes, zoneScope)) {
      const sibling = zoneScope === 'gate_tickets' ? await bundleGateSibling(client, target.ticketId) : null
      if (!sibling) return { outcome: 'wrong_zone', errorCode: 'PLU16' }
      admitVia = {
        credentialLabel: sibling.credentialLabel,
        scannedLabel: target.holder?.credential_label ?? ticket?.credential_label ?? null,
      }
      ticketId = sibling.ticketId
    }
    // Una entrada de un solo uso registra su ingreso con 'once_total', no con
    // la clave del día: sin mirarla, el puesto abría "Cotejá y confirmá" para
    // alguien que ya entró y el rechazo recién llegaba al confirmar.
    const today = competitorAccessWindowKey(now)
    const keys = today ? [today, 'once_total'] : ['once_total']
    // Un QR que abre la puerta y la entrada en calor guarda el ingreso al
    // calor con su clave (`warmup:…`, 20280131): en el calor se mira ésa, y
    // el ingreso por la puerta no lo deja "ya usado".
    const zoneKeys = keys.map((key) => ticketZoneWindowKey(key, scopes, zoneScope))
    if (await hasCheckInWithKey(client, { ticketId }, zoneKeys)) {
      return admitVia
        ? { outcome: 'already_used', errorCode: 'PLU06', siblingCredential: admitVia.credentialLabel }
        : { outcome: 'already_used', errorCode: 'PLU06' }
    }
    // Un juego es UNA persona en la puerta general (20280115): si otra
    // credencial del juego QUE ABRE LA GENERAL ya entró hoy, el commit da
    // PLU06 "ya ingresó con su credencial …". El ENTRENADOR que sólo abre el
    // calor no cuenta (20280123): su Espectador sigue pasando. Uno que abre
    // las dos zonas cuenta aunque haya entrado por el calor (`warmup:…`,
    // 20280131): es la misma persona. La ficha dice lo mismo que el commit,
    // sin esperar a "Confirmar".
    if (admitVia || effectiveZone(scopes, zoneScope) === 'gate_tickets') {
      const sibling = await siblingEntered(client, ticketId, [
        ...keys,
        ...keys.map((key) => `${WARMUP_WINDOW_PREFIX}${key}`),
      ])
      if (sibling) {
        return {
          outcome: 'already_used',
          errorCode: 'PLU06',
          ...(sibling.credentialLabel ? { siblingCredential: sibling.credentialLabel } : {}),
        }
      }
    }
    return admitVia ? { outcome: 'identified', admitVia } : null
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
    // Afiliación vencida o inactiva: el commit la rechaza con PLU05 (misma
    // regla que staff_check_in_registration, 20271208). Antes la ficha abría
    // "Cotejá y confirmá" y el rojo llegaba al confirmar.
    if (await membershipLapsed(client, target.registrationId, argentinaDate(today))) {
      return { outcome: 'not_ready', errorCode: 'PLU05', reason: 'membership_lapsed' }
    }
    const key = today ? (warmup ? `warmup:${today}` : today) : null
    if (key && (await hasCheckInWithKey(client, { registrationId: target.registrationId }, key))) {
      return { outcome: 'already_used', errorCode: 'PLU06' }
    }
  }
  return null
}

/** Como el SQL: una credencial sin scopes abre la puerta general. */
function opensGeneralGate(scopes) {
  return !Array.isArray(scopes) || scopes.length === 0 || scopes.includes('gate_tickets')
}

/** Misma regla que plu_private.ticket_effective_zone: sin puesto, la puerta general si la abre. */
function effectiveZone(scopes, zoneScope) {
  if (zoneScope) return zoneScope
  const list = Array.isArray(scopes) && scopes.length > 0 ? scopes : ['gate_tickets']
  return list.includes('gate_tickets') ? 'gate_tickets' : list[0]
}

/**
 * ¿Otra credencial del mismo juego (mismo `bundle_id` y tipo) que abre la
 * puerta general ya registró un ingreso con alguna de estas claves? Misma
 * lectura que plu_private.ticket_bundle_sibling_entry (20280123): sin scopes
 * cuenta como puerta general. Si algo falla, no rechaza.
 */
async function siblingEntered(client, ticketId, keys) {
  if (!client?.from || !ticketId || keys.length === 0) return null
  try {
    const own = await client.from('tickets').select('id, bundle_id, ticket_type_id').eq('id', ticketId).limit(1)
    const bundle = own?.data?.[0]
    if (own?.error || !bundle?.bundle_id) return null
    const siblings = await client
      .from('tickets')
      .select('id, credential_label, credential_scopes')
      .eq('bundle_id', bundle.bundle_id)
      .eq('ticket_type_id', bundle.ticket_type_id)
      .limit(10)
    const others = (siblings?.data ?? []).filter(
      (row) => row.id !== ticketId && opensGeneralGate(row.credential_scopes),
    )
    if (siblings?.error || others.length === 0) return null
    const entered = await client
      .from('check_ins')
      .select('ticket_id')
      .in('ticket_id', others.map((row) => row.id))
      .in('access_window_key', keys)
      .limit(1)
    const hit = entered?.data?.[0]
    if (entered?.error || !hit) return null
    return { credentialLabel: others.find((row) => row.id === hit.ticket_id)?.credential_label ?? null }
  } catch {
    return null
  }
}

/**
 * La credencial del mismo juego (mismo `bundle_id` y tipo) que abre la puerta
 * general, como plu_private.ticket_bundle_gate_sibling (20280130): primero la
 * primaria, después por etiqueta. Null si no hay o si la lectura falla (queda
 * el `wrong_zone` de siempre).
 */
export async function bundleGateSibling(client, ticketId) {
  if (!client?.from || !ticketId) return null
  try {
    const own = await client
      .from('tickets')
      .select('id, bundle_id, ticket_type_id, credential_scopes')
      .eq('id', ticketId)
      .limit(1)
    const bundle = own?.data?.[0]
    if (own?.error || !bundle?.bundle_id) return null
    // La escaneada ya abre la puerta general: no hay a quién redirigir.
    if (Array.isArray(bundle.credential_scopes) && opensGeneralGate(bundle.credential_scopes)) return null
    const siblings = await client
      .from('tickets')
      .select('id, credential_label, credential_scopes, is_primary_credential')
      .eq('bundle_id', bundle.bundle_id)
      .eq('ticket_type_id', bundle.ticket_type_id)
      .limit(10)
    if (siblings?.error) return null
    const [first] = (siblings?.data ?? [])
      .filter((row) => row.id !== ticketId && opensGeneralGate(row.credential_scopes))
      .sort(
        (a, b) =>
          Number(Boolean(b.is_primary_credential)) - Number(Boolean(a.is_primary_credential)) ||
          String(a.credential_label ?? '').localeCompare(String(b.credential_label ?? '')) ||
          String(a.id).localeCompare(String(b.id)),
      )
    return first ? { ticketId: first.id, credentialLabel: first.credential_label ?? null } : null
  } catch {
    return null
  }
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

/** `event_day:AAAA-MM-DD` → `AAAA-MM-DD` (fecha argentina de hoy). */
function argentinaDate(windowKey) {
  const match = /^event_day:(\d{4}-\d{2}-\d{2})$/.exec(String(windowKey ?? ''))
  return match ? match[1] : null
}

/**
 * ¿El competidor NO tiene una afiliación vigente hoy, en un evento que la
 * exige? Misma regla que staff_check_in_registration: alguna afiliación
 * `activa` con inicio ≤ hoy (sin inicio, vale) y vencimiento ≥ hoy (sin
 * vencimiento, NO vale); `requires_membership` nulo cuenta como sí. Fechas
 * argentinas. Cualquier lectura que falle devuelve false: decide el commit.
 */
async function membershipLapsed(client, registrationId, today) {
  if (!client?.from || !registrationId || !today) return false
  try {
    const registration = await client
      .from('event_registrations')
      .select('athlete_id, event_id')
      .eq('id', registrationId)
      .limit(1)
    const row = registration?.data?.[0]
    if (registration?.error || !row?.athlete_id || !row?.event_id) return false
    const event = await client.from('events').select('requires_membership').eq('id', row.event_id).limit(1)
    if (event?.error || !event?.data?.[0]) return false
    if (event.data[0].requires_membership === false) return false
    const memberships = await client
      .from('memberships')
      .select('start_date, expiration_date')
      .eq('athlete_id', row.athlete_id)
      .eq('status', 'activa')
      .limit(50)
    if (memberships?.error || !Array.isArray(memberships?.data)) return false
    const current = memberships.data.some(
      (membership) =>
        String(membership.start_date ?? today).slice(0, 10) <= today &&
        membership.expiration_date != null &&
        String(membership.expiration_date).slice(0, 10) >= today,
    )
    return !current
  } catch {
    return false
  }
}
