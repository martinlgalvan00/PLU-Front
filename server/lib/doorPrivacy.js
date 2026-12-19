import { createHash } from 'node:crypto'
import {
  DOOR_PRIVACY_VERSION,
  doorDocumentLast4,
  doorPrivacySalt,
  normalizeDoorDocument,
  normalizeDoorToken,
} from '../../shared/doorPrivacy.js'
import { competitorAccessWindowKey } from '../../src/lib/ticketValidityPolicy.js'
import { isWarmupWindowKey } from '../../src/lib/ticketEntryZone.js'
import { HttpError } from './errors.js'

/**
 * Misma huella que `hashDoorValue` de shared/doorPrivacy.js (SHA-256 hex de
 * `sal:valor`), pero sincrónica: la lista de un torneo grande son miles de
 * filas y en el servidor no hace falta pagar una promesa por cada una.
 */
function doorHash(salt, normalized) {
  if (!normalized) return null
  return createHash('sha256').update(`${salt}:${normalized}`, 'utf8').digest('hex')
}

/**
 * Lista offline para el teléfono de la puerta. Nada de lo que viaja sirve
 * para entrar:
 * - Tokens de atleta y de entrada: huella SHA-256 con sal del evento. Son
 *   UUID v4 (122 bits): la huella no se invierte, y el puesto compara contra
 *   la huella de lo que escaneó.
 * - Código dictado de la entrada: no viaja. Son ~8,9e8 valores y su huella se
 *   recorre en minutos. Sin señal, el puesto busca por nombre o DNI.
 * - Documentos: huella (ofuscación, no secreto) y últimos cuatro.
 * Lo encolado sin token (búsqueda por DNI) se sincroniza por `ticketId` en
 * `POST /checkin/by-ticket/:ticketId`: sólo para el panel (la cuenta de
 * puesto recibe 403), con las mismas reglas que un escaneo y sin forzar.
 */
export function protectCheckinAllowlist(allowlist, eventSlug) {
  const salt = doorPrivacySalt(eventSlug)
  const tickets = (allowlist?.tickets ?? []).map(
    ({ attendeeDni, qrToken, gateCode: _gateCode, ...row }) => ({
      ...row,
      qrHash: doorHash(salt, normalizeDoorToken(qrToken)),
      attendeeDocumentHash: doorHash(salt, normalizeDoorDocument(attendeeDni)),
      attendeeDocumentLast4: doorDocumentLast4(attendeeDni),
    }),
  )
  const registrations = (allowlist?.registrations ?? []).map(
    ({ credentialToken, qrToken, athleteDocument, ...row }) => ({
      ...row,
      credentialHash: doorHash(salt, normalizeDoorToken(credentialToken)),
      qrHash: doorHash(salt, normalizeDoorToken(qrToken)),
      documentHash: doorHash(salt, normalizeDoorDocument(athleteDocument)),
      documentLast4: doorDocumentLast4(athleteDocument),
    }),
  )
  return { tickets, registrations, privacy: { version: DOOR_PRIVACY_VERSION, salt } }
}

/**
 * Lista del puesto de Seguridad. El puesto, por decisión de privacidad
 * (docs/ACCREDITATION_SECURITY.md), no busca por DNI ni por número de socio:
 * solo por el QR o el código de la entrada. Entonces tampoco tiene por qué
 * llevarse esos datos de todo el evento al teléfono. La huella del documento
 * viaja con su sal y sus últimos cuatro: quedan ~10⁴ candidatos por persona,
 * que se recorren al instante. Se quitan la huella, los cuatro dígitos y el
 * número de socio; queda lo que el puesto usa para validar sin señal.
 */
export function stationCheckinAllowlist(protectedList) {
  return {
    ...protectedList,
    tickets: (protectedList?.tickets ?? []).map(
      ({ attendeeDocumentHash: _hash, attendeeDocumentLast4: _last4, ...row }) => row,
    ),
    registrations: (protectedList?.registrations ?? []).map(
      ({ documentHash: _hash, documentLast4: _last4, memberCode: _member, ...row }) => row,
    ),
  }
}

/** Entra en el ETag: un cambio de forma obliga a los puestos a bajarla de nuevo. */
// `warmup1`: la lista trae el dato de entrada en calor (20280107100000).
// `bundle1`: cada entrada trae su juego (`bundleId`) para el freno sin señal.
// `zone1`: un QR con puerta y calor trae su ingreso al calor (`warmupCheckedInAt`).
export const ALLOWLIST_SHAPE_REVISION = `privacy-v${DOOR_PRIVACY_VERSION}-window1-warmup1-bundle1-zone1`

/**
 * La puerta coteja documento, nacimiento y foto sólo de quien tiene
 * inscripción en el evento que está acreditando. Sin ese vínculo, una cuenta
 * de puerta podría recorrer números de socio y leer el padrón entero.
 */
