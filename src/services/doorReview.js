import { getAllowlist, listResolvedConflicts } from '../lib/offlineCheckinDb.js'
import { getOfflineCheckinOwner } from '../lib/offlineCheckinOwner.js'

/**
 * "Para revisar" del puesto: ingresos hechos sin señal que el servidor no
 * registró al volver la conexión (ya había entrado por otra puerta, fuera de
 * vigencia, sin pago…). Esa persona ya está adentro, así que la puerta tiene
 * que verla con nombre y motivo. Solo lectura: la cola y su log son de
 * `offlineCheckinDb` / `offlineCheckinSync` y acá no se cambian.
 */

/** Por qué no quedó registrado, en el idioma de la puerta. */
export const DOOR_REVIEW_REASON_KEYS = {
  PLU06: 'admin.checkin.offline.conflictReason.alreadyIn',
  previous_day: 'admin.checkin.offline.previousDay',
  offline_review: 'admin.checkin.offline.offlineReview',
  event_scope: 'admin.checkin.offline.conflictReason.otherEvent',
  not_found: 'admin.checkin.offline.queueStatus.not_found',
  PLU05: 'admin.checkin.offline.conflictReason.notPaid',
  PLU14: 'admin.checkin.offline.conflictReason.notValidNow',
  PLU15: 'admin.checkin.offline.conflictReason.notValidNow',
  PLU16: 'admin.checkin.offline.conflictReason.wrongZone',
  // Reingreso sin señal de alguien que no había entrado ese día (20280201100000).
  PLU18: 'admin.checkin.offline.conflictReason.notEnteredToday',
  // La clave del envío ya se había usado: no se sabe si este entró.
  idempotency_conflict: 'admin.checkin.offline.door.reasonUnknown',
}

const FALLBACK_REASON_KEY = 'admin.checkin.offline.queueStatus.rejected'

// Lo de "para revisar" es de la jornada: lo de ayer ya se resolvió en la puerta.
export const DOOR_REVIEW_WINDOW_MS = 24 * 60 * 60 * 1000
// La lista se corta; la cifra no: el puesto sabe cuántos son en total.
export const DOOR_REVIEW_LIST_LIMIT = 30

function seenKey(eventSlug) {
  // Por cuenta: lo que vio una cuenta no apaga el aviso de otra en el mismo teléfono.
  const owner = getOfflineCheckinOwner() ?? 'sin-cuenta'
  return `plu.door.reviewSeen.${eventSlug}.${owner}`
}

/** Hasta cuándo (ms) la cuenta con sesión ya vio la lista de este evento. */
export function readDoorReviewSeen(eventSlug) {
  try {
    return Number(window.localStorage.getItem(seenKey(eventSlug))) || 0
  } catch {
    return 0
  }
}

export function writeDoorReviewSeen(eventSlug, at) {
  try {
    window.localStorage.setItem(seenKey(eventSlug), String(at))
  } catch {
    // Sin almacenamiento el aviso vuelve a salir: mejor de más que de menos.
  }
}

/**
 * Los rechazos de las últimas 24 h de la cuenta con sesión, del más nuevo al
 * más viejo, con el nombre de la lista descargada (la cola guarda sólo el
 * código). `items` trae los primeros 30; `times` son los instantes de todos,
 * para contar los no vistos aunque la lista se corte; `ids` son los `localId`
 * de todos, para que "Enviados recién" no muestre como enviado (con tilde) a
 * quien el servidor rechazó al sincronizar.
 */
export async function loadDoorReview(eventSlug, now = Date.now()) {
  if (!eventSlug) return { items: [], times: [], ids: [] }
  const conflicts = await listResolvedConflicts(eventSlug)
  const recent = (conflicts ?? [])
    .map((item) => ({ item, at: Date.parse(String(item?.resolvedAt ?? '')) }))
    .filter(({ at }) => Number.isFinite(at) && now - at <= DOOR_REVIEW_WINDOW_MS)
    .sort((a, b) => b.at - a.at)
  if (!recent.length) return { items: [], times: [], ids: [] }
  const shown = recent.slice(0, DOOR_REVIEW_LIST_LIMIT)
  const allowlist = await getAllowlist(eventSlug).catch(() => null)
  const registrations = new Map()
  for (const row of allowlist?.registrations ?? []) {
    if (row?.registrationId) registrations.set(row.registrationId, row)
  }
  const tickets = new Map()
  for (const row of allowlist?.tickets ?? []) {
    if (row?.ticketId) tickets.set(`i:${row.ticketId}`, row)
    if (row?.ticketCode) tickets.set(`c:${row.ticketCode}`, row)
  }
  const items = shown.map(({ item, at }) => {
    const athlete = item.kind === 'registration'
    const row = athlete
      ? registrations.get(item.registrationId)
      : (item.ticketId && tickets.get(`i:${item.ticketId}`)) ||
        (item.label && tickets.get(`c:${item.label}`)) ||
        null
    const name = String((athlete ? row?.athleteName : row?.attendeeName) ?? '').trim()
    return {
      localId: item.localId,
      kind: athlete ? 'athlete' : 'ticket',
      name: name || item.label || '—',
      reasonKey: DOOR_REVIEW_REASON_KEYS[item.reason] ?? FALLBACK_REASON_KEY,
      admittedAt: item.queuedAt ?? null,
      gate: item.gate ?? null,
      resolvedAt: at,
    }
  })
  return {
    items,
    times: recent.map(({ at }) => at),
    ids: recent.map(({ item }) => item.localId).filter(Boolean),
  }
}
