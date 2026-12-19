import { createStore, del, get, keys, set } from 'idb-keyval'
import { memberCodeLookupCandidates, spokenMemberCode } from '../../shared/spokenMemberCode.js'
import { hashDoorDocument, hashDoorToken } from '../../shared/doorPrivacy.js'
import { normalizeDoorWindow } from './athleteDoorProfile.js'
import { credentialLookupKeys, parseCredentialScan } from './credentialQr.js'
import { CHECKIN_SYNC } from './checkinSyncConfig.js'
import { doorDate, doorNow } from './doorClock.js'
import { offlineDocumentLabel } from './offlineDocument.js'
import { getOfflineCheckinOwner, isHeldForOtherOwner, isQueuedForOwner } from './offlineCheckinOwner.js'
import {
  competitorAccessWindowKey,
  competitorCheckInCountsToday,
  TICKET_ACCESS_USAGE_MODE,
} from './ticketValidityPolicy.js'
import { normalizeGateCode } from './ticketGateCode.js'
import { WARMUP_ZONE_SCOPE } from './warmupAccess.js'
import {
  WARMUP_WINDOW_PREFIX,
  credentialSharesGateAndWarmup,
  isWarmupWindowKey,
  ticketZoneWindowKey,
} from './ticketEntryZone.js'

/**
 * offlineCheckinDb.js — PLU ARG
 *
 * Almacén local (IndexedDB) para que el scanner de seguridad siga
 * funcionando con conectividad inestable en la puerta del evento: una
 * "allow-list" descargada de antemano (get_event_checkin_allowlist) para
 * seguir validando sin conexión, y una cola de check-ins hechos offline
 * para sincronizar cuando vuelva la señal (ver offlineCheckinSync.js).
 *
 * IndexedDB en vez de localStorage: el límite de ~5MB y la API síncrona de
 * localStorage no son apropiados para una lista de todo un evento (podés
 * tener miles de entradas/inscripciones).
 */

const store = createStore('plu-checkin-offline', 'kv')

const ALLOWLIST_KEY = (eventSlug) => `allowlist:${eventSlug}`
const ALLOWLIST_META_KEY = (eventSlug) => `allowlist-meta:${eventSlug}`
const LOCAL_ADMITS_KEY = (eventSlug) => `local-admits:${eventSlug}`

// La última foto leída. El escaneo no vuelve a IndexedDB en cada QR.
const allowlistMemory = new Map()
const PENDING_KEY = 'pendingQueue'
const CONFLICTS_KEY = 'resolvedConflicts'
const JOURNAL_KEY = 'syncJournal'
const JOURNAL_MAX = 40
const DEVICE_ID_KEY = 'plu-checkin-device-id'
const SCAN_TELEMETRY_KEY = 'scanTelemetryQueue'
// Tope de la cola: sin señal por mucho tiempo, un escaneo repetido no puede
// crecer sin límite. Se descarta lo más viejo primero -- el detalle exacto de
// un escaneo de hace tres días importa menos que no perder los recientes.
const SCAN_TELEMETRY_MAX = 500

// Índice en memoria de la última foto leída. Se invalida al guardar de nuevo:
// un find() lineal por escaneo no escala con miles de entradas.
const allowlistIndex = new Map()

function invalidateAllowlistIndex(eventSlug) {
  if (eventSlug) allowlistIndex.delete(eventSlug)
  else allowlistIndex.clear()
}

// Huellas ya calculadas de lo que se escaneó o tipeó: el mismo QR leído dos
// veces no vuelve a pasar por WebCrypto. Sólo en memoria.
const hashMemo = new Map()
const HASH_MEMO_MAX = 256

function memoDoorHash(kind, salt, value) {
  const key = `${kind}\n${salt}\n${value}`
  let hit = hashMemo.get(key)
  if (!hit) {
    if (hashMemo.size >= HASH_MEMO_MAX) hashMemo.clear()
    const compute = kind === 'document' ? hashDoorDocument : hashDoorToken
    hit = Promise.resolve()
      .then(() => compute(salt, value))
      .catch(() => null)
    hashMemo.set(key, hit)
  }
  return hit
}

/**
 * Identidad local de una entrada de la lista. La lista v2 no trae el token
 * (`qrHash` en su lugar, sin código dictado): una lista robada no deja clonar
 * QRs. La v1 todavía trae el token en claro.
 */
function itemTicketKey(item) {
  return item?.qrHash ?? item?.qrToken ?? null
}

/** ¿La lista guardada trae las entradas como huella? */
function hashesTickets(allowlist) {
  return Boolean(allowlist?.privacy?.salt) && Number(allowlist.privacy.version ?? 1) >= 2
}

/**
 * La misma identidad, a partir de lo que tiene quien llama: la huella de una
 * fila de la lista o el token de un escaneo. Con lista v2 el token se pasa a
 * huella con la sal del evento; con la v1 queda el token.
 */
async function ticketLocalKey(eventSlug, { qrToken = null, qrHash = null } = {}) {
  if (qrHash) return qrHash
  const canonical = qrToken ? credentialLookupKeys(qrToken).at(-1) : null
  if (!canonical) return null
  const allowlist = allowlistMemory.get(eventSlug) ?? (await getAllowlist(eventSlug))
  if (!hashesTickets(allowlist)) return canonical
  return (await memoDoorHash('token', allowlist.privacy.salt, canonical)) ?? null
}

function forgetAllowlist(eventSlug) {
  if (eventSlug) allowlistMemory.delete(eventSlug)
  else allowlistMemory.clear()
  invalidateAllowlistIndex(eventSlug)
  if (!eventSlug) hashMemo.clear()
}

/**
 * Día que consume un ingreso de entrada. Un pase por jornadas se consume una
 * vez por día (`event_day:YYYY-MM-DD`); el resto, una vez en total. El
 * ingreso offline del día 1 no puede bloquear el día 2.
 *
 * Con `zoneScope`: un QR que abre la puerta y la entrada en calor consume en
 * el calor otro ingreso, `warmup:<clave>` (misma regla que el servidor,
 * `ticketEntryZone.js`). Sin zona, la clave de la puerta.
 */
export function ticketLocalWindowKey(entry, now = doorDate(), zoneScope = null) {
  const stored = String(entry?.accessWindowKey ?? '')
  const base = isWarmupWindowKey(stored) ? stored.slice(WARMUP_WINDOW_PREFIX.length) : stored
  const perDay =
    entry?.accessUsageMode === TICKET_ACCESS_USAGE_MODE.ONCE_PER_EVENT_DAY || base.startsWith('event_day:')
  const day = perDay ? (competitorAccessWindowKey(now) ?? 'once_total') : 'once_total'
  return ticketZoneWindowKey(day, entry?.credentialScopes, zoneScope)
}

/** Clave del ingreso al calor de un QR que también abre la puerta, o null. */
function ticketWarmupWindowKey(item, now = doorDate()) {
  if (!credentialSharesGateAndWarmup(item?.credentialScopes)) return null
  return ticketLocalWindowKey(item, now, WARMUP_ZONE_SCOPE)
}

/**
 * Ingresos de entradas guardados en el teléfono, por identidad local
 * (`itemTicketKey`). Los viejos eran sólo el QR, sin día, o `{ qrToken }`.
 */
function ticketAdmits(admits) {
  return (admits?.tickets ?? [])
    .map((item) => {
      if (typeof item === 'string') return { key: item, windowKey: null }
      const key = item && typeof item === 'object' ? (item.key ?? item.qrToken ?? null) : null
      return key ? { key, windowKey: item.windowKey ?? null } : null
    })
    .filter(Boolean)
}

// Índice QR → días con ingreso local. `hasTicketAdmit` corre por cada entrada
// de la lista al encolar y al bajar la lista: recorrer todas las marcas en
// cada llamada era O(entradas × marcas), segundos en un teléfono de gama baja
// a mitad de un evento grande. Se arma una vez por arreglo de marcas (y se
// rearma si ese arreglo creció).
const ticketAdmitIndexes = new WeakMap()

