import { CHECKIN_SYNC, nextRetryDelayMs } from '../lib/checkinSyncConfig.js'
import { doorNow } from '../lib/doorClock.js'
import { competitorAccessWindowKey } from '../lib/ticketValidityPolicy.js'
import { getOfflineCheckinOwner, isQueuedForOwner } from '../lib/offlineCheckinOwner.js'
import {
  addResolvedConflict,
  adoptUnownedCheckins,
  downloadAllowlist as saveAllowlist,
  forgetLocalAdmission,
  getAllowlist,
  listPending,
  noteSyncJournal,
  purgeDoorAllowlists,
  removePending,
  touchAllowlistDownload,
  updatePending,
} from '../lib/offlineCheckinDb.js'
import { requestDurableStorage } from '../lib/durableStorage.js'
import { checkInRegistration, getEventCheckinAllowlist } from './athleteApi.js'
import { checkInTicket, checkInTicketById } from './ticketApi.js'
import {
  classifyCheckinFailure,
  existingCheckIn,
  isAlreadyAdmittedConflict,
  isOfflineReviewRejection,
  isOwnLostAdmission,
} from './checkinFailure.js'
import { runDoorAttempts } from './doorRetry.js'

/**
 * offlineCheckinSync.js — PLU ARG
 *
 * Descarga la allow-list de un evento y drena la cola de check-ins hechos
 * sin conexión (offlineCheckinDb.js) contra el backend real, en orden
 * FIFO. La garantía de "no se puede dejar pasar dos veces" no se
 * reinventa acá: ya existe en el unique() de check_ins (ver
 * supabase/migrations/20260706030000_phase1_events_ticketing.sql) — el
 * primer check-in que llega al servidor gana, el segundo choca (PLU06,
 * status 409) y eso es lo que este módulo interpreta como "conflicto
 * resuelto", no como un error.
 */

function asAllowlistResponse(result) {
  if (result && Object.hasOwn(result, 'notModified')) return result
  return { notModified: false, etag: result?.etag ?? null, data: result }
}

const allowlistDownloads = new Map()
const checkinDrains = new Map()

async function downloadAllowlistOnce(eventSlug, fetchList) {
  const cached = await getAllowlist(eventSlug)
  let response
  try {
    response = await runDoorAttempts(() => fetchList(eventSlug, { etag: cached?.etag ?? null }))
  } catch (error) {
    // Sin sesión o sin permiso, la lista que identifica personas no se queda.
    if (classifyCheckinFailure(error) === 'auth') await purgeDoorAllowlists().catch(() => {})
    throw error
  }
  const result = asAllowlistResponse(response)
  if (result.notModified) {
    return (await touchAllowlistDownload(eventSlug, result.etag)) ?? cached
  }
  return saveAllowlist(eventSlug, result.data ?? {}, { etag: result.etag ?? null })
}

/**
 * Una sola descarga por evento aunque el puesto y el aviso en vivo la pidan
 * juntos. `fetchList` cambia la ruta (el puesto de Seguridad tiene la suya);
 * la lista y lo que se guarda son los mismos.
 */
export function downloadAllowlist(eventSlug, { fetchList = getEventCheckinAllowlist } = {}) {
  // Bajar la lista es preparar el teléfono para operar sin señal: es el
  // momento de pedir que el navegador no desaloje la cola. No bloquea.
  void requestDurableStorage()
  const current = allowlistDownloads.get(eventSlug)
  if (current) return current
  const task = downloadAllowlistOnce(eventSlug, fetchList).finally(() => {
    if (allowlistDownloads.get(eventSlug) === task) allowlistDownloads.delete(eventSlug)
  })
  allowlistDownloads.set(eventSlug, task)
  return task
}

function pendingKey(entry) {
  if (entry?.kind === 'registration') return `r:${entry.registrationId ?? ''}`
  // Lista v2: las filas sin token se distinguen por su clave local (huella).
  return `t:${entry?.ticketKey ?? entry?.qrToken ?? entry?.ticketId ?? ''}`
}

