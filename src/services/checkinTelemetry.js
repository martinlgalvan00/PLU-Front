import { ApiError } from '../lib/api.js'
import { getDeviceId, enqueueScanEvent, listPendingScanEvents, clearScanEvents } from '../lib/offlineCheckinDb.js'
import { reportScanTelemetry } from './ticketApi.js'

/**
 * checkinTelemetry.js — PLU ARG
 *
 * Reporta al servidor cada veredicto que el navegador resolvió al escanear,
 * haya terminado o no en un ingreso confirmado. Para un rechazo (vencido,
 * zona incorrecta, no encontrado…) esta es la ÚNICA fila que va a existir,
 * porque nunca llega a `checkInTicket`. Para un escaneo listo que después sí
 * se confirma, el servidor además escribe su propia fila autoritativa al
 * hacer el check-in real -- tener las dos no es redundante: una es "a esto
 * apuntó la cámara" y la otra es "esto se admitió". Fire-and-forget: nunca
 * bloquea el escaneo siguiente ni rompe el flujo si el reporte falla, y
 * nunca lanza hacia el caller.
 *
 * Se buffer-ea en memoria (no una llamada por escaneo) y se manda en lotes
 * cortos: la puerta escanea seguido y un POST por escaneo sería la mitad del
 * tráfico de red del puesto para un dato que sólo importa agregado.
 */

const FLUSH_DEBOUNCE_MS = 2000
const FLUSH_MAX_BATCH = 20
// Tope por lote del servidor (MAX_SCAN_TELEMETRY_BATCH en server/routes/tickets.js).
const SERVER_BATCH_MAX = 50

let buffer = []
let flushTimer = null
let currentEventSlug = null

function scheduleFlush() {
  if (flushTimer) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    void flushNow()
  }, FLUSH_DEBOUNCE_MS)
}

async function sendBatch(eventSlug, rawAttempts, { persistOnFailure = true } = {}) {
  // Una cola guardada por una versión anterior puede traer outcomes que el
  // servidor no acepta: se filtran acá, que es por donde pasa todo envío.
  const attempts = rawAttempts.filter((attempt) => REPORTABLE_OUTCOMES.has(attempt?.outcome))
  if (!attempts.length) return true
  try {
    await reportScanTelemetry({ eventSlug, deviceId: getDeviceId(), attempts })
    return true
  } catch (error) {
    // Un 400 es definitivo: se da por resuelto (y se borra de la cola) en vez
    // de reencolarlo y reintentarlo para siempre.
    if (error instanceof ApiError && (error.status === 400 || error.status === 422)) return true
    // Sin conexión (o el servidor 5xx): no se pierde, se encola para el
    // próximo sync -- mismo criterio que el check-in real offline.
    // Lo que ya viene de la cola guardada no se vuelve a guardar: se duplicaba
    // en cada sincronización fallida.
    if (persistOnFailure && (error instanceof ApiError || error?.name === 'TypeError')) {
      await Promise.all(attempts.map((attempt) => enqueueScanEvent({ eventSlug, ...attempt })))
    }
    return false
  }
}

/** Manda lo que haya en el buffer ahora mismo, sin esperar el debounce. */
export async function flushNow() {
  if (!buffer.length || !currentEventSlug) return
  const eventSlug = currentEventSlug
  const attempts = buffer
  buffer = []
  await sendBatch(eventSlug, attempts)
}

/**
 * Los outcomes que el servidor acepta (`SCAN_TELEMETRY_OUTCOMES` en
 * server/routes/tickets.js y el check de `checkin_scan_events`). El servidor
 * valida el lote entero: un `door_malformed`, `service_unavailable` u
 * `other_event` en el medio hacía rechazar hasta 50 intentos válidos. Lo que
 * no es un veredicto sobre una credencial no se reporta.
 */
const REPORTABLE_OUTCOMES = new Set([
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
])

/**
 * Encola un intento para reportar. `outcome` ya viene clasificado por
 * `checkinScanService.js` -- acá no se reinterpreta nada, sólo se arma la
 * fila y se decide cuándo mandarla.
 */
// Un QR de otro evento es un intento rechazado en esta puerta: el puesto ya
// lo anota como 'invalid'; la mesa lo dejaba sin rastro (auditoría 10/12).
const REPORTED_AS = Object.freeze({ other_event: 'invalid' })

export function reportScanAttempt({ eventSlug, kind = 'unknown', outcome: rawOutcome, qrToken = null, offline = false }) {
  const outcome = REPORTED_AS[rawOutcome] ?? rawOutcome
  if (!eventSlug || !outcome || !REPORTABLE_OUTCOMES.has(outcome)) return

  if (currentEventSlug && currentEventSlug !== eventSlug) {
    // Cambio de evento (ej. el operador pasó de un puesto a otro): lo que
    // quedaba en el buffer se manda antes de empezar el nuevo, para no
    // atribuirle al evento nuevo intentos del anterior.
    void flushNow()
  }
  currentEventSlug = eventSlug

  buffer.push({
    clientId: crypto.randomUUID(),
    scannedAt: new Date().toISOString(),
    kind,
    outcome,
    // Sin token (código mal tipeado, entrada inexistente) va sin el campo:
    // un null hacía rechazar el lote entero y se perdían los otros intentos.
    qrToken: kind === 'ticket' && qrToken ? qrToken : undefined,
    offline,
  })

  if (buffer.length >= FLUSH_MAX_BATCH) {
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    void flushNow()
    return
  }
  scheduleFlush()
}

/** Drena la cola persistida cuando vuelve la conexión (useOfflineCheckinSync.js). */
export async function syncPendingScanEvents(eventSlug) {
  const pending = await listPendingScanEvents()
  const forThisEvent = pending.filter((item) => item.eventSlug === eventSlug)
  if (!forThisEvent.length) return

  const attempts = forThisEvent.map(({ eventSlug: _eventSlug, ...attempt }) => attempt)
  // El servidor acepta hasta 50 por lote: una puerta que estuvo offline un
  // rato junta más, y un solo envío grande volvía 400 cada vez.
  for (let index = 0; index < attempts.length; index += SERVER_BATCH_MAX) {
    const chunk = attempts.slice(index, index + SERVER_BATCH_MAX)
    const ok = await sendBatch(eventSlug, chunk, { persistOnFailure: false })
    if (!ok) return
    await clearScanEvents(chunk.map((attempt) => attempt.clientId))
  }
}

if (typeof window !== 'undefined') {
  // Última oportunidad antes de que se cierre la pestaña o se apague la
  // pantalla -- `beforeunload` no es confiable en mobile, `pagehide` sí.
  window.addEventListener('pagehide', () => {
    void flushNow()
  })
}
