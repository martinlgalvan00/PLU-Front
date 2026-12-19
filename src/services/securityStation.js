import { apiGetMeta, apiRequest } from '../lib/api.js'
import { STATION_ZONE_UNKNOWN } from '../lib/stationZone.js'
import { CHECKIN_SYNC } from '../lib/checkinSyncConfig.js'
import {
  enqueueCheckin,
  findInAllowlist,
  getAllowlist,
  getDeviceId,
  markCheckedInLocally,
  ticketLocalWindowKey,
  withBundleGateSibling,
} from '../lib/offlineCheckinDb.js'
import { prepareCheckinScan } from '../lib/doorSpokenCode.js'
import { looksLikeSignedTicketCredential } from '../../shared/ticketCredential.js'
import { buildOfflineScanResult } from './offlineScanVerdict.js'
import { ticketEntryIsWarmupApart } from '../lib/ticketEntryZone.js'
import { acceptStationManifest, judgeSignedTicketOffline } from './stationSignedOffline.js'
import { enteredToday, offersSameDayReentry } from '../../shared/securityZoneScope.js'

export function loadSecurityStation(eventSlug) {
  return apiRequest(`/api/tickets/checkin/station/${encodeURIComponent(eventSlug)}`, {
    timeoutMs: CHECKIN_SYNC.stationLoadTimeoutMs,
  })
}

/**
 * `idempotencyKey`: la misma en el reescaneo de un código que quedó en duda.
 * Con el motor de acreditación, si el primer envío ya había entrado, el
 * servidor devuelve ESE ingreso (replay) en vez de "ya usada".
 *
 * `preview: true` identifica a la persona sin registrar nada (`identified`):
 * Seguridad coteja la ficha y confirma con un envío normal, que revalida.
 */
/**
 * "No pasa" sobre la ficha: el servidor lo registra en la auditoría
 * (`denied_by_staff`) sin tocar el ingreso.
 */
export function denySecurityStation(eventSlug, code, { typedDni = false } = {}) {
  return apiRequest('/api/tickets/checkin/station', {
    method: 'POST',
    body: JSON.stringify({ eventSlug, code, mode: 'deny', ...(typedDni ? { dniEntry: 'typed' } : {}) }),
    timeoutMs: CHECKIN_SYNC.doorRequestTimeoutMs,
  })
}

/**
 * `typedDni`: el `DNI:<número>` salió de la pestaña DNI (tipeado con el
 * documento en la mano). Lo decide quien llama según de dónde vino el código,
 * nunca por la forma del texto: un QR impreso con el número no lo lleva y el
 * servidor no busca a nadie.
 */
export function scanSecurityStation(
  eventSlug,
  code,
  { idempotencyKey, preview = false, typedDni = false, reenter = false } = {},
) {
  return apiRequest('/api/tickets/checkin/station', {
    method: 'POST',
    body: JSON.stringify({
      eventSlug,
      code,
      deviceId: getDeviceId(),
      // «Dejar reingresar»: no registra otro ingreso (20280201100000).
      ...(reenter ? { mode: 'reenter' } : preview ? { mode: 'preview' } : {}),
      ...(typedDni ? { dniEntry: 'typed' } : {}),
    }),
    timeoutMs: CHECKIN_SYNC.doorRequestTimeoutMs,
    ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
  })
}

/**
 * ¿Esta falla dice que el servidor no está? Sólo eso justifica dejar el puesto
 * validando contra la lista por un rato. "No puedo verificar esta credencial
 * firmada" (503 `TICKET_CREDENTIAL_UNAVAILABLE`) depende de lo que se escaneó:
 * el servidor contestó, y el próximo escaneo tiene que volver a consultarlo.
 * Sin esta distinción, mostrar un QR con el texto "PT1:A" dejaba el puesto
 * 30 s sin ver los ingresos de las otras puertas.
 */
export function stationFailureIsOutage(error) {
  return error?.body?.code !== 'TICKET_CREDENTIAL_UNAVAILABLE'
}

export function securityStationAccessError(error) {
  const code = error?.body?.code
  if (code === 'security_event_closed' || code === 'security_event_missing') return 'closed'
  if (error?.status === 401 || error?.status === 403) return 'session_expired'
  return null
}

const WARMUP_REASONS = new Set([
  'competes',
  'coach',
  'pass',
  'no_schedule',
  'not_today',
  'credential',
  'not_included',
])

