import { auditFingerprint } from '../audit/operationalAuditWriter.js'
import { PRIMARY_ORGANIZATION_ID } from '../../lib/organizations.js'

const VALID_OUTCOMES = new Set([
  'checked_in',
  'ready',
  'already_used',
  'not_ready',
  'not_found',
  'invalid',
  'wrong_zone',
  'not_yet_valid',
  'expired',
  'no_registration',
  // "No pasa" del puesto de Seguridad (20280108100000).
  'denied_by_staff',
])
const VALID_KINDS = new Set(['ticket', 'registration', 'unknown'])

// Reloj del dispositivo, no del servidor: se acota antes de insertar. Un
// timestamp futuro rompería el histograma por hora del informe; uno viejo es
// casi siempre un reloj mal puesto, no un escaneo real de hace una semana.
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000
const MAX_PAST_SKEW_MS = 7 * 24 * 60 * 60 * 1000
const VALID_VALIDITY_STATUSES = new Set(['unknown', 'upcoming', 'valid', 'expired'])

function clampScannedAt(value) {
  const now = Date.now()
  const parsed = value ? new Date(value).getTime() : NaN
  if (!Number.isFinite(parsed)) return new Date(now).toISOString()
  if (parsed > now + MAX_FUTURE_SKEW_MS) return new Date(now).toISOString()
  if (parsed < now - MAX_PAST_SKEW_MS) return new Date(now).toISOString()
  return new Date(parsed).toISOString()
}

/** Sólo persiste contexto temporal no sensible, calculado por el servidor. */
function validityMetadata(value) {
  const validity = value?.validity
  if (!validity || !VALID_VALIDITY_STATUSES.has(validity.status)) return {}

  const timestamp = (candidate) => {
    const parsed = candidate ? new Date(candidate).getTime() : NaN
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null
  }
  const seconds = (candidate) => {
    const numeric = Number(candidate)
    return Number.isInteger(numeric) && numeric >= 0 && numeric <= 366 * 24 * 60 * 60
      ? numeric
      : null
  }

  return {
    validity: {
      status: validity.status,
      validFrom: timestamp(validity.validFrom),
      validUntil: timestamp(validity.validUntil),
      remainingSeconds: seconds(validity.remainingSeconds),
      expiredForSeconds: seconds(validity.expiredForSeconds),
    },
  }
}

/** Motivo de una excepción de ingreso. No acepta QR ni documento al lado. */
function overrideMetadata(value) {
  const override = value?.override
  if (!override || (override.force !== 'validity' && override.force !== 'zone')) return {}
  const reason =
    typeof override.reason === 'string'
      ? override.reason.replace(/\p{Cc}/gu, '').trim().slice(0, 500)
      : ''
  if (reason.length < 8) return {}
  return { override: { force: override.force, reason } }
}

/**
 * Origen papel (planilla de contingencia digitalizada): referencia del
 * listado, iniciales del operador y observación. Sin nombre ni documento.
 */
function paperMetadata(value) {
  const paper = value?.paper
  if (!paper || typeof paper !== 'object') return {}
  const clean = (text, max) =>
    typeof text === 'string' ? text.replace(/\p{Cc}/gu, '').trim().slice(0, max) : ''
  const listReference = clean(paper.listReference, 80)
  if (!listReference) return {}
  // Sin hora anotada no hay instante: `new Date(null)` daría 1970.
  const markedAt = paper.markedAt ? new Date(paper.markedAt) : new Date(NaN)
  return {
    paper: {
      listReference,
      listStatus: ['current', 'superseded', 'unregistered', 'unknown'].includes(paper.listStatus)
        ? paper.listStatus
        : 'unknown',
      ref: clean(paper.ref, 24),
      markedAt: Number.isFinite(markedAt.getTime()) ? markedAt.toISOString() : null,
      // Marca sin hora: queda el día de la planilla y la señal de que la hora
      // no se anotó. La hora del registro es la de la carga, no una inventada.
      ...(paper.timeUnknown === true
        ? { timeUnknown: true, markedDay: /^\d{4}-\d{2}-\d{2}$/.test(paper.markedDay) ? paper.markedDay : null }
        : {}),
      operator: clean(paper.operator, 12) || null,
      note: clean(paper.note, 200) || null,
      // Fila de otra jornada: si fijó (o no pudo fijar) el día de un pase de 1 día.
      ...(paper.dayLocked === true ? { dayLocked: true } : {}),
      ...(paper.dayLockFailed === true ? { dayLockFailed: true } : {}),
      ...(paper.dayConflict === true
        ? { dayConflict: true, lockedDay: String(paper.lockedDay ?? '').slice(0, 10) }
        : {}),
    },
  }
}

/**
 * Cómo se ubicó a la persona cuando no fue por el QR: búsqueda por DNI en el
 * puesto (tipeado o leído del documento). Sólo la vía y una huella con clave
 * (HMAC), nunca el número.
 */