export function limitCredentialIdentity(credential) {
  if (!credential?.athlete || credential.registration) return credential
  const { document_id: _document, birth_date: _birth, photo_path: _photo, ...athlete } =
    credential.athlete
  return { ...credential, athlete }
}

/**
 * Respuesta de la cola del puesto al sincronizar un ingreso. La RPC devuelve la
 * fila entera de la entrada o de la inscripción (token del QR, código de
 * puerta, documento, mail): al escanear en vivo el puesto no recibe nada de
 * eso, y al sincronizar tampoco lo necesita. Lo único que la cola usa es la
 * fila del ingreso, para darlo por registrado, y el veredicto del motor.
 */
export function stationSyncBody(result) {
  const row = result?.checkIn
  return {
    checkIn: row?.id
      ? {
          id: row.id,
          scanned_at: row.scanned_at ?? null,
          gate: row.gate ?? null,
          access_window_key: row.access_window_key ?? null,
        }
      : null,
    ...(result?.accreditation ? { accreditation: result.accreditation } : {}),
  }
}

/**
 * Un ingreso offline se acredita el día que se sincroniza. Si el escaneo fue
 * otra jornada, acreditarlo consumiría el ingreso de hoy: queda para revisión.
 * El cliente ya aplica esta regla; acá la repite el servidor para que un
 * cliente viejo o modificado no la pueda saltear.
 */
export function assertOfflineScanSameDay(offlineScannedAt, now = new Date()) {
  if (typeof offlineScannedAt !== 'string' || offlineScannedAt.length > 40) return
  const scannedAt = new Date(offlineScannedAt)
  if (Number.isNaN(scannedAt.getTime())) return
  if (competitorAccessWindowKey(scannedAt) === competitorAccessWindowKey(now)) return
  throw new HttpError(409, 'Este ingreso sin conexión es de otra jornada: queda para revisión.', {
    code: 'PLU17',
  })
}

// Tope de la hora del escaneo sin señal que manda el teléfono: no más de un
// minuto en el futuro (relojes corridos) ni más vieja que lo que un teléfono
// guarda una cola (48 h, como el reloj de la puerta).
const OFFLINE_SCAN_FUTURE_SKEW_MS = 60_000
const OFFLINE_SCAN_MAX_AGE_MS = 48 * 60 * 60 * 1000

/**
 * Un ingreso sin señal que pasó cuando la entrada valía y llegó cuando ya había
 * vencido (escaneo 23:30, sincronización 00:10). `staff_check_in_ticket` decide
 * con la hora de la sincronización y dice PLU15: la persona ya entró, y
 * cerrarlo como "vencida" borraba su ingreso sin rastro. Queda para revisión
 * (PLU17), como el de otra jornada: el centro de control lo ve.
 *
 * No acredita nada: la vigencia guardada en la entrada puede estar vieja (si
 * se movió una jornada), así que sólo convierte un rechazo en revisión.
 * Devuelve el error de revisión, o null si no corresponde.
 */
export function reviewExpiredOfflineScan(error, ticket, offlineScannedAt, now = new Date()) {
  if (error?.details?.code !== 'PLU15') return null
  if (typeof offlineScannedAt !== 'string' || offlineScannedAt.length > 40) return null
  const scannedAt = Date.parse(offlineScannedAt)
  const from = Date.parse(ticket?.ticket?.valid_from ?? '')
  const until = Date.parse(ticket?.ticket?.valid_until ?? '')
  const current = now.getTime()
  if (!Number.isFinite(scannedAt) || !Number.isFinite(until)) return null
  if (scannedAt > current + OFFLINE_SCAN_FUTURE_SKEW_MS) return null
  if (scannedAt < current - OFFLINE_SCAN_MAX_AGE_MS) return null
  if (Number.isFinite(from) && scannedAt < from) return null
  if (scannedAt >= until) return null
  return new HttpError(
    409,
    'Entró sin señal cuando la entrada valía y venció antes de sincronizar: queda para revisión.',
    { code: 'PLU17', reason: 'expired_after_offline_scan' },
  )
}

/**
 * Quién y cuándo registró el ingreso que choca (PLU06). Si fue esta misma
 * cuenta, el puesto sabe que es su propio ingreso cuya respuesta se perdió
 * y no le dice al titular que su QR ya se usó. Nunca rompe la respuesta: si
 * la lectura falla, el conflicto sale igual, sin el detalle.
 */
/**
 * ¿El último ingreso registrado de esta credencial lo hizo este dispositivo?
 * Sale del rastro de escaneos: la cola sin señal lo guarda en `device_id` y el
 * puesto en vivo en `metadata.stationDevice`. null si el rastro no lo dice.
 */