function isDue(entry, now) {
  if (entry.status === 'exhausted') return false
  if (!entry.nextAttemptAt) return true
  const at = Date.parse(entry.nextAttemptAt)
  return Number.isNaN(at) || at <= now
}

/**
 * Sin señal, timeout, 5xx o 429 no dicen nada del ingreso: esperan con
 * backoff, pero no gastan intentos. Un corte de un par de minutos no puede
 * dejar la cola "agotada". Sólo lo que el servidor contestó y no se entiende
 * (`other`) cuenta para el tope.
 */
const TRANSIENT_FAILURES = new Set(['network', 'server', 'rate_limited'])

async function scheduleRetry(entry, failure, now) {
  if (TRANSIENT_FAILURES.has(failure)) {
    const transientCount = (entry.transientCount ?? 0) + 1
    const nextAttemptAt = new Date(now + nextRetryDelayMs(transientCount)).toISOString()
    // Cuándo salió este envío sin respuesta: si el servidor igual lo guardó,
    // el PLU06 del reenvío se reconoce como propio por esta hora
    // (isSameQueuedAdmission), no por la cuenta sola.
    const sentAt = new Date(doorNow()).toISOString()
    await updatePending(entry.localId, {
      transientCount,
      status: 'pending',
      nextAttemptAt,
      lastError: failure,
      firstSentAt: entry.firstSentAt ?? sentAt,
      lastSentAt: sentAt,
    })
    return {
      localId: entry.localId,
      outcome: 'retry',
      transient: true,
      nextAttemptAt,
      attemptCount: entry.attemptCount ?? 0,
    }
  }

  const attemptCount = (entry.attemptCount ?? 0) + 1
  if (attemptCount >= CHECKIN_SYNC.maxAttempts) {
    await updatePending(entry.localId, {
      attemptCount,
      status: 'exhausted',
      nextAttemptAt: null,
      lastError: failure,
    })
    await noteSyncJournal({ ...entry, status: 'exhausted' })
    return { localId: entry.localId, outcome: 'exhausted', attemptCount }
  }

  const nextAttemptAt = new Date(now + nextRetryDelayMs(attemptCount)).toISOString()
  await updatePending(entry.localId, {
    attemptCount,
    status: 'pending',
    nextAttemptAt,
    lastError: failure,
  })
  return { localId: entry.localId, outcome: 'retry', nextAttemptAt, attemptCount }
}

/**
 * Día que consumió el ingreso encolado. Los nuevos lo guardan; los viejos de
 * un competidor se deducen de la hora del escaneo. Una entrada vieja sin día
 * no se juzga acá (lo hace el servidor con `offlineScannedAt`).
 */
function entryDayKey(entry) {
  if (typeof entry.windowKey === 'string') {
    return entry.windowKey.startsWith('event_day:') ? entry.windowKey : null
  }
  if (entry.kind !== 'registration') return null
  const queuedAt = Date.parse(entry.queuedAt)
  return Number.isFinite(queuedAt) ? competitorAccessWindowKey(new Date(queuedAt)) : null
}

// Margen para relojes y latencia entre el teléfono y el servidor.
const OWN_ADMISSION_SKEW_MS = 60_000

/**
 * El PLU06 es este mismo ingreso (llegó y se perdió la respuesta) solo si esta
 * cuenta lo registró cuando este teléfono lo estaba mandando: junto al escaneo
 * (el intento en vivo que agotó su tiempo y cayó a la cola) o entre los envíos
 * de la cola que quedaron sin respuesta. La cuenta puede estar abierta en otro
 * teléfono, y el servidor solo sabe decir "fue esta cuenta": un ingreso de la
 * misma cuenta fuera de esos momentos es otro escaneo del mismo QR (una
 * captura reenviada, otro puesto sin señal). Eso es un doble ingreso y va a
 * conflictos, no a "sincronizado". Uno anterior al escaneo también.
 * El servidor guarda su propia hora al sincronizar; `queuedAt` y los envíos
 * ya son la hora del teléfono corregida con la del servidor.
 */
