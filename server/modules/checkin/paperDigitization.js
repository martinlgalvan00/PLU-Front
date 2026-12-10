import { createHash } from 'node:crypto'

/**
 * Digitalización de las planillas de contingencia (modo D del operativo).
 *
 * El listado impreso no lleva nada que abra la puerta: cada fila trae una
 * "Ref." que es el `ticket_code` de la entrada (espectador) o `INS-` + los
 * primeros 8 hex del id de la inscripción (competidor). Ver el formato que
 * emite `POST /api/documents/admin/events/:slug/contingency-lists`.
 *
 * Cada fila marcada pasa por la MISMA RPC de ingreso que el QR: un papel no
 * habilita a alguien que la puerta digital rechazaría, y un ingreso ya hecho
 * con el QR sale como conflicto en vez de pisarse.
 */

const REGISTRATION_REF = /^INS-([0-9A-F]{8})$/
const TICKET_REF = /^[A-Z0-9][A-Z0-9-]{2,23}$/
const ARGENTINA_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Argentina/Buenos_Aires',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
// Un minuto de margen por relojes: la hora la anota una persona en papel.
const MAX_FUTURE_MS = 5 * 60 * 1000

/** Normaliza la referencia tipeada. Devuelve null si no es una ref válida. */
export function parsePaperRef(raw) {
  const ref = String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '')
  const registration = REGISTRATION_REF.exec(ref)
  if (registration) return { kind: 'registration', ref, prefix: registration[1].toLowerCase() }
  if (TICKET_REF.test(ref)) return { kind: 'ticket', ref, ticketCode: ref }
  return null
}

export function argentinaDay(date) {
  return ARGENTINA_DAY.format(date)
}

/**
 * La regla de la cola offline (PLU17) aplicada al papel: solo se registra
 * como ingreso lo marcado HOY. Lo de otra jornada queda a revisión, porque la
 * ventana de la entrada se calcula con la fecha del ingreso.
 */
export function paperMarkTiming(markedAt, now = new Date()) {
  const marked = new Date(markedAt)
  if (!Number.isFinite(marked.getTime())) return 'invalid'
  if (marked.getTime() > now.getTime() + MAX_FUTURE_MS) return 'future'
  return argentinaDay(marked) === argentinaDay(now) ? 'today' : 'other_day'
}

/**
 * La misma regla para una marca sin hora: sólo se sabe el día (AAAA-MM-DD) de
 * la planilla. Hoy registra el ingreso con la hora de la carga; otro día va a
 * revisión; un día que todavía no llegó no se acepta.
 */
export function paperDayTiming(markedDay, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(markedDay ?? ''))) return 'invalid'
  const today = argentinaDay(now)
  if (markedDay > today) return 'future'
  return markedDay === today ? 'today' : 'other_day'
}

/**
 * UUID estable por (planilla, fila): el reenvío de la misma planilla no
 * duplica la telemetría (índice único device_id + client_id).
 */
export function paperClientId(listReference, ref) {
  const hex = createHash('sha256').update(`${listReference}\u0000${ref}`).digest('hex')
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * Busca la credencial de la fila dentro del evento.
 * @returns {Promise<{status: 'found', kind: 'ticket', ticketId, qrToken}
 *   | {status: 'found', kind: 'registration', registrationId}
 *   | {status: 'not_found'} | {status: 'ambiguous'}>}
 */
export async function resolvePaperRef(client, eventId, parsed) {
  if (parsed.kind === 'ticket') {
    const { data, error } = await client
      .from('tickets')
      .select('id, qr_token')
      .eq('event_id', eventId)
      .eq('ticket_code', parsed.ticketCode)
      .limit(2)
    if (error) throw error
    if (!data?.length) return { status: 'not_found' }
    if (data.length > 1) return { status: 'ambiguous' }
    return { status: 'found', kind: 'ticket', ticketId: data[0].id, qrToken: data[0].qr_token }
  }
  // PostgREST no filtra un uuid como texto; el rango por prefijo es el mismo
  // orden que el hexadecimal.
  const { data, error } = await client
    .from('event_registrations')
    .select('id')
    .eq('event_id', eventId)
    .gte('id', `${parsed.prefix}-0000-0000-0000-000000000000`)
    .lte('id', `${parsed.prefix}-ffff-ffff-ffff-ffffffffffff`)
    .limit(2)
  if (error) throw error
  if (!data?.length) return { status: 'not_found' }
  if (data.length > 1) return { status: 'ambiguous' }
  return { status: 'found', kind: 'registration', registrationId: data[0].id }
}

/**
 * Estado del listado en el registro de documentos oficiales. Best-effort: si
 * la tabla no existe todavía en la base, responde 'unknown' y no frena nada.
 */
export async function paperListStatus(client, listReference) {
  if (listReference.startsWith('LOCAL-')) return 'unregistered'
  try {
    const { data, error } = await client
      .from('official_documents')
      .select('id, superseded_by')
      .eq('kind', 'contingency_list')
      .eq('snapshot->>reference', listReference)
      .limit(1)
    if (error) return 'unknown'
    if (!data?.length) return 'unregistered'
    return data[0].superseded_by ? 'superseded' : 'current'
  } catch {
    return 'unknown'
  }
}
