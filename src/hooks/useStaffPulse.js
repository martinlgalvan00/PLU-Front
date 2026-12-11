import { useCallback, useEffect, useRef, useState } from 'react'
import { isDoorBusy, subscribeDoorBusy } from '../lib/doorActivity.js'
import { getDeviceId } from '../lib/offlineCheckinDb.js'
import {
  buildPulsePayload,
  currentPulseRelease,
  enqueuePulse,
  flushPulseOutbox,
  markPulseAnswered,
  nextPulseDueAt,
  readPulseState,
} from '../lib/staffPulse.js'
import { sendStaffPulse } from '../services/staffPulseApi.js'

// Pasada la hora, se vuelve a mirar cada tanto por si el reloj del teléfono
// se durmió (pantalla bloqueada): `setTimeout` largo no es confiable ahí.
const RECHECK_MS = 30_000
const THANKS_MS = 2_600

/**
 * "¿Está todo OK?" cada 40 minutos para quien opera la puerta.
 *
 * - `open`: toca preguntar. La pantalla lo muestra solo con la puerta libre
 *   (`doorBusy` falso): nunca tapa un ingreso en pantalla.
 * - `answer(ok, { note, topics })`: guarda la hora en el teléfono, cierra la
 *   pregunta al toque y manda en segundo plano; sin señal queda en cola.
 */
export function useStaffPulse({
  eventSlug,
  accountId,
  enabled = true,
  pendingOffline = null,
  online = null,
  send = sendStaffPulse,
}) {
  const active = Boolean(enabled && eventSlug && accountId)
  const [openedAt] = useState(() => Date.now())
  const [due, setDue] = useState(false)
  const [doorBusy, setDoorBusyState] = useState(() => isDoorBusy())
  const [thanks, setThanks] = useState(null)
  const [unavailable, setUnavailable] = useState(false)
  const [queued, setQueued] = useState(0)
  const sendRef = useRef(send)
  sendRef.current = send
  const telemetryRef = useRef({ pendingOffline, online })
  telemetryRef.current = { pendingOffline, online }

  useEffect(() => subscribeDoorBusy(setDoorBusyState), [])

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
        now,
      })
      markPulseAnswered(eventSlug, accountId, now)
      enqueuePulse(payload, accountId)
      setDue(false)
      setThanks(ok ? 'ok' : 'issue')
      void flush()
    },
    [accountId, active, eventSlug, flush],
  )

  return {
    open: active && !unavailable && due && !thanks,
    visible: active && !unavailable && ((due && !doorBusy) || Boolean(thanks)),
    doorBusy,
    thanks,
    queued,
    answer,
  }
}

function safeDeviceId() {
  try {
    return getDeviceId()
  } catch {
    return null
  }
}