function isSameQueuedAdmission(checkIn, entry) {
  if (!isOwnLostAdmission(checkIn, { retried: true })) return false
  const at = Date.parse(checkIn?.at ?? '')
  const queued = Date.parse(entry?.queuedAt ?? '')
  if (!Number.isFinite(at) || !Number.isFinite(queued)) return false
  if (at < queued - OWN_ADMISSION_SKEW_MS) return false
  if (at <= queued + OWN_ADMISSION_SKEW_MS) return true
  const firstSent = Date.parse(entry?.firstSentAt ?? '')
  const lastSent = Date.parse(entry?.lastSentAt ?? '')
  if (!Number.isFinite(firstSent) || !Number.isFinite(lastSent)) return false
  return (
    at >= firstSent - CHECKIN_SYNC.syncRequestTimeoutMs - OWN_ADMISSION_SKEW_MS &&
    at <= lastSent + OWN_ADMISSION_SKEW_MS
  )
}

// Mismo formato que acepta el servidor (Idempotency-Key).
const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,128}$/

/** Rutas del escáner del panel. El puesto de Seguridad pasa las suyas. */
export const PANEL_SYNC_API = Object.freeze({
  // Escaneada: con su token. Fila de la lista v2 (sin token): por id, sin
  // ingreso forzado; el servidor aplica las mismas reglas.
  ticket: (entry, options) =>
    entry.qrToken
      ? checkInTicket(entry.qrToken, entry.gate, options)
      : checkInTicketById(entry.ticketId, entry.gate, options),
  registration: (entry, options) => checkInRegistration(entry.registrationId, entry.gate, options),
})

/**
 * Un 2xx prueba el ingreso solo si trae su fila (`checkIn.id`; con el motor
 * puede venir dentro del veredicto). Cualquier otro 2xx — un cuerpo vacío, una
 * página de un intermediario, una versión del servidor que responde otra cosa —
 * no dice que la persona quedó registrada, y darlo por sincronizado borraría
 * de la cola un ingreso que el servidor no tiene.
 */
function confirmsAdmission(response) {
  return Boolean(response?.checkIn?.id ?? response?.accreditation?.checkIn?.id)
}

/**
 * Un 404 o un 409 es un veredicto sobre este ingreso solo si lo firma la API
 * con su código (PLU02, PLU06, PLU15…). Sin código es otra cosa: una ruta que
 * no existe en el despliegue, un proxy, una respuesta cortada. Eso no descarta
 * a nadie de la cola.
 */
function isSignedVerdict(error) {
  const body = error?.body
  return Boolean(body && typeof body === 'object' && (body.code || body.alreadyUsed))
}