function ticketAdmitIndex(admits) {
  const list = admits?.tickets
  if (!Array.isArray(list)) return null
  const cached = ticketAdmitIndexes.get(list)
  if (cached && cached.size === list.length) return cached.index
  const index = new Map()
  for (const item of ticketAdmits(admits)) {
    const days = index.get(item.key) ?? new Set()
    days.add(item.windowKey)
    index.set(item.key, days)
  }
  ticketAdmitIndexes.set(list, { size: list.length, index })
  return index
}

function hasTicketAdmit(admits, ticketKey, windowKey) {
  if (!ticketKey) return false
  const days = ticketAdmitIndex(admits)?.get(ticketKey)
  // Una marca vieja sin día (null) bloquea cualquier jornada.
  return Boolean(days && (days.has(null) || days.has(windowKey)))
}

function todayRegistrationIds(entries, now = doorDate(), windowKey = competitorAccessWindowKey(now)) {
  const ids = new Set()
  for (const entry of entries ?? []) {
    if (entry && typeof entry === 'object' && entry.registrationId && entry.windowKey === windowKey) {
      ids.add(entry.registrationId)
    }
  }
  return ids
}

/**
 * Clave del ingreso de un competidor en este teléfono, la misma que usa el
 * servidor: la puerta general es un ingreso por día (`event_day:…`) y la
 * entrada en calor otro aparte (`warmup:event_day:…`). Sin la zona, el
 * ingreso a la puerta general dejaba al atleta "ya ingresó" en la entrada en
 * calor del mismo teléfono (y al revés), cuando el servidor lo deja pasar.
 */
export function registrationWindowKey(zoneScope, now = doorDate()) {
  const day = competitorAccessWindowKey(now)
  if (!day) return null
  return zoneScope === WARMUP_ZONE_SCOPE ? `warmup:${day}` : day
}

function todayWarmupRegistrationIds(entries, now = doorDate()) {
  return todayRegistrationIds(entries, now, registrationWindowKey(WARMUP_ZONE_SCOPE, now))
}

/** Marca de la entrada en calor de hoy, aparte de la de la puerta general. */
function withWarmupAdmit(item, warmupIds, now) {
  if (!item?.registrationId || !warmupIds.has(item.registrationId)) {
    return item?.warmupCheckedInLocally ? { ...item, warmupCheckedInLocally: false } : item
  }
  return { ...item, warmupCheckedInLocally: true, warmupLocalWindowKey: registrationWindowKey(WARMUP_ZONE_SCOPE, now) }
}

/** El ingreso de ayer no sigue bloqueando la credencial. */
function refreshCompetitorDay(allowlist, now = doorDate()) {
  if (!allowlist) return false
  const today = competitorAccessWindowKey(now)
  if (!today || allowlist.competitorDay === today) return false
  allowlist.competitorDay = today
  let changed = false
  // Pase por jornadas: el ingreso de otro día no consume el de hoy.
  for (const item of allowlist.tickets ?? []) {
    if (ticketLocalWindowKey(item, now) !== today) continue
    if (item.checkedInAt && item.accessWindowKey && item.accessWindowKey !== today) {
      item.checkedInAt = null
      changed = true
    }
    if (item.checkedInLocally && item.localWindowKey !== today) {
      item.checkedInLocally = false
      changed = true
    }
    // El ingreso al calor de ayer tampoco consume el de hoy.
    if (item.warmupCheckedInAt && item.accessWindowKey && item.accessWindowKey !== today) {
      item.warmupCheckedInAt = null
      changed = true
    }
    if (item.warmupCheckedInLocally && item.warmupLocalWindowKey !== ticketWarmupWindowKey(item, now)) {
      item.warmupCheckedInLocally = false
      changed = true
    }
  }
  for (const item of allowlist.registrations ?? []) {
    if (
      item.checkedInAt &&
      item.checkedInAt !== 'offline' &&
      !competitorCheckInCountsToday(item.checkedInAt, item.accessWindowKey, now)
    ) {
      item.checkedInAt = null
      changed = true
    }
    if (item.checkedInLocally && item.localWindowKey !== today) {
      item.checkedInLocally = false
      changed = true
    }
    if (item.warmupCheckedInLocally && item.warmupLocalWindowKey !== registrationWindowKey(WARMUP_ZONE_SCOPE, now)) {
      item.warmupCheckedInLocally = false
      changed = true
    }
  }
  if (changed) invalidateAllowlistIndex(allowlist.eventSlug)
  return changed
}

function applyLocalAdmits(allowlist, admits, now = doorDate()) {
  if (!allowlist || !admits) return
  const tickets = new Set(ticketAdmits(admits).map((item) => item.key))
  const registrations = todayRegistrationIds(admits.registrations, now)
  const warmupRegistrations = todayWarmupRegistrationIds(admits.registrations, now)
  const today = competitorAccessWindowKey(now)
  for (const item of allowlist.tickets ?? []) {
    const windowKey = ticketLocalWindowKey(item, now)
    if (!item.checkedInAt && hasTicketAdmit(admits, itemTicketKey(item), windowKey)) {
      item.checkedInLocally = true
      item.localWindowKey = windowKey
    }
    // El mismo QR en la entrada en calor: otra marca, otro ingreso.
    const warmupKey = ticketWarmupWindowKey(item, now)
    if (warmupKey && !item.warmupCheckedInAt && hasTicketAdmit(admits, itemTicketKey(item), warmupKey)) {
      item.warmupCheckedInLocally = true
      item.warmupLocalWindowKey = warmupKey
    }
  }
  for (const item of allowlist.registrations ?? []) {
    const marked =
      (item.registrationId && registrations.has(item.registrationId)) ||
      (item.qrToken && tickets.has(item.qrToken))
    if (marked && !item.checkedInAt) {
      item.checkedInLocally = true
      item.localWindowKey = today
    }
    if (item.registrationId && warmupRegistrations.has(item.registrationId)) {
      item.warmupCheckedInLocally = true
      item.warmupLocalWindowKey = registrationWindowKey(WARMUP_ZONE_SCOPE, now)
    }
  }
}

function targetKey(entry) {
  // Un reingreso (20280201100000) no es el ingreso: tiene su propia llave, y
  // hay uno pendiente por credencial y día (el doble toque no se duplica).
  const reentry = entry.reentry ? ':reentry' : ''
  if (entry.kind === 'registration') {
    const day = entry.windowKey ?? competitorAccessWindowKey(new Date(entry.queuedAt))
    return `${entry.eventSlug}:r:${entry.registrationId}:${day}${reentry}`
  }
  // Una entrada de una sola vez conserva la llave de siempre; la de un pase
  // por jornadas lleva el día, así el pendiente de ayer no se come el de hoy.
  const window = entry.windowKey && entry.windowKey !== 'once_total' ? `:${entry.windowKey}` : ''
  // Las encoladas antes de la lista v2 no tienen `ticketKey`: su token.
  return `${entry.eventSlug}:t:${entry.ticketKey ?? entry.qrToken}${window}${reentry}`
}

function rememberMemberCode(map, memberCode, item) {
  const member = String(memberCode ?? '').trim().toLowerCase()
  if (!member) return
  map.set(member, item)
  const spoken = spokenMemberCode(memberCode)
  if (!spoken) return
  map.set(spoken.display.toLowerCase(), item)
  map.set(spoken.compact.toLowerCase(), item)
  for (const candidate of memberCodeLookupCandidates(spoken.display)) {
    map.set(candidate.toLowerCase(), item)
  }
}

function indexGateCode(ticketsByCode, item) {
  const gate = normalizeGateCode(item.gateCode)
  if (!gate) return
  ticketsByCode.set(gate.toLowerCase(), item)
  ticketsByCode.set(gate.replace('-', '').toLowerCase(), item)
}

function indexOpaqueToken(map, token, item) {
  for (const key of credentialLookupKeys(token)) map.set(key, item)
}