const LOOKUP_VIAS = new Set(['dni_typed', 'dni_barcode'])
function lookupMetadata(value) {
  const lookup = value?.lookup
  if (!lookup || !LOOKUP_VIAS.has(lookup.via)) return {}
  const fingerprint = typeof lookup.fingerprint === 'string' && /^[0-9a-f]{16,64}$/.test(lookup.fingerprint)
    ? lookup.fingerprint
    : null
  return { lookup: { via: lookup.via, fingerprint } }
}

/**
 * Teléfono del puesto que hizo un ingreso en vivo (`station:<id>`). La cola sin
 * señal ya lo guarda en `device_id`; el ingreso en vivo no puede usar esa
 * columna (es parte de la clave única de la cola), así que va acá.
 */
function stationDeviceMetadata(value) {
  const device = value?.stationDevice
  if (typeof device !== 'string' || !/^station:[A-Za-z0-9._:-]{1,112}$/.test(device)) return {}
  return { stationDevice: device }
}

/**
 * Fila lista para insertar en `checkin_scan_events`. Nunca guarda el token
 * crudo del QR (es una credencial al portador) ni nombre/DNI -- sólo el
 * fingerprint y los FKs, en la misma lógica que dejó de exponer DNI en la
 * proyección pública del QR (checkinScanService.js).
 */
export function buildScanEventRow({
  eventId,
  outcome,
  kind = 'unknown',
  evidence,
  ticketId = null,
  registrationId = null,
  qrToken = null,
  gate = null,
  zoneScope = null,
  actorLabel = null,
  deviceId = null,
  clientId = null,
  offline = false,
  errorCode = null,
  scannedAt = null,
  metadata = {},
  organizationId = PRIMARY_ORGANIZATION_ID,
} = {}) {
  if (!eventId || !VALID_OUTCOMES.has(outcome) || (evidence !== 'server' && evidence !== 'operator')) {
    return null
  }
  return {
    organization_id: organizationId,
    event_id: eventId,
    outcome,
    kind: VALID_KINDS.has(kind) ? kind : 'unknown',
    evidence,
    ticket_id: ticketId,
    registration_id: registrationId,
    qr_fingerprint: qrToken ? auditFingerprint(qrToken) : null,
    gate: gate ? String(gate).slice(0, 80) : null,
    zone_scope: zoneScope ? String(zoneScope).slice(0, 80) : null,
    actor_label: actorLabel ? String(actorLabel).slice(0, 200) : null,
    device_id: deviceId ? String(deviceId).slice(0, 120) : null,
    client_id: clientId || null,
    offline: Boolean(offline),
    error_code: errorCode ? String(errorCode).slice(0, 20) : null,
    scanned_at: clampScannedAt(scannedAt),
    metadata: {
      ...validityMetadata(metadata),
      ...overrideMetadata(metadata),
      ...paperMetadata(metadata),
      ...lookupMetadata(metadata),
      ...stationDeviceMetadata(metadata),
    },
  }
}

function legacyDeniedByStaffRow(row) {
  if (row.outcome !== 'denied_by_staff') return row
  return { ...row, outcome: 'invalid', error_code: row.error_code ?? 'denied_by_staff' }
}

/**
 * Inserta filas de telemetría de escaneo. Nunca lanza -- un rastro de puerta
 * perdido es un incidente observable (queda en el log), no un motivo para
 * fallar el check-in real o la respuesta al operador.
 */
export async function recordScanEvents(client, rows) {
  const built = (rows ?? []).map(buildScanEventRow).filter(Boolean)
  if (!client || typeof client.from !== 'function' || built.length === 0) return false

  try {
    // upsert + ignoreDuplicates en vez de insert: un lote reenviado por el
    // dispositivo (perdió la respuesta 202, reintenta) no duplica filas --
    // `checkin_scan_events_device_client_idx` es el target de ON CONFLICT.
    // Las filas server-autoritativas van con device_id/client_id nulos, y en
    // Postgres cada NULL es distinto de cualquier otro: nunca chocan entre sí.
    const write = (rowsToWrite) =>
      client
        .from('checkin_scan_events')
        .upsert(rowsToWrite, { onConflict: 'device_id,client_id', ignoreDuplicates: true })
        .select('id')
    let result = await write(built)
    // Base sin 20280108100000: el CHECK de `outcome` todavía no conoce
    // `denied_by_staff` (23514) y tiraba el lote entero. El "No pasa" se
    // guarda como rechazo (`invalid`) con el motivo en `error_code`, para que
    // la decisión del puesto no se pierda de la auditoría.
    if (result?.error?.code === '23514' && built.some((row) => row.outcome === 'denied_by_staff')) {
      result = await write(built.map(legacyDeniedByStaffRow))
    }
    if (result?.error) throw result.error
    return true
  } catch (error) {
    console.error('[checkin] no se pudo registrar la telemetría de escaneo', {
      count: built.length,
      message: error?.message ?? String(error),
    })
    return false
  }
}

export async function recordScanEvent(client, row) {
  return recordScanEvents(client, [row])
}