const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null)

/**
 * Cuándo compite quien se escaneó (día, tanda, plataforma, horarios). Con
 * señal lo manda el servidor completo; sin señal la lista local sólo sabe la
 * fecha. Null si no hay día: el puesto no dice nada en vez de inventar.
 */
function stationSchedule(raw) {
  if (!raw || typeof raw !== 'object') return null
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.date ?? '')) ? raw.date : null
  const day = text(raw.day)
  if (!date && !day) return null
  return {
    day,
    date,
    session: text(raw.session),
    platform: text(raw.platform),
    startsAt: text(raw.startsAt),
    weighInAt: text(raw.weighInAt),
  }
}

/**
 * A quién entrena en el torneo quien se escaneó y cuándo compite cada uno. Lo
 * manda sólo el servidor (sin señal la lista local no lo sabe): vacío = nada.
 */
function stationCoaching(raw) {
  return (Array.isArray(raw) ? raw : [])
    .filter((item) => text(item?.name))
    .map((item) => ({
      name: text(item.name),
      today: item.today === true,
      schedule: stationSchedule(item.schedule),
    }))
}

/**
 * Lo que el puesto muestra de quien escaneó: nombre, credencial o categoría,
 * entrada en calor y, si ya había entrado, cuándo y por dónde. Todo opcional:
 * un servidor viejo responde sólo el veredicto y la pantalla sigue igual.
 */
export function normalizeStationScan(result) {
  const raw = result?.person
  const warmupReason = WARMUP_REASONS.has(raw?.warmup?.reason) ? raw.warmup.reason : null
  const person =
    raw && typeof raw === 'object'
      ? {
          kind: raw.kind === 'athlete' ? 'athlete' : 'ticket',
          name: text(raw.name),
          credential: text(raw.credential),
          detail: text(raw.detail),
          warmup: warmupReason
            ? { allowed: raw.warmup.allowed === true, reason: warmupReason }
            : null,
          schedule: stationSchedule(raw.schedule),
          coaching: stationCoaching(raw.coaching),
          coachingMore: Number.isInteger(raw.coachingMore) && raw.coachingMore > 0 ? raw.coachingMore : 0,
          portraitUrl: text(raw.portrait) ? stationPortraitUrl(raw.portrait) : null,
        }
      : null
  const previous = text(result?.previous?.at)
    ? { at: result.previous.at, gate: text(result.previous.gate) }
    : null
  // QR reemplazado por una reemisión: el mismo estado que sin señal, y el
  // puesto dice "fue reemplazado: pedí el último" (stationRejection), no
  // "No es un QR de PLU".
  const replaced = result?.outcome === 'invalid' && result?.reason === 'reissued'
  const outcome = replaced ? 'offline_credential_invalid' : (result?.outcome ?? null)
  const agoSeconds = Number.isFinite(result?.agoSeconds) ? result.agoSeconds : null
  const admitVia = stationAdmitVia(result?.admitVia)
  const buyerPending = stationBuyerPending(result?.buyerPending)
  return {
    outcome,
    person,
    previous,
    ...(admitVia ? { admitVia } : {}),
    ...(agoSeconds != null ? { agoSeconds } : {}),
    ...(buyerPending ? { buyerPending } : {}),
    // Ya entró hoy por la puerta: el servidor ofrece «Dejar reingresar».
    ...(result?.outcome === 'already_used' && result?.reentry === true ? { reentryOffered: true } : {}),
    ...(replaced ? { replaced: true } : {}),
  }
}

/** 12/12 (20280130): con qué credencial del juego entra y cuál mostró. */
export function stationAdmitVia(raw) {
  const credentialLabel = text(raw?.credentialLabel)
  return credentialLabel ? { credentialLabel, scannedLabel: text(raw?.scannedLabel) } : null
}

/**
 * «Ya ingresó» de alguien que entró HOY por la puerta → `reentry` (ámbar,
 * con «Dejar reingresar»). Con señal lo decide el servidor (`reentryOffered`);
 * sin señal, la misma regla contra la lista o lo que pasó por este teléfono.
 * Un ingreso de otro día, el control de ingreso, el pesaje y la entrada en
 * calor no cambian.
 */