function readOpaqueToken(map, code) {
  for (const key of credentialLookupKeys(code)) {
    const found = map.get(key)
    if (found) return found
  }
  return undefined
}

function buildAllowlistIndex(allowlist) {
  const ticketsByQr = new Map()
  const ticketsByHash = new Map()
  const ticketsByCode = new Map()
  const ticketsByBundle = new Map()
  for (const item of allowlist.tickets ?? []) {
    if (item.bundleId) {
      const group = ticketsByBundle.get(item.bundleId)
      if (group) group.push(item)
      else ticketsByBundle.set(item.bundleId, [item])
    }
    // Lista v1: token y código dictado en claro. v2: sólo la huella.
    indexOpaqueToken(ticketsByQr, item.qrToken, item)
    if (item.qrHash) ticketsByHash.set(item.qrHash, item)
    const code = (item.ticketCode ?? '').toLowerCase()
    if (code) ticketsByCode.set(code, item)
    indexGateCode(ticketsByCode, item)
  }

  const registrationsByCredential = new Map()
  const registrationsByQr = new Map()
  const registrationsByHash = new Map()
  const registrationsByMember = new Map()
  for (const item of allowlist.registrations ?? []) {
    // Lista vieja: tokens en claro. Lista nueva: sólo sus huellas.
    indexOpaqueToken(registrationsByCredential, item.credentialToken, item)
    indexOpaqueToken(registrationsByQr, item.qrToken, item)
    if (item.credentialHash) registrationsByHash.set(item.credentialHash, item)
    if (item.qrHash && !registrationsByHash.has(item.qrHash)) registrationsByHash.set(item.qrHash, item)
    rememberMemberCode(registrationsByMember, item.memberCode, item)
  }

  return {
    etag: allowlist.etag ?? null,
    revision: allowlist.revision ?? 0,
    ticketsByQr,
    ticketsByHash,
    ticketsByCode,
    ticketsByBundle,
    registrationsByCredential,
    registrationsByQr,
    registrationsByHash,
    registrationsByMember,
  }
}

/** Sin scopes la credencial es de puerta general (como en el servidor). */
function opensGeneralGate(scopes) {
  return !Array.isArray(scopes) || scopes.length === 0 || scopes.includes('gate_tickets')
}

function sameTicketRow(a, b) {
  if (a === b) return true
  if (a.ticketId && b.ticketId) return a.ticketId === b.ticketId
  if (a.qrHash && b.qrHash) return a.qrHash === b.qrHash
  return Boolean(a.qrToken) && a.qrToken === b.qrToken
}

/**
 * Otra credencial del mismo juego que ya entró hoy y abre la puerta general
 * (`plu_private.ticket_bundle_sibling_entry`, 20280122): un juego es una
 * persona en la puerta general. La del ENTRENADOR que solo abre la entrada en
 * calor no cuenta; la que abre las dos zonas cuenta también si entró por el
 * calor (20280131). Cuenta el ingreso que trae la lista y el que hizo este
 * teléfono sin señal. Devuelve esa credencial, o null.
 */
export function bundleSiblingEntered(allowlist, entry, now = doorDate()) {
  if (!allowlist || !entry?.bundleId) return null
  const siblings = indexFor(allowlist).ticketsByBundle.get(entry.bundleId) ?? []
  const windowKey = ticketLocalWindowKey(entry, now)
  for (const sibling of siblings) {
    if (sameTicketRow(sibling, entry)) continue
    if (entry.ticketTypeId && sibling.ticketTypeId && sibling.ticketTypeId !== entry.ticketTypeId) continue
    if (!opensGeneralGate(sibling.credentialScopes)) continue
    const sameWindow =
      !sibling.accessWindowKey || !entry.accessWindowKey || sibling.accessWindowKey === entry.accessWindowKey
    if (sibling.checkedInAt && sameWindow) return sibling
    if (sibling.checkedInLocally && (!sibling.localWindowKey || sibling.localWindowKey === windowKey)) return sibling
    // Una que abre las dos zonas cuenta aunque haya entrado por el calor
    // (`warmup:…`, 20280131): es la misma persona.
    if (sibling.warmupCheckedInAt && sameWindow) return sibling
    if (
      sibling.warmupCheckedInLocally &&
      (!sibling.warmupLocalWindowKey || sibling.warmupLocalWindowKey === ticketWarmupWindowKey(sibling, now))
    ) {
      return sibling
    }
  }
  return null
}

/** Suma al hallazgo de la lista la otra credencial del juego que ya entró. */
export function withBundleSibling(allowlist, found, now = doorDate()) {
  if (found?.kind !== 'ticket') return found
  const sibling = bundleSiblingEntered(allowlist, found.entry, now)
  return sibling ? { ...found, bundleSibling: { credentialLabel: sibling.credentialLabel ?? null } } : found
}

/**
 * La credencial del mismo juego (mismo tipo) que abre la puerta general, como
 * `plu_private.ticket_bundle_gate_sibling` (20280130): la primaria primero.
 */
export function bundleGateSiblingEntry(allowlist, entry) {
  if (!allowlist || !entry?.bundleId) return null
  const siblings = (indexFor(allowlist).ticketsByBundle.get(entry.bundleId) ?? []).filter(
    (sibling) =>
      !sameTicketRow(sibling, entry) &&
      (!entry.ticketTypeId || !sibling.ticketTypeId || sibling.ticketTypeId === entry.ticketTypeId) &&
      opensGeneralGate(sibling.credentialScopes),
  )
  siblings.sort(
    (a, b) =>
      Number(b.isPrimaryCredential === true) - Number(a.isPrimaryCredential === true) ||
      String(a.credentialLabel ?? '').localeCompare(String(b.credentialLabel ?? '')),
  )
  return siblings[0] ?? null
}

/**
 * 12/12 (20280130): en la puerta general, el ENTRENADOR entra con el
 * Espectador de su juego. El hallazgo pasa a ser esa credencial (con su propio
 * "ya ingresó" del juego) y guarda cuál se escaneó.
 */
export function withBundleGateSibling(allowlist, found, zoneScope, now = doorDate()) {
  if (found?.kind !== 'ticket' || zoneScope !== 'gate_tickets') return found
  if (opensGeneralGate(found.entry?.credentialScopes)) return found
  const sibling = bundleGateSiblingEntry(allowlist, found.entry)
  if (!sibling) return found
  return {
    ...withBundleSibling(allowlist, { kind: 'ticket', entry: sibling }, now),
    scannedEntry: found.entry,
    admitVia: {
      credentialLabel: sibling.credentialLabel ?? null,
      scannedLabel: found.entry.credentialLabel ?? null,
    },
  }
}

function indexFor(allowlist) {
  const cached = allowlistIndex.get(allowlist.eventSlug)
  // La hora de descarga no entra: un 304 solo mueve el reloj y la foto es la misma.
  if (
    cached &&
    cached.revision === (allowlist.revision ?? 0) &&
    (cached.etag ?? null) === (allowlist.etag ?? null)
  ) {
    return cached
  }
  const next = buildAllowlistIndex(allowlist)
  allowlistIndex.set(allowlist.eventSlug, next)
  return next
}

export function getDeviceId() {
  if (typeof window === 'undefined') return 'server'

  let id = window.localStorage.getItem(DEVICE_ID_KEY)
  if (!id) {
    id = crypto.randomUUID()
    window.localStorage.setItem(DEVICE_ID_KEY, id)
  }
  return id
}

/**
 * Borra del dispositivo lo que identifica personas: las listas descargadas
 * (nombre y documento de cada entrada o inscripción), la bitácora y la
 * telemetría. La cola de ingresos pendientes NO se toca: sólo lleva el código
 * del QR y el puesto, y borrarla perdería ingresos que todavía no llegaron al
 * servidor. Cada ingreso guarda su dueño: otra cuenta no lo manda (H9).
 * El log de conflictos tampoco se borra: es de la cuenta que los sincronizó y
 * lo vuelve a ver al entrar (H9). Se queda sin QR ni huella (`conflictRecord`).
 * Se llama al cerrar sesión: el teléfono de la puerta se presta y se pierde.
 */
