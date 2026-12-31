import { ApiError, apiGet, apiPost, apiPut } from '../lib/api.js'
import { registerMemoryCache } from '../lib/memoryCaches.js'
import { getMembershipLifecycle, MEMBERSHIP_LIFECYCLE } from './membershipService.js'
import {
  MEMBERSHIP_SHIRT_ERRORS,
  MEMBERSHIP_SHIRT_SIZES,
  MEMBERSHIP_SHIRT_STATUS,
  MEMBERSHIP_SHIRTS_ALL_SEASONS,
  membershipShirtStatus,
} from '../../shared/membershipShirt.js'

const MINE_PATH = '/api/athletes/me/membership-shirts'
const ADMIN_PATH = '/api/athletes/admin/membership-shirts'
const CACHE_TTL_MS = 60_000
const REMINDERS_TIMEOUT_MS = 55_000
const DAY_MS = 86_400_000
const ELIGIBLE = new Set([
  MEMBERSHIP_LIFECYCLE.CURRENT,
  MEMBERSHIP_LIFECYCLE.EXPIRING,
  MEMBERSHIP_LIFECYCLE.SCHEDULED,
])
const UNCONFIRMED_STATUSES = new Set([0, 502, 503, 504])
const ERROR_COPY = {
  [MEMBERSHIP_SHIRT_ERRORS.NOT_FOUND]: 'errors.notFound',
  [MEMBERSHIP_SHIRT_ERRORS.NOT_ELIGIBLE]: 'errors.notEligible',
  [MEMBERSHIP_SHIRT_ERRORS.DELIVERED]: 'errors.delivered',
  [MEMBERSHIP_SHIRT_ERRORS.SIZE_CHANGED]: 'errors.sizeChanged',
  [MEMBERSHIP_SHIRT_ERRORS.MAIL_UNAVAILABLE]: 'errors.mailUnavailable',
}

let mineCache = null
registerMemoryCache(() => {
  mineCache = null
})

const listeners = new Set()
const publish = (update) => listeners.forEach((listener) => listener(update))