export function stationReentryVerdict(result, { zoneScope = null, verifiesEntry = false } = {}) {
  if (result?.outcome !== 'already_used' || verifiesEntry) return result
  // Entró con OTRA credencial de su juego: no es un reingreso de ésta.
  if (result.usedBy === 'bundle_sibling') return result
  const offered = result.local
    ? offersSameDayReentry(zoneScope) && (enteredToday(result.previous?.at) || result.byThisPhone === true)
    : result.reentryOffered === true
  return offered ? { ...result, outcome: 'reentry' } : result
}

const BUYER_PENDING_CHANNELS = new Set(['cash', 'proof', 'no_proof', 'mixed'])

/**
 * Buscado por DNI: lo que esa persona compró para otros y falta cobrar
 * (la compra de la familia no lleva su DNI). Sólo cantidad, monto y canal.
 */
function stationBuyerPending(raw) {
  if (!raw || typeof raw !== 'object') return null
  const entries = Number(raw.entries)
  if (!Number.isInteger(entries) || entries <= 0) return null
  const amount = Number(raw.amount)
  return {
    entries,
    amount: raw.amount != null && Number.isFinite(amount) ? amount : null,
    currency: text(raw.currency) || 'ARS',
    channel: BUYER_PENDING_CHANNELS.has(raw.channel) ? raw.channel : 'mixed',
  }
}

/** Cuánto vale un escaneo que quedó en duda para reconocerlo en el reintento. */
export const STATION_REPLAY_WINDOW_MS = 120_000

/**
 * Respuesta perdida: el servidor acreditó el ingreso pero el puesto no se
 * enteró (timeout) y pidió escanear de nuevo. El reintento vuelve con PLU06
 * (`already_used`), y sin esto el titular legítimo veía "ya ingresó" en rojo y
 * el molinete no abría.
 *
 * Solo se resuelve como ingreso si se cumplen las tres cosas: es el mismo
 * código que ESTE dispositivo dejó en duda, el ingreso previo lo registró esta
 * misma cuenta, y ocurrió dentro de la ventana (con la hora del servidor). Un
 * QR repetido por otra persona, o el de otro puesto, sigue saliendo en rojo.
 *
 * Sale en ámbar (`replayed_admission`, "Ingreso registrado hace X s"), no en
 * el verde de un ingreso nuevo: en esos dos minutos el mismo QR lo puede
 * mostrar otra persona, y quien está en la puerta tiene que ver que es el
 * ingreso de antes y cotejar que sea la misma (auditoría 10/12). Lo mismo
 * cuando el motor repite la operación de la misma clave (`replayed`).
 *
 * @param {object} result  respuesta de POST /checkin/station
 * @param {{ code: string, at: number } | null} pending  escaneo en duda
 * @param {string} code  código del reintento
 */
export function resolveStationReplay(result, pending, code, nowMs = Date.now()) {
  if (result?.outcome === 'checked_in' && result?.accreditation?.replayed === true) {
    const at = Date.parse(result.accreditation.checkIn?.scannedAt ?? result.accreditation.completedAt ?? '')
    const serverNow = Date.parse(result.serverNow ?? '')
    const agoSeconds =
      Number.isFinite(at) && Number.isFinite(serverNow) ? Math.max(0, Math.round((serverNow - at) / 1000)) : null
    return { ...result, outcome: 'replayed_admission', replayed: true, ...(agoSeconds != null ? { agoSeconds } : {}) }
  }
  if (result?.outcome !== 'already_used' || !pending || pending.code !== code) return result
  if (nowMs - pending.at > STATION_REPLAY_WINDOW_MS) return result
  if (result.previous?.byCurrentAccount !== true) return result
  // Misma cuenta, otro teléfono: no es la respuesta perdida de este.
  if (result.previous?.byThisDevice === false) return result
  const previousAt = Date.parse(result.previous.at ?? '')
  const serverNow = Date.parse(result.serverNow ?? '')
  if (!Number.isFinite(previousAt) || !Number.isFinite(serverNow)) return result
  if (serverNow - previousAt > STATION_REPLAY_WINDOW_MS) return result
  return {
    ...result,
    outcome: 'replayed_admission',
    replayed: true,
    agoSeconds: Math.max(0, Math.round((serverNow - previousAt) / 1000)),
  }
}

/** Ingreso que vale para abrir el molinete y recordar en el teléfono. */
export function stationOutcomeAdmits(outcome) {
  return outcome === 'checked_in' || outcome === 'replayed_admission'
}