export async function purgeOfflineCheckinData() {
  const stored = await keys(store)
  await Promise.all(
    stored
      .filter(
        (key) =>
          typeof key === 'string' &&
          (key.startsWith('allowlist:') ||
            key.startsWith('allowlist-meta:') ||
            key.startsWith('local-admits:')),
      )
      .map((key) => del(key, store)),
  )
  // Los conflictos anotados antes de este cambio traían el QR: se limpian.
  await withStoreWrite(async () => {
    const conflicts = (await get(CONFLICTS_KEY, store)) ?? []
    if (conflicts.length > 0) await set(CONFLICTS_KEY, conflicts.map(conflictRecord), store)
  })
  await del(JOURNAL_KEY, store)
  // La telemetría guarda el QR de cada escaneo: tampoco se queda.
  await del(SCAN_TELEMETRY_KEY, store)
  forgetAllowlist()
}

/**
 * La sesión del puesto venció o perdió el permiso (401/403): se borran las
 * listas descargadas, que identifican personas. La cola, la bitácora y las
 * marcas de ingreso local se quedan para sincronizar al volver a entrar.
 */
export async function purgeDoorAllowlists(eventSlug) {
  if (eventSlug) {
    forgetAllowlist(eventSlug)
    await Promise.all([del(ALLOWLIST_KEY(eventSlug), store), del(ALLOWLIST_META_KEY(eventSlug), store)])
    return
  }
  const stored = await keys(store)
  await Promise.all(
    stored
      .filter(
        (key) =>
          typeof key === 'string' &&
          (key.startsWith('allowlist:') || key.startsWith('allowlist-meta:')),
      )
      .map((key) => del(key, store)),
  )
  forgetAllowlist()
}

/** Código corto para la lista del puesto. No guarda nombre ni documento. */
export function doorSyncLabel({ label, qrToken, registrationId } = {}) {
  const explicit = String(label ?? '').trim()
  if (explicit) return explicit
  const raw = String(qrToken || registrationId || '').trim()
  if (!raw) return '—'
  if (raw.length <= 12) return raw
  return `…${raw.slice(-6)}`
}

function mergeLocalAdmissions(nextItems, previousItems, idOf, admittedIds) {
  const pending = new Set(admittedIds ?? [])
  for (const item of previousItems ?? []) {
    if (!item?.checkedInLocally) continue
    const id = idOf(item)
    if (id) pending.add(id)
  }
  return (nextItems ?? []).map((item) => {
    const id = idOf(item)
    const keep = Boolean(id) && pending.has(id) && !item.checkedInAt
    return { ...item, checkedInLocally: keep }
  })
}

function mergeTicketAdmissions(nextItems, previousItems, admits, now) {
  const previous = new Map()
  for (const item of previousItems ?? []) {
    const key = itemTicketKey(item)
    if (item?.checkedInLocally && key) previous.set(key, item.localWindowKey ?? null)
  }
  return (nextItems ?? []).map((item) => {
    const key = itemTicketKey(item)
    const windowKey = ticketLocalWindowKey(item, now)
    const previousKey = previous.get(key)
    const local =
      hasTicketAdmit(admits, key, windowKey) ||
      (previous.has(key) && (previousKey == null || previousKey === windowKey))
    const keep = Boolean(key) && local && !item.checkedInAt
    const merged = keep
      ? { ...item, checkedInLocally: true, localWindowKey: windowKey }
      : { ...item, checkedInLocally: false }
    const warmupKey = ticketWarmupWindowKey(item, now)
    if (!warmupKey) return merged
    const warmupLocal = Boolean(key) && !item.warmupCheckedInAt && hasTicketAdmit(admits, key, warmupKey)
    return warmupLocal
      ? { ...merged, warmupCheckedInLocally: true, warmupLocalWindowKey: warmupKey }
      : { ...merged, warmupCheckedInLocally: false }
  })
}

/**
 * Guarda el snapshot descargado de un evento, reemplazando el anterior. La
 * lista nueva (con `privacy`) trae huellas en lugar de tokens de atleta y
 * documentos: se guarda tal cual vino y no arrastra nada de la vieja más que
 * las marcas de ingreso local (por id de inscripción o QR de entrada).
 */
/**
 * Guarda la lista descargada. Va en la misma fila que los ingresos locales
 * (`withStoreWrite`): un ingreso encolado mientras se mezclaba la lista nueva
 * marcaba la vista vieja y la nueva salía sin su marca (la persona volvía a
 * figurar como "habilitada" en el mismo teléfono).
 */
export function downloadAllowlist(eventSlug, data, { etag = null } = {}) {
  return withStoreWrite(() => writeAllowlist(eventSlug, data, { etag }))
}

async function writeAllowlist(eventSlug, data, { etag = null } = {}) {
  const previous = await get(ALLOWLIST_KEY(eventSlug), store)
  const admits = (await get(LOCAL_ADMITS_KEY(eventSlug), store)) ?? {}
  const now = doorDate()
  const downloadedAt = new Date(doorNow()).toISOString()
  const privacy =
    data?.privacy && typeof data.privacy.salt === 'string' && data.privacy.salt
      ? { version: data.privacy.version ?? null, salt: data.privacy.salt }
      : null
  const payload = {
    eventSlug,
    downloadedAt,
    revision: 0,
    etag,
    ...(privacy ? { privacy } : {}),
    // Días del torneo: sin señal, la credencial del competidor tampoco abre
    // fuera de ellos.
    competitorDoorWindow: normalizeDoorWindow(data?.competitorDoorWindow),
    tickets: mergeTicketAdmissions(data?.tickets, previous?.tickets, admits, now),
    registrations: mergeLocalAdmissions(
      data?.registrations,
      (previous?.registrations ?? []).filter(
        (item) => item?.localWindowKey === competitorAccessWindowKey(now),
      ),
      (item) => item.registrationId,
      [...todayRegistrationIds(admits.registrations, now)],
    )
      .map((item) =>
        item.checkedInLocally ? { ...item, localWindowKey: competitorAccessWindowKey(now) } : item,
      )
      .map((item) => withWarmupAdmit(item, todayWarmupRegistrationIds(admits.registrations, now), now)),
  }
  await set(ALLOWLIST_KEY(eventSlug), payload, store)
  await set(ALLOWLIST_META_KEY(eventSlug), { downloadedAt, etag }, store)
  // Se reemplaza la foto anterior recién cuando la nueva ya está en disco.
  // La vista es otra referencia: un 304 mueve la hora sin reescribir las entradas.
  const view = { ...payload }
  refreshCompetitorDay(view)
  invalidateAllowlistIndex(eventSlug)
  allowlistMemory.set(eventSlug, view)
  indexFor(view)
  return view
}

/**
 * La lista no cambió (304). Solo se mueve la hora, sin reescribir miles de
 * entradas en IndexedDB. Los ingresos locales quedan donde estaban.
 */
export async function touchAllowlistDownload(eventSlug, etag = null) {
  const cached = allowlistMemory.get(eventSlug)
  if (cached) {
    const meta = {
      downloadedAt: new Date(doorNow()).toISOString(),
      etag: etag ?? cached.etag ?? null,
    }
    await set(ALLOWLIST_META_KEY(eventSlug), meta, store)
    cached.downloadedAt = meta.downloadedAt
    cached.etag = meta.etag
    return cached
  }

  const payload = await get(ALLOWLIST_KEY(eventSlug), store)
  if (!payload) return null
  const meta = {
    downloadedAt: new Date(doorNow()).toISOString(),
    etag: etag ?? payload.etag ?? null,
  }
  await set(ALLOWLIST_META_KEY(eventSlug), meta, store)
  const view = { ...payload, downloadedAt: meta.downloadedAt, etag: meta.etag }
  allowlistMemory.set(eventSlug, view)
  indexFor(view)
  return view
}

