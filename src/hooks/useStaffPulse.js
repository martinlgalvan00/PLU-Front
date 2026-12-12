import { useCallback, useEffect, useRef, useState } from 'react'
import { clientErrorCountSince } from '../lib/clientErrorReporter.js'
import { isDoorBusy, subscribeDoorBusy } from '../lib/doorActivity.js'
import { getDeviceId } from '../lib/offlineCheckinDb.js'
import {
  buildPulsePayload,
  currentPulseRelease,
  enqueuePulse,
  flushPulseOutbox,
  markPulseAnswered,
  nextPulseDueAt,
  pulseRequestApplies,
  readPulseState,
} from '../lib/staffPulse.js'
import { getLatestPulseRequest, sendStaffPulse } from '../services/staffPulseApi.js'
import { useBroadcastTopic } from './useBroadcastTopic.js'

const REQUEST_SPREAD_BASE_MS = 400
const REQUEST_SPREAD_MS = 4_000

// Pasada la hora, se vuelve a mirar cada tanto por si el reloj del teléfono
// se durmió (pantalla bloqueada): `setTimeout` largo no es confiable ahí.
const RECHECK_MS = 30_000
// Reintento de la cola mientras quede algo sin mandar.
const RETRY_MS = 30_000
// Lo que dura el "gracias" (el CSS lo desvanece en los últimos 220 ms).
const THANKS_MS = 1_850

/**
 * "¿Está todo OK?" cada 40 minutos para quien opera la puerta.
 *
 * - `open`: toca preguntar. La pantalla lo muestra solo con la puerta libre
 *   (`doorBusy` falso): nunca tapa un ingreso en pantalla.
 * - `answer(ok, { note, topics })`: guarda la hora en el teléfono, cierra la
 *   pregunta al toque y manda en segundo plano; sin señal queda en cola.
 * - "Pedir chequeo ahora" desde Métricas abre la pregunta en el momento: el
 *   aviso `pulse-request` llega por un tópico propio y el teléfono relee el
 *   último pedido (sin señal, lo levanta al reconectar).
 * - Cada respuesta lleva, sin que la persona haga nada, cuántos errores tuvo la
 *   app en este teléfono desde la respuesta anterior.
 */