const PENDING_KEY = (eventSlug) => `plu:station-pending:${eventSlug}`

async function codeFingerprint(code) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(code)))
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Guarda el escaneo en duda para que sobreviva a recargar la pestaña: sin
 * esto, recargar justo después de un "incierto" volvía a mostrar "ya usada"
 * en rojo a quien sí había entrado. Se guarda la huella del código, no el
 * código (es una credencial al portador), y solo dentro de la pestaña.
 */
export async function rememberStationPending(eventSlug, code, at = Date.now(), key = null) {
  try {
    const fp = await codeFingerprint(code)
    sessionStorage.setItem(PENDING_KEY(eventSlug), JSON.stringify({ fp, at, key }))
  } catch {
    // Sin almacenamiento la duda vive solo en memoria, como antes.
  }
}

/** El escaneo en duda guardado, si es el mismo código y sigue en ventana. */
export async function recallStationPending(eventSlug, code, nowMs = Date.now()) {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY(eventSlug))
    if (!raw) return null
    const stored = JSON.parse(raw)
    if (!Number.isFinite(stored?.at) || nowMs - stored.at > STATION_REPLAY_WINDOW_MS) {
      sessionStorage.removeItem(PENDING_KEY(eventSlug))
      return null
    }
    return stored.fp === (await codeFingerprint(code))
      ? { code, at: stored.at, key: typeof stored.key === 'string' ? stored.key : null }
      : null
  } catch {
    return null
  }
}

export function forgetStationPending(eventSlug) {
  try {
    sessionStorage.removeItem(PENDING_KEY(eventSlug))
  } catch {
    // nada que limpiar
  }
}

export function stationPortraitUrl(token) {
  return `/api/tickets/checkin/station/portrait?t=${encodeURIComponent(token)}`
}

/**
 * Lista sin señal del puesto (modo C). Misma forma que la del escáner del
 * panel, por la ruta que acepta la cuenta de Seguridad de este evento.
 */
export async function loadStationAllowlist(eventSlug, { etag = null } = {}) {
  const result = await apiGetMeta(
    `/api/tickets/checkin/station/${encodeURIComponent(eventSlug)}/allowlist`,
    { etag },
  )
  // Lista nueva: se verifica su firma antes de guardarla. Sólo decide si un
  // QR firmado (PT1) se puede juzgar sin señal; los QR de siempre no cambian.
  if (!result.notModified && result.data) await acceptStationManifest(eventSlug, result.data)
  return { notModified: result.notModified, etag: result.etag, data: result.data }
}

function syncStationCheckin(entry, { eventSlug, offlineScannedAt, timeoutMs }) {
  return apiRequest('/api/tickets/checkin/station/sync', {
    method: 'POST',
    body: JSON.stringify({
      eventSlug,
      kind: entry.kind,
      qrToken: entry.kind === 'ticket' ? entry.qrToken : null,
      // Lista v2 + QR firmado: el teléfono no tiene el token; el servidor
      // verifica el PT1 y lo resuelve.
      ...(entry.kind === 'ticket' && !entry.qrToken && entry.signedCredential
        ? { signedCredential: entry.signedCredential }
        : {}),
      registrationId: entry.kind === 'registration' ? entry.registrationId : null,
      offlineScannedAt,
      deviceId: entry.deviceId ?? undefined,
      clientId: entry.localId ?? undefined,
      ...(entry.reentry ? { reentry: true } : {}),
    }),
    timeoutMs,
  })
}

/** Transporte de la cola offline para el puesto (ver syncPendingCheckins). */
export const STATION_SYNC_API = Object.freeze({
  ticket: syncStationCheckin,
  registration: syncStationCheckin,
})

/** Forma de `findInAllowlist` para una fila ya ubicada. */
function withKind(kind, entry) {
  return entry ? { kind, entry } : null
}

/**
 * Ingreso confirmado EN VIVO: se anota en la lista de este teléfono. Sin esto,
 * si la señal se cortaba enseguida, la misma captura del QR volvía a pasar
 * contra la lista local (que todavía no lo tenía) y el doble ingreso se
 * confundía al sincronizar con una respuesta perdida. Nunca falla hacia
 * afuera: sin lista o sin almacenamiento, el servidor sigue siendo quien decide.
 */