/** Una foto de hace más de 36 h no describe el evento de hoy. */
export function isAllowlistExpired(downloadedAt, now = doorNow()) {
  const at = Date.parse(String(downloadedAt ?? ''))
  if (!Number.isFinite(at)) return true
  return now - at > CHECKIN_SYNC.allowlistMaxAgeMs
}

async function discardAllowlist(eventSlug) {
  forgetAllowlist(eventSlug)
  await Promise.all([
    del(ALLOWLIST_KEY(eventSlug), store),
    del(ALLOWLIST_META_KEY(eventSlug), store),
  ])
}

export async function getAllowlist(eventSlug) {
  const cached = allowlistMemory.get(eventSlug)
  if (cached) {
    if (isAllowlistExpired(cached.downloadedAt)) {
      await discardAllowlist(eventSlug)
      return null
    }
    if (refreshCompetitorDay(cached)) indexFor(cached)
    return cached
  }

  const payload = (await get(ALLOWLIST_KEY(eventSlug), store)) ?? null
  if (!payload) return null
  const [meta, admits] = await Promise.all([
    get(ALLOWLIST_META_KEY(eventSlug), store),
    get(LOCAL_ADMITS_KEY(eventSlug), store),
  ])
  const view = {
    ...payload,
    downloadedAt: meta?.downloadedAt ?? payload.downloadedAt,
    etag: meta?.etag ?? payload.etag ?? null,
  }
  if (isAllowlistExpired(view.downloadedAt)) {
    await discardAllowlist(eventSlug)
    return null
  }
  refreshCompetitorDay(view)
  applyLocalAdmits(view, admits)
  allowlistMemory.set(eventSlug, view)
  indexFor(view)
  return view
}

/**
 * Busca un código (qrToken opaco, ticketCode o el XXX-XXX de puerta) en la
 * allow-list descargada de un evento.
 */
export async function findInAllowlist(eventSlug, code) {
  const allowlist = await getAllowlist(eventSlug)
  if (!allowlist || !code) return null

  const index = indexFor(allowlist)
  const normalized = code.toLowerCase()
  const gate = normalizeGateCode(code)
  const memberKeys = new Set([normalized, ...memberCodeLookupCandidates(code).map((item) => item.toLowerCase())])

  const ticket =
    readOpaqueToken(index.ticketsByQr, code) ??
    index.ticketsByCode.get(normalized) ??
    (gate ? index.ticketsByCode.get(gate.toLowerCase()) : undefined)
  if (ticket) return withBundleSibling(allowlist, { kind: 'ticket', entry: ticket })

  // Huella de lo escaneado, una sola vez para entradas y credenciales. El
  // puesto pasa el texto crudo de la cámara (puede ser el link del QR): se
  // hashea el token que trae, no la URL.
  const salt = allowlist.privacy?.salt
  const canonical = credentialLookupKeys(parseCredentialScan(code)?.code ?? code).at(-1)
  const scannedHash =
    salt && canonical && (index.ticketsByHash.size > 0 || index.registrationsByHash.size > 0)
      ? await memoDoorHash('token', salt, canonical)
      : null

  // Lista v2: la entrada se encuentra por huella. El token canónico de lo
  // escaneado viaja con ella: la cola sincroniza con eso, no con el texto
  // crudo (un link entero no es un token y la sincronización lo rechaza).
  const hashedTicket = scannedHash ? index.ticketsByHash.get(scannedHash) : undefined
  if (hashedTicket) {
    return withBundleSibling(allowlist, { kind: 'ticket', entry: { ...hashedTicket, qrToken: canonical } })
  }

  // `credentialToken` es el QR del perfil (uno por persona); `qrToken`, la
  // credencial impresa de la membresía, que se sigue aceptando. La lista
  // nueva trae sólo sus huellas: se compara la huella de lo escaneado.
  let registration =
    readOpaqueToken(index.registrationsByCredential, code) ??
    readOpaqueToken(index.registrationsByQr, code) ??
    null
  if (!registration && scannedHash) {
    registration = index.registrationsByHash.get(scannedHash) || null
  }
  if (!registration) {
    for (const key of memberKeys) {
      registration = index.registrationsByMember.get(key)
      if (registration) break
    }
  }
  if (registration) {
    return {
      kind: 'registration',
      entry: registration,
      doorWindow: allowlist.competitorDoorWindow ?? null,
    }
  }

  return null
}

/**
 * La misma búsqueda por código que `POST /checkin/lookup`, contra la lista
 * descargada: sin red el guardia tiene que poder tipear el número impreso o el
 * DNI igual. Devuelve la forma de coincidencia del servidor más `entry`, para
 * validar offline sin volver a buscar.
 */
export async function findMatchesInAllowlist(
  eventSlug,
  { ticketCode = null, dni = null } = {},
) {
  const allowlist = await getAllowlist(eventSlug)
  if (!allowlist) return null

  const code = (ticketCode ?? '').toLowerCase()
  const salt = allowlist.privacy?.salt
  // Lista nueva: el DNI tipeado se compara por huella; la vieja, en claro.
  const dniHash = dni && salt ? await memoDoorHash('document', salt, dni) : null
  const sameDocument = (raw, hash) =>
    Boolean(dni) && ((raw != null && String(raw) === dni) || (Boolean(dniHash) && hash === dniHash))
  const tickets = (allowlist.tickets ?? [])
    .filter((item) =>
      ticketCode
        ? (item.ticketCode ?? '').toLowerCase() === code
        : sameDocument(item.attendeeDni, item.attendeeDocumentHash),
    )
    .map((entry) => ({
      kind: 'ticket',
      code: entry.qrToken,
      ticketCode: entry.ticketCode ?? null,
      gateCode: entry.gateCode ?? null,
      name: entry.attendeeName,
      document: offlineDocumentLabel(entry),
      label: entry.credentialLabel ?? entry.ticketTypeName ?? null,
      status: entry.status,
      entry,
    }))

  const registrations = dni
    ? (allowlist.registrations ?? [])
        .filter((item) => sameDocument(item.athleteDocument, item.documentHash))
        .map((entry) => ({
          kind: 'registration',
          // Sin token en la lista nueva: el número de socio también la encuentra.
          code: entry.qrToken ?? entry.credentialToken ?? entry.memberCode ?? null,
          ticketCode: null,
          name: entry.athleteName,
          document: offlineDocumentLabel(entry),
          label: null,
          status: entry.status,
          entry,
          doorWindow: allowlist.competitorDoorWindow ?? null,
        }))
    : []

  return [...tickets, ...registrations]
}

/**
 * Marca localmente una entrada como ya escaneada mientras seguimos
 * offline -- evita que ESTE dispositivo deje pasar dos veces el mismo QR
 * antes de poder sincronizar contra el servidor.
 */
export function markCheckedInLocally(
  eventSlug,
  { qrToken = null, qrHash = null, registrationId, windowKey = null, zoneScope = null } = {},
) {
  return withStoreWrite(async () =>
    recordLocalAdmission(eventSlug, {
      ticketKey: await ticketLocalKey(eventSlug, { qrToken, qrHash }),
      registrationId,
      ticketWindowKey: windowKey,
      registrationWindowKey: registrationId ? registrationWindowKey(zoneScope) : null,
    }),
  )
}

