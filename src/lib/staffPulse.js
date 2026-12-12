/**
 * Pulso del equipo de Seguridad — PLU ARG
 *
 * Cuándo preguntar "¿Está todo OK?" y qué hacer con la respuesta si no hay
 * señal. Sin React: la pantalla (useStaffPulse) solo lee esto.
 *
 * - Cada 40 min desde la última respuesta de ESTA cuenta en ESTE evento. La
 *   hora queda en el teléfono: recargar la pestaña no vuelve a preguntar.
 * - La primera, a los 3 min de abrir el puesto: el tablero ve rápido quién
 *   está operando, sin interrumpir el arranque.
 * - La respuesta sale con un id propio y espera en una cola local hasta que el
 *   servidor la confirma. El servidor descarta los reintentos por ese id.
 */

export const PULSE_INTERVAL_MS = 40 * 60_000
export const PULSE_FIRST_DELAY_MS = 3 * 60_000
export const PULSE_TOPICS = ['camera', 'signal', 'list', 'crowd', 'people', 'other']

const STATE_PREFIX = 'plu.staffPulse.v1:'
const OUTBOX_KEY = 'plu.staffPulse.outbox.v1'
const OUTBOX_MAX = 12
// Una respuesta que no pudo salir en 3 h ya no describe el puesto: se descarta
// (el servidor tampoco acepta horas tan viejas).
const OUTBOX_MAX_AGE_MS = 3 * 60 * 60_000

function storage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