// `admitted`: ids que devolvió el servidor (ingreso por DNI). `zoneScope`: la
// zona del puesto (la entrada en calor es otro ingreso del competidor).
export async function rememberStationAdmission(eventSlug, code, { admitted = null, zoneScope = null } = {}) {
  try {
    const allowlist = await getAllowlist(eventSlug)
    if (!allowlist || !code) return false
    let found = null
    // Entró por DNI: el código no es un QR, la fila se ubica por el id que
    // devolvió el servidor.
    if (admitted?.ticketId || admitted?.registrationId) {
      found = admitted.ticketId
        ? withKind('ticket', allowlist.tickets?.find((row) => row?.ticketId === admitted.ticketId))
        : withKind('registration', allowlist.registrations?.find((row) => row?.registrationId === admitted.registrationId))
    } else if (looksLikeSignedTicketCredential(code)) {
      const judged = await judgeSignedTicketOffline(eventSlug, code, allowlist)
      found = judged?.outcome ? null : (judged?.found ?? null)
    } else {
      found = await findInAllowlist(eventSlug, code)
    }
    const row = found?.entry
    if (!row) return false
    if (found.kind === 'registration') {
      if (!row.registrationId) return false
      await markCheckedInLocally(eventSlug, { registrationId: row.registrationId, zoneScope })
    } else {
      if (!row.qrToken && !row.qrHash) return false
      await markCheckedInLocally(eventSlug, {
        qrToken: row.qrToken ?? null,
        qrHash: row.qrHash ?? null,
        // Un QR con puerta y calor anota en el calor otro ingreso.
        windowKey: ticketLocalWindowKey(row, undefined, zoneScope),
      })
    }
    return true
  } catch {
    return false
  }
}

/** Lo que el puesto muestra de la lista local: sin foto ni entrada en calor (los decide el servidor). */
function offlinePerson(found) {
  const entry = found?.entry ?? {}
  if (found?.kind === 'registration') {
    return {
      kind: 'athlete',
      name: text(entry.athleteName),
      credential: null,
      detail: text([entry.category, entry.division].filter(Boolean).join(' · ')),
      warmup: null,
      schedule: stationSchedule({ date: entry.warmup?.competesDay }),
      coaching: [],
      portraitUrl: null,
    }
  }
  return {
    kind: 'ticket',
    name: text(entry.attendeeName),
    credential: text(entry.credentialLabel),
    detail: text(entry.ticketTypeName),
    warmup: null,
    schedule: null,
    coaching: [],
    portraitUrl: null,
  }
}

/**
 * Un ingreso que el servidor ya conocía al bajar la lista (no los de este
 * teléfono). Un QR con puerta y calor, en el calor: el de ahí.
 */
function offlinePrevious(found, warmupApart = false) {
  const at = warmupApart ? found?.entry?.warmupCheckedInAt : found?.entry?.checkedInAt
  return typeof at === 'string' && Number.isFinite(Date.parse(at)) ? { at, gate: null } : null
}

/**
 * ¿Ya pasó por ESTE teléfono hoy? Con señal, el servidor todavía no conoce lo
 * que quedó en la cola (esperando su próximo reintento, o el vaciado previo
 * no llegó a tiempo): un "habilitado" suyo para la captura de un QR que ya
 * pasó sin señal era un doble ingreso que nadie veía. Se consulta sólo con
 * algo pendiente en la cola; devuelve el veredicto local o null.
 */
export async function admittedOnThisPhone({ eventSlug, code, zoneScope = null, gate = null }) {
  const local = await scanStationOffline({ eventSlug, code, zoneScope, gate, preview: true }).catch(() => null)
  return local?.outcome === 'already_used' && local.byThisPhone ? local : null
}

/**
 * Escaneo sin señal en el puesto. Valida contra la lista descargada con la
 * misma regla que el escáner del panel (buildOfflineScanResult) y, si está
 * habilitado, lo deja en la cola persistente antes de decir "pasa". Lo que
 * devuelve nunca es un ingreso confirmado:
 * - `queued_offline`: guardado en este teléfono; se confirma al sincronizar.
 * - `already_used` con `local`: ya pasó por este teléfono o figuraba en la lista.
 * - `offline_not_found` / `offline_no_list`: derivar a la mesa; no es fraude.
 * - `offline_door_code`: código dictado sin señal; escanear el QR o derivar.
 * - `offline_credential_invalid`: QR firmado (PT1) con firma inválida o
 *   reemplazado (ver stationSignedOffline.js); no pasa.
 * - `storage_failed`: el teléfono no pudo guardarlo; no pasa.
 * La sincronización decide; dos puestos sin señal no se ven entre sí.
 *
 * `preview: true` corta justo antes de encolar y devuelve `identified`: la
 * confirmación vuelve a llamar sin `preview` y valida otra vez contra la lista.
 */