export function useStaffPulse({
  eventSlug,
  accountId,
  enabled = true,
  pendingOffline = null,
  online = null,
  send = sendStaffPulse,
  fetchRequest = getLatestPulseRequest,
}) {
  const active = Boolean(enabled && eventSlug && accountId)
  const [openedAt] = useState(() => Date.now())
  const [due, setDue] = useState(false)
  const [doorBusy, setDoorBusyState] = useState(() => isDoorBusy())
  const [thanks, setThanks] = useState(null)
  const [unavailable, setUnavailable] = useState(false)
  const [queued, setQueued] = useState(0)
  // Pedido de chequeo que abrió la pregunta (se manda con la respuesta).
  const [request, setRequest] = useState(null)
  const sendRef = useRef(send)
  sendRef.current = send
  const fetchRequestRef = useRef(fetchRequest)
  fetchRequestRef.current = fetchRequest
  const telemetryRef = useRef({ pendingOffline, online })
  telemetryRef.current = { pendingOffline, online }

  useEffect(() => subscribeDoorBusy(setDoorBusyState), [])

  // Un solo pedido en vuelo: varios avisos seguidos no multiplican lecturas.
  // Un aviso que llega con una lectura en vuelo pide una más al terminar (esa
  // lectura pudo salir antes del pedido nuevo).
  const checkingRef = useRef(false)
  const recheckRef = useRef(false)
  const checkRequest = useCallback(async () => {
    if (!active || unavailable) return
    if (checkingRef.current) {
      recheckRef.current = true
      return
    }
    checkingRef.current = true
    try {
      do {
        recheckRef.current = false
        try {
          const data = await fetchRequestRef.current(eventSlug)
          const latest = data?.request ?? null
          if (latest && pulseRequestApplies(toLocalClock(latest, data?.serverNow), readPulseState(eventSlug, accountId))) {
            setRequest(latest)
          }
        } catch {
          // Sin señal o sin la migración: queda la pregunta de cada 40 minutos.
        }
      } while (recheckRef.current)
    } finally {
      checkingRef.current = false
    }
  }, [accountId, active, eventSlug, unavailable])

  // Relee al abrir el puesto y al volver a la pantalla: un teléfono que recargó
  // o tenía la pantalla bloqueada cuando se pidió el chequeo también lo ve. Un
  // pedido de más de 15 min o ya contestado no abre nada (pulseRequestApplies).
  //
  // «Pedir chequeo ahora» llega a todos los teléfonos en el mismo instante: sin
  // repartirlos, ~30 pedidos a la API caen en el mismo medio segundo (cada uno
  // con su lectura de sesión). Cada teléfono espera un tramo propio de 0,4 a
  // 4,4 s, fijo mientras dure la pantalla; la pregunta llega igual.
  const [requestSpreadMs] = useState(() => REQUEST_SPREAD_BASE_MS + Math.floor(Math.random() * REQUEST_SPREAD_MS))
  useBroadcastTopic(active ? `event-pulse:${eventSlug}` : null, ['pulse-request'], checkRequest, {
    enabled: active && !unavailable,
    refreshOnVisible: false,
    debounceMs: requestSpreadMs,
    maxWaitMs: requestSpreadMs,
  })
  useEffect(() => {
    void checkRequest()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkRequest()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [checkRequest])

  const flush = useCallback(async () => {
    if (!active) return
    const result = await flushPulseOutbox((item) => sendRef.current(item), accountId)
    setQueued(result.left)
    if (result.unavailable) setUnavailable(true)
  }, [accountId, active])

  // Lo que quedó sin mandar de antes sale apenas abre el puesto o vuelve la red.
  useEffect(() => {
    if (!active) return undefined
    void flush()
    const onOnline = () => void flush()
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [active, flush])

  // Mientras quede algo en la cola se reintenta solo: un wifi sin internet o un
  // 5xx no disparan el evento `online`, y la respuesta no puede esperar 40 min.
  useEffect(() => {
    if (!active || queued === 0) return undefined
    const timer = setInterval(() => void flush(), RETRY_MS)
    return () => clearInterval(timer)
  }, [active, flush, queued])

  // Reloj de la próxima pregunta.
  useEffect(() => {
    if (!active || unavailable) {
      setDue(false)
      return undefined
    }
    let timer = null
    const check = () => {
      const { lastAnsweredAt } = readPulseState(eventSlug, accountId)
      const dueAt = nextPulseDueAt({ lastAnsweredAt, openedAt })
      const wait = dueAt - Date.now()
      if (wait <= 0) {
        setDue(true)
        timer = setTimeout(check, RECHECK_MS)
        return
      }
      setDue(false)
      timer = setTimeout(check, Math.min(wait, RECHECK_MS * 4))
    }
    check()
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      clearTimeout(timer)
      check()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [accountId, active, eventSlug, openedAt, unavailable, thanks])

  useEffect(() => {
    if (!thanks) return undefined
    const timer = setTimeout(() => setThanks(null), THANKS_MS)
    return () => clearTimeout(timer)
  }, [thanks])

  const answer = useCallback(
    (ok, { note = '', topics = [] } = {}) => {
      if (!active) return
      const now = Date.now()
      // Errores desde la respuesta anterior (la guardada: salir del puesto y
      // volver no vuelve a contar los ya informados); la primera, desde que
      // abrió la app.
      const clientErrors = clientErrorCountSince(readPulseState(eventSlug, accountId).lastAnsweredAt ?? 0)
      const { pendingOffline: pending, online: isOnline } = telemetryRef.current
      const payload = buildPulsePayload({
        eventSlug,
        ok,
        note,
        topics,
        pendingOffline: pending,
        online: typeof isOnline === 'boolean' ? isOnline : navigator.onLine,
        release: currentPulseRelease(),
        deviceId: safeDeviceId(),
        clientErrors,
        requestId: request?.id ?? null,
        now,
      })
      markPulseAnswered(eventSlug, accountId, now, request?.id ?? null)
      enqueuePulse(payload, accountId)
      setDue(false)
      setRequest(null)
      setThanks(ok ? 'ok' : 'issue')
      void flush()
    },
    [accountId, active, eventSlug, flush, request],
  )

  const asked = due || Boolean(request)
  return {
    open: active && !unavailable && asked && !thanks,
    visible: active && !unavailable && ((asked && !doorBusy) || Boolean(thanks)),
    request,
    doorBusy,
    thanks,
    queued,
    answer,
  }
}

/**
 * El pedido trae la hora del servidor; se pasa al reloj del teléfono para
 * compararla con la última respuesta guardada (también en hora del teléfono).
 */
function toLocalClock(request, serverNow) {
  const server = Date.parse(serverNow)
  const at = Date.parse(request.requestedAt)
  if (!Number.isFinite(server) || !Number.isFinite(at)) return request
  return { ...request, requestedAt: new Date(at - (server - Date.now())).toISOString() }
}

function safeDeviceId() {
  try {
    return getDeviceId()
  } catch {
    return null
  }
}