async function syncEntry(entry, now, api = PANEL_SYNC_API) {
  // Un ingreso de otra jornada también sale: el servidor lo deja a revisión
  // (PLU17) y lo anota en el rastro, así el centro de control lo ve entre los
  // rechazados al sincronizar. Cerrarlo acá sin mandarlo borraba del teléfono
  // a alguien que entró sin que quedara rastro en ningún lado. Solo si no hay
  // hora del escaneo (sin ella el servidor no puede saber que fue otro día) se
  // cierra en el teléfono, para no consumir la jornada de hoy.
  const day = entryDayKey(entry)
  const hasScanTime = typeof entry.queuedAt === 'string' && Number.isFinite(Date.parse(entry.queuedAt))
  if (day && !hasScanTime && day !== competitorAccessWindowKey(new Date(now))) {
    return closeEntry(entry, 'rejected', 'previous_day')
  }

  let outcome = 'ok'
  let reason = null
  // El id local del ingreso es su clave de idempotencia: el mismo en cada
  // reenvío, así una respuesta perdida no vuelve como "ya usada".
  const idempotencyKey = IDEMPOTENCY_KEY.test(String(entry.localId ?? '')) ? entry.localId : undefined
  // El ingreso se escaneó sin señal: el servidor recibe cuándo, y si fue otra
  // jornada lo deja para revisión (PLU17) en vez de quemar el de hoy.
  const offlineScannedAt = typeof entry.queuedAt === 'string' ? entry.queuedAt : undefined
  try {
    let response
    if (entry.kind === 'ticket') {
      const reason = typeof entry.reason === 'string' ? entry.reason.trim() : ''
      const forced =
        (entry.force === 'validity' || entry.force === 'zone') && reason.length >= 8
      response = await api.ticket(entry, {
        eventSlug: entry.eventSlug,
        offlineScannedAt,
        timeoutMs: CHECKIN_SYNC.syncRequestTimeoutMs,
        ...(idempotencyKey ? { idempotencyKey } : {}),
        ...(forced ? { force: entry.force, reason } : {}),
      })
    } else {
      response = await api.registration(entry, {
        eventSlug: entry.eventSlug,
        offlineScannedAt,
        timeoutMs: CHECKIN_SYNC.syncRequestTimeoutMs,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      })
    }
    // Se reintenta con la misma clave: si el servidor sí lo había guardado,
    // vuelve como el propio ingreso; si no, lo registra. Gasta intentos, y al
    // agotarlos queda en la cola a la vista, nunca como "sincronizado".
    if (!confirmsAdmission(response)) return scheduleRetry(entry, 'unconfirmed', now)
  } catch (error) {
    const failure = classifyCheckinFailure(error)
    if ((failure === 'not_found' || failure === 'rejected') && !isSignedVerdict(error)) {
      return scheduleRetry(entry, 'unsigned', now)
    }
    switch (failure) {
      case 'other_event':
        outcome = 'rejected'
        reason = 'event_scope'
        break
      case 'rejected':
        if (error?.body?.code === 'operation_pending') {
          // El primer envío de esta misma clave sigue en curso en la base:
          // puede commitear. No es un veredicto; se reintenta con la misma clave.
          return scheduleRetry(entry, 'server', now)
        }
        if (error?.body?.code === 'idempotency_conflict') {
          // La clave ya se usó con otro pedido. No se sabe si este ingreso
          // entró: queda a revisión y la marca local sigue bloqueando el QR.
          outcome = 'conflict'
          reason = 'idempotency_conflict'
        } else if (isOfflineReviewRejection(error)) {
          outcome = 'rejected'
          reason = 'offline_review'
        } else if (isAlreadyAdmittedConflict(error)) {
          // Ya estaba registrado por esta misma cuenta: es este ingreso, que
          // llegó antes y cuya respuesta se perdió. Queda sincronizado.
          // Con el motor (`accreditation` en la respuesta), el envío de esta
          // misma entrada vuelve como replay 200 bajo su clave. Un PLU06 puede
          // ser igual el propio ingreso registrado con OTRA clave: el escaneo
          // en vivo que quedó en duda y el puesto pasó a la cola sin señal.
          // Se toma por propio solo si el servidor confirma que fue este
          // teléfono (`byThisDevice`); sin ese dato, como antes, es conflicto
          // (la misma cuenta puede estar en otro teléfono).
          const viaEngine = Boolean(error?.body?.accreditation)
          const previous = existingCheckIn(error)
          const own = isSameQueuedAdmission(previous, entry) && (!viaEngine || previous?.byThisDevice === true)
          outcome = own ? 'ok' : 'conflict'
          reason = outcome === 'ok' ? null : (error?.body?.code ?? null)
        } else {
          outcome = 'rejected'
          reason = error?.body?.code ?? null
        }
        break
      case 'not_found':
        outcome = 'not_found'
        break
      case 'auth':
        await purgeDoorAllowlists().catch(() => {})
        return { localId: entry.localId, outcome: 'auth' }
      default:
        return scheduleRetry(entry, failure, now)
    }
  }
  return closeEntry(entry, outcome, reason)
}