async function admittedByDevice(client, { ticketId, registrationId, scanTicketId = null }, deviceId) {
  try {
    let query = client.from('checkin_scan_events').select('device_id, metadata').eq('outcome', 'checked_in')
    // 12/12 (20280130): entró con la hermana del juego; el rastro quedó con el
    // QR que se escaneó. Cualquiera de los dos es el ingreso.
    query = ticketId
      ? scanTicketId
        ? query.in('ticket_id', [ticketId, scanTicketId])
        : query.eq('ticket_id', ticketId)
      : query.eq('registration_id', registrationId)
    const { data, error } = await query.order('scanned_at', { ascending: false }).limit(1)
    if (error || !Array.isArray(data) || data.length === 0) return null
    const recorded = data[0].device_id ?? data[0].metadata?.stationDevice ?? null
    return recorded ? recorded === deviceId : null
  } catch {
    return null
  }
}

/**
 * Último ingreso de una entrada o de cualquier credencial de su juego (una
 * persona = un juego: el ENTRENADOR de 1 día queda trabado al día en que entró
 * su Espectador). Es lo que el puesto muestra cuando la base rechaza un pase
 * de 1 día por vencido: "se usó el sáb 12/12 a las 10:32 por Puerta". Sin
 * ingresos, o si la lectura falla, devuelve null y el rechazo sale igual.
 */
export async function describeTicketEntry(client, { ticketId = null } = {}) {
  if (!client?.from || !ticketId) return null
  try {
    let ids = [ticketId]
    const { data: ticket } = await client.from('tickets').select('bundle_id').eq('id', ticketId).maybeSingle()
    if (ticket?.bundle_id) {
      const { data: mates } = await client.from('tickets').select('id').eq('bundle_id', ticket.bundle_id)
      if (Array.isArray(mates) && mates.length) ids = mates.map((mate) => mate.id)
    }
    const { data, error } = await client
      .from('check_ins')
      .select('scanned_at, gate')
      .in('ticket_id', ids)
      .order('scanned_at', { ascending: false })
      .limit(1)
    if (error || !Array.isArray(data) || data.length === 0) return null
    return { at: data[0].scanned_at ?? null, gate: data[0].gate ?? null, byCurrentAccount: false }
  } catch {
    return null
  }
}

/**
 * Último ingreso por la PUERTA de esta misma credencial (o inscripción), sin
 * mirar las otras del juego ni los ingresos 'warmup:' de la entrada en calor.
 * Decide si el puesto ofrece el reingreso del día (20280201100000): el
 * Espectador de alguien que entró con el ENTRENADOR no es un reingreso.
 */
export async function lastOwnGateEntry(client, { ticketId = null, registrationId = null } = {}) {
  if (!client?.from || (!ticketId && !registrationId)) return null
  try {
    let query = client.from('check_ins').select('scanned_at')
    query = ticketId ? query.eq('ticket_id', ticketId) : query.eq('registration_id', registrationId)
    const { data, error } = await query
      .not('access_window_key', 'like', 'warmup:%')
      .order('scanned_at', { ascending: false })
      .limit(1)
    if (error || !Array.isArray(data) || data.length === 0) return null
    return { at: data[0].scanned_at ?? null }
  } catch {
    return null
  }
}

export async function describeExistingCheckIn(
  client,
  { ticketId = null, registrationId = null, warmup = false, userId = null, deviceId = null, scanTicketId = null },
) {
  if (!client?.from || (!ticketId && !registrationId)) return null
  try {
    let query = client.from('check_ins').select('scanned_at, gate, scanned_by_label, access_window_key')
    query = ticketId ? query.eq('ticket_id', ticketId) : query.eq('registration_id', registrationId)
    if (registrationId && !ticketId) {
      query = warmup
        ? query.like('access_window_key', 'warmup:%')
        : query.not('access_window_key', 'like', 'warmup:%')
    }
    const { data, error } = await query.order('scanned_at', { ascending: false }).limit(ticketId ? 5 : 1)
    if (error || !Array.isArray(data) || data.length === 0) return null
    // Una entrada que abre la puerta y la entrada en calor tiene un ingreso por
    // zona (20280131): se describe el de la zona que rechazó. Las de una sola
    // zona no tienen ingresos `warmup:` y quedan como antes.
    const row = ticketId
      ? (data.find((item) => isWarmupWindowKey(item?.access_window_key) === Boolean(warmup)) ?? data[0])
      : data[0]
    const label = String(row.scanned_by_label ?? '')
    const byCurrentAccount = Boolean(userId) && label.startsWith(`${userId}:`)
    // La misma cuenta abierta en dos teléfonos: sin esto, el ingreso del otro
    // teléfono se tomaba por el propio cuya respuesta se perdió y el doble
    // ingreso no quedaba a la vista. Sin dato (pedido sin dispositivo o rastro
    // sin él) no va: se decide como antes.
    const byThisDevice =
      byCurrentAccount && deviceId
        ? await admittedByDevice(client, { ticketId, registrationId, scanTicketId }, deviceId)
        : null
    return {
      at: row.scanned_at ?? null,
      gate: row.gate ?? null,
      byCurrentAccount,
      ...(byThisDevice === null ? {} : { byThisDevice }),
    }
  } catch {
    return null
  }
}