async function recordLocalAdmission(
  eventSlug,
  { ticketKey: localKey, registrationId, ticketWindowKey = null, registrationWindowKey: registrationKey = null },
) {
  const admits = (await get(LOCAL_ADMITS_KEY(eventSlug), store)) ?? {
    tickets: [],
    registrations: [],
  }
  if (!Array.isArray(admits.registrations)) admits.registrations = []
  if (!Array.isArray(admits.tickets)) admits.tickets = []
  // Inscripciones por id: un atleta sin membresía no tiene `qrToken`, y
  // comparar `null === null` marcaba como ingresados a todos los que tampoco.
  // Entradas: el QR con el día que consumió.
  const ticketWindow = ticketWindowKey ?? 'once_total'
  if (
    localKey &&
    !ticketAdmits(admits).some((item) => item.key === localKey && item.windowKey === ticketWindow)
  ) {
    admits.tickets.push({ key: localKey, windowKey: ticketWindow })
  }
  const windowKey = registrationKey ?? competitorAccessWindowKey(doorDate())
  const alreadyAdmitted = (admits.registrations ?? []).some(
    (entry) => entry?.registrationId === registrationId && entry?.windowKey === windowKey,
  )
  if (registrationId && !alreadyAdmitted) {
    admits.registrations.push({ registrationId, windowKey })
  }
  await set(LOCAL_ADMITS_KEY(eventSlug), admits, store)

  const allowlist = allowlistMemory.get(eventSlug) ?? (await getAllowlist(eventSlug))
  applyLocalAdmits(allowlist, admits)
}

async function getPendingQueue() {
  return (await get(PENDING_KEY, store)) ?? []
}

async function setPendingQueue(queue) {
  await set(PENDING_KEY, queue, store)
}

// Un IndexedDB trabado (Safari privado, cuota llena) no puede dejar colgada
// la puerta: cada escritura tiene tope, falla con un error propio y la cola
// de escrituras sigue con la próxima.
const STORE_WRITE_TIMEOUT_MS = 5_000

export class OfflineStoreError extends Error {
  constructor(message = 'No se pudo guardar en este teléfono.', { cause } = {}) {
    super(message)
    this.name = 'OfflineStoreError'
    this.cause = cause
  }
}

function withStoreTimeout(promise, ms) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new OfflineStoreError('El almacenamiento local no respondió.')), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

// Tope de cuánto puede retener la cola una escritura que no termina. Quien la
// pidió ya recibió su error a los 5 s; esto solo evita que un IndexedDB
// colgado del todo trabe para siempre a las demás.
const STORE_WRITE_LOCK_MAX_MS = 30_000

const ignore = () => {}

function asStoreError(error) {
  return error instanceof OfflineStoreError ? error : new OfflineStoreError(undefined, { cause: error })
}

// IndexedDB cede el hilo entre el get y el set. Sin esta cola, dos ingresos
// a la vez leen la misma foto y el último write pisa al otro.
//
// La cola se libera cuando la escritura termina DE VERDAD, no cuando vence el
// plazo de quien la pidió. Antes, una escritura lenta (miles de entradas en un
// teléfono de gama baja) soltaba el lock a los 5 s mientras seguía corriendo:
// la siguiente leía la cola vieja en paralelo y una de las dos perdía un
// ingreso. Y una escritura que venció esperando turno ya no corre después: a
// quien la pidió se le dijo que falló.
let storeWrite = Promise.resolve()
function withStoreWrite(task) {
  let abandoned = false
  let didStart = false
  let started = null
  const startedPromise = new Promise((resolve) => {
    started = resolve
  })

  const holdLock = () => {
    if (abandoned) return undefined
    didStart = true
    const work = Promise.resolve().then(task)
    // Envuelta: resolver con la promesa misma la adoptaría, y el plazo de
    // quien espera recién arrancaría cuando la escritura ya terminó.
    started({ work })
    return withStoreTimeout(work, STORE_WRITE_LOCK_MAX_MS).then(ignore, ignore)
  }

  const locks = globalThis.navigator?.locks
  const released = storeWrite.then(() => (locks ? locks.request('plu-checkin-store', holdLock) : holdLock()))
  storeWrite = released.then(ignore, ignore)
  // Si el lock en sí falla, quien espera no queda colgado hasta el plazo.
  released.catch((error) => {
    if (!didStart) started({ work: Promise.reject(error) })
  })

  return withStoreTimeout(
    startedPromise.then(({ work }) => withStoreTimeout(work, STORE_WRITE_TIMEOUT_MS)),
    STORE_WRITE_TIMEOUT_MS * 2,
  ).catch((error) => {
    abandoned = true
    throw asStoreError(error)
  })
}

function forcedEntry(force, reason) {
  if (force !== 'validity' && force !== 'zone') return null
  const trimmed = typeof reason === 'string' ? reason.trim() : ''
  if (trimmed.length < 8) return null
  return { force, reason: trimmed.slice(0, 500) }
}

/** Encola un check-in hecho sin conexión para sincronizar más tarde. */
export function enqueueCheckin({
  eventSlug,
  kind,
  qrToken = null,
  // Lista v2: la fila no trae token. La huella es su identidad local y el id
  // es con lo que se sincroniza (nunca se escanea).
  qrHash = null,
  ticketId = null,
  // QR firmado (PT1) escaneado contra la lista v2: con eso sincroniza el
  // puesto (el servidor lo verifica). Equivale al token: no sale del teléfono
  // más que hacia la API.
  signedCredential = null,
  registrationId,
  gate,
  label,
  force = null,
  reason = null,
  // De la entrada: para saber si consume el ingreso del día o el único.
  accessUsageMode = null,
  accessWindowKey = null,
  // Zonas de la credencial: un QR con puerta y calor consume en el calor otro
  // ingreso (`warmup:…`).
  credentialScopes = null,
  // Zona del puesto: la entrada en calor es otro ingreso del competidor.
  zoneScope = null,
  // «Dejar reingresar» sin señal: no consume ingreso, sólo se audita al
  // sincronizar (20280201100000).
  reentry = false,
}) {
  // Una entrada se sincroniza con su token (escaneada) o con su id (fila de la
  // lista v2). Sin ninguno de los dos no hay con qué acreditarla después:
  // mejor no dejarla pasar como "en cola" (el veredicto ya pide señal). Va
  // antes de abrir el almacén para no confundirse con un fallo de guardado.
  if (kind === 'ticket' && !qrToken && !ticketId) {
    return Promise.reject(
      Object.assign(new Error('Esta entrada necesita señal para registrarse.'), {
        code: 'ticket_not_syncable',
      }),
    )
  }
  return withStoreWrite(async () => {
  const queue = await getPendingQueue()
  // Hora corregida con la del servidor: viaja como `offlineScannedAt` y el
  // servidor decide con ella de qué jornada es el ingreso. Con la hora cruda,
  // un teléfono con la fecha mal mandaba a revisión ingresos válidos.
  const now = doorDate()
  const queuedAt = now.toISOString()
  const windowKey =
    kind === 'registration'
      ? registrationWindowKey(zoneScope, now)
      : ticketLocalWindowKey({ accessUsageMode, accessWindowKey, credentialScopes }, now, zoneScope)
  const ticketKey = kind === 'ticket' ? await ticketLocalKey(eventSlug, { qrToken, qrHash }) : null
  const key = targetKey({ eventSlug, kind, qrToken, ticketKey, registrationId, queuedAt, windowKey, reentry })
  const exception = forcedEntry(force, reason)
  const existing = queue.find((item) => targetKey(item) === key)
  if (existing) {
    // Ya estaba en la cola: esta persona ya entró por este teléfono hoy. Quien
    // llama no puede darlo por un ingreso nuevo (un QR reenviado entraría dos
    // veces sin aviso).
    if (!exception) return { ...existing, duplicate: true }
    const patched = {
      ...existing,
      ...exception,
      // Otro pedido (con excepción), otra clave de idempotencia. Con la misma,
      // si el envío anterior ya había quedado guardado en el servidor, el
      // reenvío volvía como idempotency_conflict y la excepción se perdía.
      localId: crypto.randomUUID(),
      // La excepción la decide quien la suma: es su pedido y sale con su sesión.
      ownerId: getOfflineCheckinOwner() ?? existing.ownerId ?? null,
      status: 'pending',
      attemptCount: 0,
      nextAttemptAt: null,
    }
    await setPendingQueue(queue.map((item) => (item.localId === existing.localId ? patched : item)))
    return patched
  }

  const entry = {
    localId: crypto.randomUUID(),
    eventSlug,
    kind,
    qrToken,
    ...(kind === 'ticket' ? { ticketId, ticketKey, ...(signedCredential ? { signedCredential } : {}) } : {}),
    registrationId,
    gate: gate ?? null,
    label: doorSyncLabel({ label, qrToken: qrToken ?? ticketId, registrationId }),
    deviceId: getDeviceId(),
    // Quién lo registró (H9): sólo esa cuenta lo manda al servidor, que es
    // idempotente por clave y actor. `null` = sin sesión conocida.
    ownerId: getOfflineCheckinOwner(),
    queuedAt,
    windowKey,
    attemptCount: 0,
    nextAttemptAt: null,
    status: 'pending',
    ...(exception ?? {}),
    ...(reentry ? { reentry: true } : {}),
  }
  await setPendingQueue([...queue, entry])
  // El reingreso no es un ingreso: la marca del día ya está (entró antes).
  if (reentry) {
    try {
      await recordSyncJournal({ ...entry, status: 'pending' })
    } catch {
      // Bitácora: sólo para mirar.
    }
    return entry
  }
  // Desde acá el ingreso YA está en la cola y se va a sincronizar. Si la
  // marca local o la bitácora fallan, decir "no se pudo guardar" mandaba a la
  // persona a la mesa con un ingreso que igual se registraba (y el reescaneo
  // salía "ya ingresó"). La cola alcanza para bloquear el QR en este teléfono
  // (findLocalAdmission la mira primero): las otras dos escrituras son extra.
  try {
    await recordLocalAdmission(eventSlug, {
      ticketKey,
      registrationId,
      ticketWindowKey: kind === 'registration' ? null : windowKey,
      registrationWindowKey: kind === 'registration' ? windowKey : null,
    })
  } catch {
    // La marca vuelve al bajar la lista: el ingreso sigue en la cola.
  }
  try {
    await recordSyncJournal({ ...entry, status: 'pending' })
  } catch {
    // Bitácora: sólo para mirar.
  }
  return entry
  })
}