export async function scanStationOffline({
  eventSlug,
  code,
  zoneScope = null,
  gate = null,
  preview = false,
  reentry = false,
}) {
  const allowlist = await getAllowlist(eventSlug).catch(() => null)
  if (!allowlist) return { outcome: 'offline_no_list', person: null, previous: null, listAt: null }
  const listAt = allowlist.downloadedAt ?? null
  // QR firmado (PT1): se cruza por el ticketId firmado, nunca por texto. Una
  // firma inválida no cae a la búsqueda de siempre.
  let signedCredential = null
  let found
  if (looksLikeSignedTicketCredential(code)) {
    const judged = await judgeSignedTicketOffline(eventSlug, code, allowlist).catch(() => ({
      outcome: 'offline_not_found',
    }))
    if (judged.outcome) {
      // Generación vieja según la lista firmada: lo mismo que dice el servidor.
      const replaced = judged.reason === 'superseded'
      return { outcome: judged.outcome, person: null, previous: null, listAt, ...(replaced ? { replaced } : {}) }
    }
    found = judged.found
    signedCredential = judged.signedCredential
  } else if (prepareCheckinScan(code).kind === 'member') {
    // La lista trae el n.º de socio para la mesa; el puesto no busca por él.
    return { outcome: 'member_code', person: null, previous: null, listAt }
  } else {
    found = await findInAllowlist(eventSlug, code)
  }
  if (!found) {
    // La lista del teléfono ya no trae los códigos dictados: sin señal no se
    // pueden validar. No es "no está en la lista": hay que escanear el QR.
    const doorCode = prepareCheckinScan(code).kind === 'door'
    return { outcome: doorCode ? 'offline_door_code' : 'offline_not_found', person: null, previous: null, listAt }
  }
  // 12/12 (20280130): el ENTRENADOR en la puerta general se juzga con su
  // Espectador. No con el QR firmado (apagado): ese sigue con su propia regla.
  if (!signedCredential) found = withBundleGateSibling(allowlist, found, zoneScope)
  const admitVia = found.admitVia ?? null
  const scannedEntry = found.scannedEntry ?? null
  // Zona desconocida (pestaña nueva sin respuesta del servidor): se juzga como
  // puerta general para no perder los rechazos ("ya ingresó", "no pagó"), pero
  // nunca se aprueba: la zona podía cerrarle el paso y sin ella no se sabe.
  const zoneUnknown = zoneScope === STATION_ZONE_UNKNOWN
  const judged = buildOfflineScanResult(found, zoneUnknown ? null : zoneScope)
  const ticketWarmupApart =
    found.kind === 'ticket' && !zoneUnknown && ticketEntryIsWarmupApart(found.entry?.credentialScopes, zoneScope)
  const verdict =
    zoneUnknown && judged.outcome === 'ready'
      ? { ...judged, outcome: 'needs_online', canCheckIn: false }
      : judged
  // La entrada en calor resuelta con la lista se muestra igual que con señal.
  const person = verdict.warmup
    ? { ...offlinePerson(found), warmup: { allowed: verdict.warmup.allowed, reason: verdict.warmup.reason } }
    : offlinePerson(found)
  if (reentry) return queueOfflineReentry({ eventSlug, zoneScope, gate, found, verdict, person, signedCredential, listAt })
  if (verdict.outcome !== 'ready') {
    return {
      outcome: verdict.outcome,
      person,
      previous:
        verdict.outcome !== 'already_used'
          ? null
          : verdict.warmup
            ? // En la entrada en calor cuenta su ingreso de hoy ahí, no el de la puerta general.
              verdict.warmup.checkedInAt
              ? { at: verdict.warmup.checkedInAt, gate: null }
              : null
            : offlinePrevious(found, ticketWarmupApart),
      local: true,
      // Lo dejó pasar este teléfono (en vivo o a la cola), no lo sabía la lista.
      byThisPhone:
        verdict.outcome === 'already_used' &&
        !verdict.warmup &&
        Boolean(ticketWarmupApart ? found?.entry?.warmupCheckedInLocally : found?.entry?.checkedInLocally),
      // Entró con otra credencial del mismo juego (puerta general).
      ...(verdict.usedBy ? { usedBy: verdict.usedBy, siblingCredentialLabel: verdict.siblingCredentialLabel } : {}),
      listAt,
    }
  }
  const row = verdict.row ?? {}
  const ticket = verdict.kind === 'ticket'
  // Lista v2: el número impreso (TCK-…) encuentra la fila, pero sin el QR no
  // hay token con qué sincronizar desde el puesto. Se pide el QR, como el
  // código dictado.
  // Con la lista en huellas la hermana no trae token: se sincroniza con el QR
  // escaneado (el servidor redirige igual) y la marca local va a la hermana.
  const syncToken = row.qrToken ?? scannedEntry?.qrToken ?? null
  if (ticket && !syncToken && !signedCredential) {
    return { outcome: 'offline_door_code', person: null, previous: null, listAt }
  }
  if (preview) {
    return { outcome: 'identified', person, previous: null, local: true, ...(admitVia ? { admitVia } : {}), listAt }
  }
  let queued
  try {
    queued = await enqueueCheckin({
      eventSlug,
      kind: ticket ? 'ticket' : 'registration',
      zoneScope: zoneUnknown ? null : zoneScope,
      qrToken: ticket ? syncToken : null,
      ...(ticket && signedCredential
        ? { signedCredential, qrHash: row.qrHash ?? null, ticketId: row.ticketId ?? null }
        : {}),
      ...(ticket && scannedEntry && !row.qrToken ? { qrHash: row.qrHash ?? null } : {}),
      registrationId: ticket ? null : (row.registrationId ?? null),
      gate,
      label: row.ticketCode || null,
      ...(ticket
        ? {
            accessUsageMode: row.accessUsageMode ?? null,
            accessWindowKey: row.accessWindowKey ?? null,
            credentialScopes: row.credentialScopes ?? null,
          }
        : {}),
    })
  } catch {
    return { outcome: 'storage_failed', person, previous: null, listAt }
  }
  if (queued?.duplicate) {
    return { outcome: 'already_used', person, previous: null, local: true, listAt }
  }
  return { outcome: 'queued_offline', person, previous: null, ...(admitVia ? { admitVia } : {}), listAt }
}