/** Avisa cuando cambian las remeras propias. `update` recibe y devuelve la lista. */
export function subscribeMembershipShirts(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Temporadas con derecho a remera que siguen sin talle. */
export function pendingMembershipShirtSeasons(shirts = []) {
  return shirts
    .filter((shirt) => membershipShirtStatus(shirt) === MEMBERSHIP_SHIRT_STATUS.MISSING)
    .map((shirt) => shirt.season)
}

/**
 * Firma de las afiliaciones que dan derecho a remera, o '' si no hay ninguna.
 * Solo decide si vale la pena consultar: la elegibilidad la resuelve la API.
 * Mira un día para atrás por si el reloj del dispositivo va adelantado, y
 * suma el vencimiento para releer cuando una renovación extiende la misma fila.
 */
export function membershipShirtAccessKey(memberships = [], today = new Date()) {
  const yesterday = new Date(today.getTime() - DAY_MS)
  return (memberships ?? [])
    .filter(
      (membership) => membership && ELIGIBLE.has(getMembershipLifecycle(membership, yesterday)),
    )
    .map(
      (membership) =>
        `${membership.id ?? membership.memberCode ?? 'member'}@${membership.expirationDate ?? ''}`,
    )
    .sort()
    .join(',')
}

const invalidResponse = () => new ApiError('Respuesta inválida.', { status: 0, body: {} })

function shirtFrom(body) {
  if (!body?.shirt?.season || !body.shirt.size) throw invalidResponse()
  return body.shirt
}

/** Volver a la pestaña dentro del minuto no repite el pedido. */
export function fetchMyMembershipShirts(cacheKey, { force = false } = {}) {
  if (!force && mineCache?.key === cacheKey && Date.now() - mineCache.at < CACHE_TTL_MS) {
    return mineCache.promise
  }
  const entry = { key: cacheKey, at: Date.now(), promise: null }
  entry.promise = apiGet(MINE_PATH).then(
    (body) => {
      const shirts = body?.available && Array.isArray(body.shirts) ? body.shirts : []
      // Una respuesta que ya fue reemplazada no pisa el aviso.
      if (mineCache === entry) publish(() => shirts)
      return shirts
    },
    (error) => {
      if (mineCache === entry) mineCache = null
      // API anterior a esta función: el bloque no se muestra.
      if (error instanceof ApiError && error.status === 404) return []
      throw error
    },
  )
  mineCache = entry
  return entry.promise
}

export async function saveMyMembershipShirt({ season, size }) {
  try {
    const saved = shirtFrom(await apiPut(MINE_PATH, { season, size }))
    publish((shirts) => replaceMembershipShirt(shirts, saved))
    return saved
  } finally {
    mineCache = null
  }
}

export function replaceMembershipShirt(shirts, next) {
  return shirts.map((shirt) => (shirt.season === next.season ? next : shirt))
}

const errorCopyKey = (error) =>
  error instanceof ApiError ? ERROR_COPY[error.body?.code] : undefined

/** El estado cambió en otro lado: conviene releer. */
export function isStaleMembershipShirtError(error) {
  return Boolean(errorCopyKey(error))
}

/** No hubo respuesta o se cortó en el camino: el cambio pudo haberse guardado igual. */
export function isUnconfirmedMembershipShirtError(error) {
  return error instanceof ApiError && UNCONFIRMED_STATUSES.has(error.status)
}

/** Los conflictos conocidos salen en el idioma de la pantalla. */
export function membershipShirtErrorMessage(error, t, fallbackKey) {
  const key = errorCopyKey(error)
  if (key) return t(key)
  return error instanceof ApiError && error.status === 429 ? t('errors.tooMany') : t(fallbackKey)
}

export function membershipShirtRosterPath(path, season) {
  if (season === MEMBERSHIP_SHIRTS_ALL_SEASONS) return `${path}?scope=${season}`
  return season ? `${path}?season=${encodeURIComponent(season)}` : path
}

function normalize(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
}

/** Una fila por atleta y temporada: en la vista conjunta un atleta se repite. */
function toRosterRow(row) {
  return {
    ...row,
    id: `${row.athleteId}:${row.season}`,
    status: membershipShirtStatus(row),
    search: normalize([row.fullName, row.documentId, row.memberCode, row.gym].join(' ')),
  }
}

export async function fetchMembershipShirtRoster(season, { signal } = {}) {
  const body = await apiGet(membershipShirtRosterPath(ADMIN_PATH, season), { signal })
  if (typeof body?.available !== 'boolean' || !Array.isArray(body.rows)) throw invalidResponse()
  const allSeasons = body.allSeasons === true
  const reminders = body.reminders?.available === true ? body.reminders : null
  const reminderByRow = new Map(
    (reminders?.rows ?? []).map((item) => [`${item.athleteId}:${item.season}`, item]),
  )
  const rows = body.rows.map((row) => {
    const next = toRosterRow({ ...row, season: row.season ?? body.season })
    const reminder = reminderByRow.get(next.id)
    return reminder ? { ...next, reminder } : next
  })
  // Sin temporada por fila no se sabe qué remera se está tocando.
  if (rows.some((row) => !row.season)) throw invalidResponse()
  return {
    available: body.available,
    allSeasons,
    season: allSeasons ? MEMBERSHIP_SHIRTS_ALL_SEASONS : (body.season ?? null),
    seasons: Array.isArray(body.seasons) ? body.seasons : [],
    truncated: Boolean(body.truncated),
    reminders: reminders ? { automatic: reminders.automatic === true } : null,
    rows,
  }
}

/** Avisos de las filas sin talle. `ready` cuenta personas: sale un mail por atleta. */
export function summarizeMembershipShirtReminders(rows) {
  const missing = rows.filter(
    (row) => row.status === MEMBERSHIP_SHIRT_STATUS.MISSING && row.reminder,
  )
  const undeliverable = missing.filter((row) => row.reminder.undeliverable).length
  const notified = missing.filter(
    (row) => !row.reminder.undeliverable && row.reminder.sent > 0,
  ).length
  return {
    missing: missing.length,
    undeliverable,
    notified,
    unsent: missing.length - undeliverable - notified,
    ready: new Set(missing.filter((row) => row.reminder.canSend).map((row) => row.athleteId)).size,
  }
}

/**
 * Manda los avisos por tandas hasta terminar. Corta si una tanda no logra
 * enviar ninguno: `remaining` son los que quedaron sin salir.
 */
export async function sendMembershipShirtReminders({ season, athleteId, onProgress } = {}) {
  const payload = {
    ...(season && season !== MEMBERSHIP_SHIRTS_ALL_SEASONS ? { season } : {}),
    ...(athleteId ? { athleteId } : {}),
  }
  let sent = 0
  for (;;) {
    const body = await apiPost(`${ADMIN_PATH}/reminders`, payload, {
      timeoutMs: REMINDERS_TIMEOUT_MS,
    })
    if (!Number.isInteger(body?.sent) || !Number.isInteger(body?.remaining)) throw invalidResponse()
    sent += body.sent
    onProgress?.(sent)
    if (body.sent === 0 || body.remaining === 0) return { sent, remaining: body.remaining }
  }
}

/** Cada palabra tiene que aparecer; un DNI con puntos también encuentra. */
function searchTerms(query) {
  return normalize(query)
    .split(/\s+/)
    .filter(Boolean)
    .map((term) => (/^\d{1,3}(\.\d{3})+$/.test(term) ? term.replaceAll('.', '') : term))
}

export function filterMembershipShirtRows(rows, { query = '', status = 'all', size = 'all' } = {}) {
  const terms = searchTerms(query)
  if (terms.length === 0 && status === 'all' && size === 'all') return rows
  return rows.filter(
    (row) =>
      (status === 'all' || row.status === status) &&
      (size === 'all' || row.size === size) &&
      terms.every((term) => row.search.includes(term)),
  )
}

/** Orden por talle real (XS < S < … < 4XL); sin talle, al final. */
export function membershipShirtSizeRank(row) {
  const rank = MEMBERSHIP_SHIRT_SIZES.indexOf(row.size)
  return rank === -1 ? MEMBERSHIP_SHIRT_SIZES.length : rank
}

export function applyMembershipShirtUpdate(rows, athleteId, shirt) {
  return rows.map((row) =>
    row.athleteId === athleteId && row.season === shirt.season
      ? toRosterRow({ ...row, shirtId: shirt.id, size: shirt.size, deliveredAt: shirt.deliveredAt })
      : row,
  )
}

export async function saveMembershipShirtAsStaff({ athleteId, season, size }) {
  return shirtFrom(
    await apiPut(`${ADMIN_PATH}/athletes/${encodeURIComponent(athleteId)}`, { season, size }),
  )
}

export async function setMembershipShirtDelivery({ shirtId, delivered, size }) {
  return shirtFrom(
    await apiPut(`${ADMIN_PATH}/${encodeURIComponent(shirtId)}/delivery`, { delivered, size }),
  )
}