/**
 * ¿Este puesto ya dejó pasar esta credencial hoy y todavía no lo confirmó el
 * servidor? Sirve para no creerle un "habilitado" a un servidor que todavía no
 * recibió el ingreso que está en la cola de este teléfono.
 */
export async function findLocalAdmission(
  eventSlug,
  {
    kind,
    qrToken = null,
    qrHash = null,
    registrationId = null,
    accessUsageMode = null,
    accessWindowKey = null,
    credentialScopes = null,
    zoneScope = null,
  } = {},
) {
  if (!eventSlug || (!qrToken && !qrHash && !registrationId)) return false
  const now = doorDate()
  const windowKey =
    kind === 'registration'
      ? registrationWindowKey(zoneScope, now)
      : ticketLocalWindowKey({ accessUsageMode, accessWindowKey, credentialScopes }, now, zoneScope)
  const ticketKey = kind === 'registration' ? null : await ticketLocalKey(eventSlug, { qrToken, qrHash })
  const key = targetKey({ eventSlug, kind, qrToken, ticketKey, registrationId, windowKey })
  const queue = await getPendingQueue()
  if (queue.some((item) => item.eventSlug === eventSlug && targetKey(item) === key)) return true
  const admits = (await get(LOCAL_ADMITS_KEY(eventSlug), store)) ?? {}
  if (kind === 'registration') {
    return todayRegistrationIds(admits.registrations, now, windowKey).has(registrationId)
  }
  return hasTicketAdmit(admits, ticketKey, windowKey)
}

/**
 * El servidor rechazó el ingreso offline (o lo dejó para revisión): la marca
 * local deja de bloquear la credencial en este puesto.
 */
export function forgetLocalAdmission(
  eventSlug,
  { qrToken = null, ticketKey = null, registrationId = null, windowKey = null } = {},
) {
  return withStoreWrite(async () => {
    // La cola guarda su `ticketKey`; lo viejo, sólo el token.
    const localKey = ticketKey ?? (qrToken ? await ticketLocalKey(eventSlug, { qrToken }) : null)
    const admits = (await get(LOCAL_ADMITS_KEY(eventSlug), store)) ?? null
    if (admits) {
      const next = {
        tickets: (admits.tickets ?? []).filter((item) => {
          const stored = typeof item === 'string' ? item : (item?.key ?? item?.qrToken)
          const key = typeof item === 'string' ? null : (item?.windowKey ?? null)
          const sameTicket = Boolean(stored) && (stored === localKey || stored === qrToken)
          return !(sameTicket && (!windowKey || key == null || key === windowKey))
        }),
        registrations: (admits.registrations ?? []).filter(
          (item) =>
            !(registrationId && item?.registrationId === registrationId && (!windowKey || item?.windowKey === windowKey)),
        ),
      }
      await set(LOCAL_ADMITS_KEY(eventSlug), next, store)
    }
    const allowlist = allowlistMemory.get(eventSlug)
    if (!allowlist) return
    const warmupKey = isWarmupWindowKey(windowKey)
    for (const item of allowlist.tickets ?? []) {
      const key = itemTicketKey(item)
      if (!key || (key !== localKey && key !== qrToken)) continue
      // La puerta y la entrada en calor de un mismo QR son marcas distintas.
      if (!windowKey || warmupKey) item.warmupCheckedInLocally = false
      if (!warmupKey) item.checkedInLocally = false
    }
    for (const item of allowlist.registrations ?? []) {
      const match =
        (qrToken && item.qrToken === qrToken) || (registrationId && item.registrationId === registrationId)
      if (!match) continue
      // La entrada en calor y la puerta general son marcas distintas.
      if (warmupKey) item.warmupCheckedInLocally = false
      else item.checkedInLocally = false
    }
    // Lo que sigue guardado vuelve a marcarse: rechazar el pendiente de ayer
    // no puede reabrir a quien ya entró hoy por este teléfono.
    applyLocalAdmits(allowlist, (await get(LOCAL_ADMITS_KEY(eventSlug), store)) ?? null)
  })
}

/** Bitácora del puesto: qué QR quedó en el teléfono y en qué terminó. */
export function noteSyncJournal(entry) {
  return withStoreWrite(() => recordSyncJournal(entry))
}

async function recordSyncJournal(entry) {
  const journal = (await get(JOURNAL_KEY, store)) ?? []
  const next = {
    localId: entry.localId,
    eventSlug: entry.eventSlug,
    label: doorSyncLabel(entry),
    gate: entry.gate ?? null,
    status: entry.status,
    reason: entry.reason ?? null,
    ownerId: entry.ownerId ?? null,
    at: new Date().toISOString(),
  }
  await set(
    JOURNAL_KEY,
    [next, ...journal.filter((item) => item.localId !== next.localId)].slice(0, JOURNAL_MAX),
    store,
  )
}

export async function listSyncJournal() {
  return (await get(JOURNAL_KEY, store)) ?? []
}

/**
 * Lo que el puesto puede mirar. La cola manda mientras el ingreso no salió:
 * al sincronizar, queda la bitácora (registrado, ya ingresado, rechazado).
 */
export async function listDoorSyncStatus(eventSlug) {
  const [pending, journal] = await Promise.all([listPending(eventSlug), listSyncJournal()])
  const pendingIds = new Set(pending.map((item) => item.localId))
  const open = pending.map((item) => ({
    localId: item.localId,
    label: doorSyncLabel(item),
    gate: item.gate ?? null,
    status: item.status === 'exhausted' ? 'exhausted' : 'pending',
    at: item.queuedAt,
  }))
  const owner = getOfflineCheckinOwner()
  const closed = journal.filter(
    (item) =>
      (!eventSlug || item.eventSlug === eventSlug) &&
      !pendingIds.has(item.localId) &&
      isQueuedForOwner(item, owner),
  )
  return [...open, ...closed]
}

const personText = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null)