/**
 * «Dejar reingresar» sin señal: sólo si la lista (o este teléfono) dice que
 * entró HOY por la puerta. Queda en la cola marcado como reingreso: al
 * sincronizar no suma otro ingreso, sólo la auditoría (20280201100000).
 */
async function queueOfflineReentry({ eventSlug, zoneScope, gate, found, verdict, person, signedCredential, listAt }) {
  const ticket = found.kind === 'ticket'
  const previous = offlinePrevious(found, false)
  const byThisPhone = Boolean(found?.entry?.checkedInLocally)
  const allowed =
    verdict.outcome === 'already_used' &&
    offersSameDayReentry(zoneScope) &&
    (enteredToday(previous?.at) || byThisPhone)
  if (!allowed) {
    return { outcome: verdict.outcome === 'ready' ? 'needs_online' : verdict.outcome, person, previous, local: true, listAt }
  }
  const row = verdict.row ?? {}
  if (ticket && !row.qrToken && !signedCredential) {
    return { outcome: 'offline_door_code', person: null, previous: null, listAt }
  }
  try {
    await enqueueCheckin({
      eventSlug,
      kind: ticket ? 'ticket' : 'registration',
      zoneScope,
      qrToken: ticket ? (row.qrToken ?? null) : null,
      ...(ticket && signedCredential
        ? { signedCredential, qrHash: row.qrHash ?? null, ticketId: row.ticketId ?? null }
        : {}),
      registrationId: ticket ? null : (row.registrationId ?? null),
      gate,
      label: row.ticketCode || null,
      ...(ticket
        ? {
            accessUsageMode: row.accessUsageMode ?? null,
            accessWindowKey: row.accessWindowKey ?? null,
            credentialScopes: row.credentialScopes ?? null,
          }
        : {}),
      reentry: true,
    })
  } catch {
    return { outcome: 'storage_failed', person, previous: null, listAt }
  }
  return { outcome: 'reentered', person, previous, local: true, queued: true, listAt }
}