function readJson(key, fallback) {
  try {
    const raw = storage()?.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key, value) {
  try {
    storage()?.setItem(key, JSON.stringify(value))
  } catch {
    // Sin espacio o modo privado: el pulso sigue, solo que sin memoria.
  }
}

const stateKey = (eventSlug, accountId) => `${STATE_PREFIX}${eventSlug}:${accountId}`

/** Un pedido de chequeo más viejo que esto ya no abre la pregunta. */
export const PULSE_REQUEST_FRESH_MS = 15 * 60_000

export function readPulseState(eventSlug, accountId) {
  const state = readJson(stateKey(eventSlug, accountId), {})
  return {
    lastAnsweredAt: Number.isFinite(state.lastAnsweredAt) ? state.lastAnsweredAt : null,
    lastRequestId: typeof state.lastRequestId === 'string' ? state.lastRequestId : null,
  }
}

export function markPulseAnswered(eventSlug, accountId, at = Date.now(), requestId = null) {
  const previous = readPulseState(eventSlug, accountId)
  writeJson(stateKey(eventSlug, accountId), {
    lastAnsweredAt: at,
    lastRequestId: requestId ?? previous.lastRequestId,
  })
}

/**
 * ¿Este pedido de chequeo le abre la pregunta a esta persona? Solo si es
 * reciente, no lo contestó ya y no contestó después de que se pidió.
 */
export function pulseRequestApplies(request, { lastAnsweredAt = null, lastRequestId = null, now = Date.now() }) {
  if (!request?.id || !request.requestedAt) return false
  const at = Date.parse(request.requestedAt)
  if (!Number.isFinite(at) || now - at > PULSE_REQUEST_FRESH_MS) return false
  if (request.id === lastRequestId) return false
  if (Number.isFinite(lastAnsweredAt) && lastAnsweredAt >= at) return false
  return true
}

/** Cuándo toca la próxima pregunta. */
export function nextPulseDueAt({ lastAnsweredAt = null, openedAt, now = Date.now() }) {
  if (Number.isFinite(lastAnsweredAt) && lastAnsweredAt <= now) return lastAnsweredAt + PULSE_INTERVAL_MS
  return openedAt + PULSE_FIRST_DELAY_MS
}

/** Arma lo que se manda. `crypto.randomUUID` lo da cualquier navegador del puesto (HTTPS). */
export function buildPulsePayload({
  eventSlug,
  ok,
  note = '',
  topics = [],
  pendingOffline = null,
  online = null,
  release = null,
  deviceId = null,
  clientErrors = null,
  requestId = null,
  now = Date.now(),
  id = crypto.randomUUID(),
}) {
  const payload = { id, eventSlug, ok, answeredAt: new Date(now).toISOString() }
  if (!ok) {
    payload.note = String(note ?? '').trim().slice(0, 500)
    const clean = [...new Set(topics)].filter((topic) => PULSE_TOPICS.includes(topic))
    if (clean.length) payload.topics = clean
  }
  if (Number.isSafeInteger(pendingOffline) && pendingOffline >= 0) payload.pendingOffline = pendingOffline
  if (typeof online === 'boolean') payload.online = online
  if (release) payload.release = String(release).slice(0, 60)
  if (deviceId) payload.deviceId = String(deviceId).slice(0, 120)
  if (Number.isSafeInteger(clientErrors) && clientErrors >= 0) payload.clientErrors = Math.min(clientErrors, 100_000)
  if (requestId) payload.requestId = requestId
  return payload
}

export function readPulseOutbox(now = Date.now()) {
  const items = readJson(OUTBOX_KEY, [])
  return Array.isArray(items)
    ? items.filter((item) => item?.id && now - Date.parse(item.answeredAt) < OUTBOX_MAX_AGE_MS)
    : []
}

/** La respuesta guarda de quién es: con otra cuenta en el teléfono no sale a su nombre. */
export function enqueuePulse(payload, owner) {
  const items = readPulseOutbox().filter((item) => item.id !== payload.id)
  items.push({ ...payload, owner: String(owner ?? '') })
  writeJson(OUTBOX_KEY, items.slice(-OUTBOX_MAX))
}

function removeFromOutbox(id) {
  writeJson(OUTBOX_KEY, readPulseOutbox().filter((item) => item.id !== id))
}

/**
 * ¿Vale la pena reintentar? Red caída, 5xx, 408 o 429 sí. Un 401 también: la
 * sesión venció en la puerta y la respuesta sale cuando vuelva a entrar (la
 * cola es por cuenta, nunca sale a nombre de otra). El resto de los 4xx no
 * va a cambiar.
 */
export function isRetryablePulseError(error) {
  const status = Number(error?.status)
  if (!Number.isFinite(status) || status === 0) return true
  if (status === 503 && error?.body?.code === 'pulse_unavailable') return false
  return status >= 500 || status === 401 || status === 408 || status === 429
}

let flushing = null

/**
 * Manda lo que haya en la cola, en orden. Uno solo a la vez por pestaña: dos
 * vaciados en paralelo mandarían la misma respuesta dos veces (el servidor la
 * descartaría igual, pero es tráfico de más en la puerta).
 * @returns {Promise<{ sent: number, left: number, unavailable: boolean }>}
 */
export function flushPulseOutbox(send, owner) {
  // El vaciado en curso leyó la cola antes: una respuesta que entró después
  // sale en una pasada más, apenas termine (si no, esperaba a la próxima).
  if (flushing) return flushing.then(() => flushPulseOutbox(send, owner))
  flushing = (async () => {
    let sent = 0
    let unavailable = false
    const mine = readPulseOutbox().filter((item) => item.owner === String(owner ?? ''))
    for (const { owner: _owner, ...item } of mine) {
      try {
        // La hora de envío deja que el servidor corrija un reloj de teléfono
        // corrido: lo que pasó entre contestar y mandar es lo único que cuenta.
        await send({ ...item, sentAt: new Date().toISOString() })
        removeFromOutbox(item.id)
        sent += 1
      } catch (error) {
        if (error?.body?.code === 'pulse_unavailable') unavailable = true
        if (isRetryablePulseError(error)) break
        removeFromOutbox(item.id)
      }
    }
    return { sent, left: readPulseOutbox().filter((item) => item.owner === String(owner ?? '')).length, unavailable }
  })().finally(() => {
    flushing = null
  })
  return flushing
}

/**
 * Versión en uso: dice si el puesto quedó con una versión vieja. Es el commit
 * del deploy (VITE_PLU_BUILD_ID), el mismo con el que el servidor compara;
 * sin él (dev), el nombre del bundle de arranque.
 */
export function currentPulseRelease() {
  const build = import.meta.env.VITE_PLU_BUILD_ID
  if (typeof build === 'string' && build && build !== 'dev') return build.slice(0, 60)
  try {
    const entry = document.querySelector('script[type="module"][src*="/assets/"]')
    return entry?.getAttribute('src')?.split('/').pop()?.slice(0, 60) ?? null
  } catch {
    return null
  }
}