/**
 * Quiénes esperan sincronizar en este teléfono, para la lista del puesto. La
 * cola guarda sólo un código corto: el nombre y los últimos cuatro del
 * documento salen de la lista descargada, en memoria. Si esa lista ya no está
 * (venció o se borró con la sesión), queda el código: la persona no se pierde.
 */
export async function listPendingPeople(eventSlug) {
  if (!eventSlug) return []
  const pending = await listPending(eventSlug)
  if (pending.length === 0) return []
  const allowlist = await getAllowlist(eventSlug).catch(() => null)
  const registrations = new Map()
  for (const row of allowlist?.registrations ?? []) {
    if (row?.registrationId) registrations.set(row.registrationId, row)
  }
  const tickets = new Map()
  for (const row of allowlist?.tickets ?? []) {
    const key = itemTicketKey(row)
    if (key) tickets.set(`k:${key}`, row)
    if (row?.ticketId) tickets.set(`i:${row.ticketId}`, row)
  }
  return pending
    .map((item) => {
      const athlete = item.kind === 'registration'
      const row = athlete
        ? registrations.get(item.registrationId)
        : (item.ticketKey && tickets.get(`k:${item.ticketKey}`)) ||
          (item.ticketId && tickets.get(`i:${item.ticketId}`)) ||
          null
      return {
        localId: item.localId,
        kind: athlete ? 'athlete' : 'ticket',
        name: personText(athlete ? row?.athleteName : row?.attendeeName),
        documentLast4: personText(athlete ? row?.documentLast4 : row?.attendeeDocumentLast4),
        detail: personText(
          athlete
            ? [row?.category, row?.division].filter(Boolean).join(' · ')
            : (row?.ticketTypeName ?? row?.credentialLabel),
        ),
        label: doorSyncLabel(item),
        gate: item.gate ?? null,
        at: item.queuedAt ?? null,
        status: item.status === 'exhausted' ? 'exhausted' : 'pending',
        forced: Boolean(item.force),
      }
    })
    .sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')))
}

/** Actualiza intentos, backoff o el tope de una entrada que sigue en la cola. */
export function updatePending(localId, patch) {
  return withStoreWrite(async () => {
  const queue = await getPendingQueue()
  await setPendingQueue(
    queue.map((item) => (item.localId === localId ? { ...item, ...patch } : item)),
  )
  })
}

/**
 * Lo que la cuenta con sesión puede mandar: lo suyo y lo que todavía no tiene
 * dueño. Lo de otra cuenta queda retenido para ella (`countHeldCheckins`).
 * `findLocalAdmission` mira la cola entera: lo retenido sigue bloqueando el QR.
 */
export async function listPending(eventSlug) {
  const queue = await getPendingQueue()
  const owner = getOfflineCheckinOwner()
  return queue.filter(
    (item) => (!eventSlug || item.eventSlug === eventSlug) && isQueuedForOwner(item, owner),
  )
}

/**
 * Cuántos ingresos de este teléfono son de otra cuenta y esperan a que esa
 * cuenta vuelva a entrar. Sólo el número: ni nombres ni códigos.
 */
export async function countHeldCheckins(eventSlug) {
  const queue = await getPendingQueue()
  const owner = getOfflineCheckinOwner()
  return queue.filter(
    (item) => (!eventSlug || item.eventSlug === eventSlug) && isHeldForOtherOwner(item, owner),
  ).length
}

/**
 * Ingresos encolados antes de que la cola tuviera dueño: los adopta la cuenta
 * que sincroniza el evento por primera vez, y quedan suyos (una cuenta que
 * entre después ya no se los lleva). Ver H9 en ACCREDITATION_PHASE04_AUDIT.md.
 */
export function adoptUnownedCheckins(eventSlug, ownerId) {
  if (!ownerId) return Promise.resolve(0)
  return withStoreWrite(async () => {
    const queue = await getPendingQueue()
    let adopted = 0
    const next = queue.map((item) => {
      if ((item.ownerId ?? null) !== null || (eventSlug && item.eventSlug !== eventSlug)) return item
      adopted += 1
      return { ...item, ownerId, ownerAdopted: true }
    })
    if (adopted > 0) await setPendingQueue(next)
    return adopted
  })
}

/** Vuelve a dejar en cola los ingresos que ya fallaron tres veces. */
export function reopenExhaustedCheckins(eventSlug) {
  return withStoreWrite(async () => {
  const queue = await getPendingQueue()
  let reopened = 0
  const owner = getOfflineCheckinOwner()
  const next = queue.map((item) => {
    if (item.status !== 'exhausted' || (eventSlug && item.eventSlug !== eventSlug)) return item
    // Lo de otra cuenta lo reabre su dueño.
    if (!isQueuedForOwner(item, owner)) return item
    reopened += 1
    return { ...item, status: 'pending', attemptCount: 0, nextAttemptAt: null }
  })
  if (reopened > 0) await setPendingQueue(next)
  return reopened
  })
}

export function removePending(localId) {
  return withStoreWrite(async () => {
  const queue = await getPendingQueue()
  await setPendingQueue(queue.filter((item) => item.localId !== localId))
  })
}

async function readResolvedConflicts() {
  return (await get(CONFLICTS_KEY, store)) ?? []
}

/**
 * Lo que queda anotado de un conflicto: lo que muestra el puesto (código corto,
 * puerta, motivo, hora) y de quién es. Sin el QR, el QR firmado ni la huella:
 * el log sobrevive al cierre de sesión en un teléfono que se presta.
 */
function conflictRecord(entry) {
  const record = { ...entry }
  delete record.qrToken
  delete record.signedCredential
  delete record.ticketKey
  return record
}

/** Los conflictos de la cuenta con sesión (y los viejos, sin dueño). */
export async function listResolvedConflicts(eventSlug) {
  const conflicts = await readResolvedConflicts()
  const owner = getOfflineCheckinOwner()
  return conflicts.filter(
    (item) => (!eventSlug || item.eventSlug === eventSlug) && isQueuedForOwner(item, owner),
  )
}

/** Log corto de auditoría: check-ins offline que perdieron la carrera contra otro dispositivo. */
export function addResolvedConflict(entry) {
  return withStoreWrite(async () => {
  // Todas las cuentas: el log de otra no se pisa al anotar uno de esta.
  const conflicts = await readResolvedConflicts()
  await set(
    CONFLICTS_KEY,
    // Hasta 200: en un envío de cientos de ingresos, los rechazos del
    // principio no pueden perderse de vista en la misma pasada.
    [conflictRecord({ ...entry, resolvedAt: new Date().toISOString() }), ...conflicts.filter(
      (item) => item.localId !== entry.localId,
    )].slice(0, 200),
    store,
  )
  })
}

/**
 * Cola de telemetría de escaneo (`src/services/checkinTelemetry.js`) para
 * cuando `flush()` no tiene señal -- el mismo patrón que `pendingQueue`, pero
 * para intentos, no para check-ins reales. Se drena cuando vuelve la
 * conexión (`useOfflineCheckinSync.js`).
 */
export function enqueueScanEvent(attempt) {
  return withStoreWrite(async () => {
  const queue = (await get(SCAN_TELEMETRY_KEY, store)) ?? []
  // Un lote que vuelve a fallar no duplica los intentos que ya estaban.
  if (attempt?.clientId && queue.some((item) => item?.clientId === attempt.clientId)) return
  const next = [...queue, attempt].slice(-SCAN_TELEMETRY_MAX)
  await set(SCAN_TELEMETRY_KEY, next, store)
  })
}

export async function listPendingScanEvents() {
  return (await get(SCAN_TELEMETRY_KEY, store)) ?? []
}

/** Saca del disco sólo los intentos ya confirmados por el servidor. */
export function clearScanEvents(clientIds) {
  return withStoreWrite(async () => {
  const ids = new Set(clientIds)
  const queue = (await get(SCAN_TELEMETRY_KEY, store)) ?? []
  await set(
    SCAN_TELEMETRY_KEY,
    queue.filter((item) => !ids.has(item.clientId)),
    store,
  )
  })
}