async function closeEntry(entry, outcome, reason = null) {
  // Todo lo que no entró queda a la vista de quién fue y por qué, también la
  // credencial que el servidor ya no encuentra (borrada o reemplazada).
  if (outcome === 'conflict' || outcome === 'rejected' || outcome === 'not_found') {
    await addResolvedConflict({ ...entry, reason: reason ?? (outcome === 'not_found' ? 'not_found' : null) })
  }
  // No entró: la marca local deja de bloquear la credencial en este puesto.
  // Un reingreso rechazado no toca la marca: es la del ingreso de antes.
  if ((outcome === 'rejected' || outcome === 'not_found') && !entry.reentry) {
    await forgetLocalAdmission(entry.eventSlug, {
      qrToken: entry.kind === 'ticket' ? entry.qrToken : null,
      ticketKey: entry.kind === 'ticket' ? (entry.ticketKey ?? null) : null,
      registrationId: entry.kind === 'registration' ? entry.registrationId : null,
      windowKey: entry.windowKey ?? null,
    }).catch(() => {})
  }
  await noteSyncJournal({ ...entry, status: outcome === 'ok' ? 'synced' : outcome, reason })
  await removePending(entry.localId)
  return { localId: entry.localId, outcome, reason }
}

/**
 * Drena la cola contra el servidor. El orden de arranque es FIFO. A la vez
 * salen como máximo `concurrency` ingresos, y nunca dos del mismo QR.
 * Con la sesión vencida, o ante la primera falla de red o del servidor, no se
 * arrancan más: el resto recibiría lo mismo, y cada uno ocuparía la conexión
 * que necesitan los escaneos en vivo. Lo que no salió queda con su espera de
 * siempre para la próxima pasada. Lo que ya está en vuelo puede terminar.
 */
async function drainCheckins({
  eventSlug,
  now = doorNow(),
  concurrency = CHECKIN_SYNC.concurrency,
  api = PANEL_SYNC_API,
  // El puesto de Seguridad no fuerza ingresos: una excepción encolada por el
  // escáner del panel en este mismo teléfono la manda el panel.
  skipForced = false,
} = {}) {
  // Cada ingreso sale con la sesión de quien lo registró (H9): el servidor es
  // idempotente por clave y actor, y con otra cuenta el reenvío sería otro
  // pedido de otro actor. Lo de otra cuenta queda retenido para ella. Lo viejo
  // sin dueño lo adopta esta cuenta antes de mandarlo, y queda suyo.
  const owner = getOfflineCheckinOwner()
  if (owner) await adoptUnownedCheckins(eventSlug, owner)
  const queue = await listPending(eventSlug)
  const due = []
  const seen = new Set()
  for (const entry of queue) {
    if (!isQueuedForOwner(entry, owner)) continue
    if (!isDue(entry, now)) continue
    if (skipForced && entry.force) continue
    const key = pendingKey(entry)
    if (seen.has(key)) continue
    seen.add(key)
    due.push(entry)
  }

  if (due.length === 0) return []

  const results = []
  let cursor = 0
  let stopped = false

  async function worker() {
    while (!stopped) {
      const index = cursor
      cursor += 1
      if (index >= due.length) return
      const result = await syncEntry(due[index], now, api)
      results.push(result)
      if (result.outcome === 'auth' || result.transient) stopped = true
    }
  }

  const width = Math.max(1, Math.min(concurrency, due.length))
  await Promise.all(Array.from({ length: width }, () => worker()))
  return results
}

export function syncPendingCheckins(options = {}) {
  const { eventSlug } = options
  const current = checkinDrains.get(eventSlug)
  if (current) return current
  const locks = globalThis.navigator?.locks
  const task = (locks
    ? locks.request(`plu-checkin-sync:${eventSlug ?? ''}`, () => drainCheckins(options))
    : drainCheckins(options)
  ).finally(() => checkinDrains.delete(eventSlug))
  checkinDrains.set(eventSlug, task)
  return task
}
