import { useEffect, useRef, useState } from 'react'
import { Camera, QrCode } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { listDoorQueue } from '../../services/ticketApi.js'
import DoorQueueSheet from './DoorQueueSheet.jsx'
import { staleProofMinutes, waitLabel } from '../../lib/doorQueueWait.js'
import { playCheckinFeedback } from '../../lib/checkinFeedback.js'

const COUNT_REFRESH_MS = 30_000
// Cuánto queda marcado el botón después de llegar una foto nueva. Sin
// animación (ver door-sale.css): el guardia la ve al levantar la vista.
const FRESH_MS = 60_000

// Una foto que espera esto suena y vibra; se repite cada tanto mientras siga.
// Abrir la fila también cuenta como "ya lo vi" para el próximo timbre.
const REMINDER_AFTER_MINUTES = 15
const REMINDER_EVERY_MS = 15 * 60_000

// Misma preferencia que el botón de sonido y vibración del escáner
// (AdminQrScanner): si el guardia lo silenció, el timbre de la fila también calla.
const FEEDBACK_STORAGE_KEY = 'plu-checkin-feedback'

function playQueueFeedback(outcome) {
  let prefs = null
  try {
    prefs = JSON.parse(window.sessionStorage.getItem(FEEDBACK_STORAGE_KEY) ?? 'null')
  } catch {
    prefs = null
  }
  playCheckinFeedback(outcome, {
    soundEnabled: prefs?.soundEnabled !== false,
    vibrateEnabled: prefs?.vibrateEnabled !== false,
  })
}

const playReminder = () => playQueueFeedback('door_queue_reminder')
// 13/12: de la foto a la aprobación pasaban 3 h de mediana y aprobar lleva
// 13 s: el problema era enterarse. Una foto nueva suena y vibra una vez.
const playFreshProof = () => playQueueFeedback('door_queue_new_proof')

// Una compra cuyas personas ya tienen entrada pagada no es algo para aprobar:
// no suena ni se marca como nueva.
function proofIds(orders) {
  return orders
    .filter((order) => order.kind === 'proof' && !order.alreadyCovered)
    .map((order) => order.id)
}

/**
 * Botón "Aprobar QRs" del puesto, al lado de "Entrada": abre las compras del
 * evento que la puerta puede resolver (efectivo, transferencias con o sin
 * comprobante) y, buscando, las aprobadas para reenviar el QR. El número dice
 * cuántas esperan, así el guardia sabe que hay alguien sin abrir nada.
 *
 * Mismo permiso que la venta en puerta: quien lo monta lo muestra solo si la
 * cuenta vende (`enabled`); el servidor lo vuelve a decidir.
 */
export default function DoorQueueButton({
  eventSlug,
  eventTitle = '',
  enabled = false,
  variant = 'toolbar',
  loadQueue = listDoorQueue,
  /** El puesto está mostrando un escaneo: el timbre no pisa ese sonido. */
  quiet = false,
  remind = playReminder,
  announce = playFreshProof,
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [count, setCount] = useState(0)
  // De las que esperan, cuántas son fotos de transferencia: son las que sólo
  // se resuelven aprobando (el efectivo espera a que la persona llegue).
  const [proofCount, setProofCount] = useState(0)
  const [staleMinutes, setStaleMinutes] = useState(null)
  // Fotos de transferencia que este puesto ya vio. `null` hasta la primera
  // lectura: lo que esperaba al abrir el puesto no es "nuevo".
  const seenRef = useRef(null)
  const [fresh, setFresh] = useState(false)
  const lastRemindedRef = useRef(0)
  const quietRef = useRef(quiet)
  useEffect(() => {
    quietRef.current = quiet
  }, [quiet])

  useEffect(() => {
    if (!fresh) return undefined
    const timer = window.setTimeout(() => setFresh(false), FRESH_MS)
    return () => window.clearTimeout(timer)
  }, [fresh])

  useEffect(() => {
    if (!enabled || !eventSlug || open) return undefined
    let cancelled = false
    const load = () => {
      if (document.visibilityState !== 'visible') return
      loadQueue(eventSlug, '')
        .then(({ orders }) => {
          if (cancelled) return
          setCount(orders.length)
          const waitedMinutes = staleProofMinutes(orders)
          setStaleMinutes(waitedMinutes)
          const ids = proofIds(orders)
          setProofCount(ids.length)
          const seen = seenRef.current
          const arrived = Boolean(seen) && ids.some((id) => !seen.has(id))
          if (arrived) setFresh(true)
          // Una foto nueva suena una vez (no en cada consulta) y cuenta como
          // timbre: el recordatorio de la vieja no suena encima.
          if (arrived && !quietRef.current) {
            lastRemindedRef.current = Date.now()
            announce()
          } else if (
            waitedMinutes !== null &&
            waitedMinutes >= REMINDER_AFTER_MINUTES &&
            !quietRef.current &&
            Date.now() - lastRemindedRef.current >= REMINDER_EVERY_MS
          ) {
            lastRemindedRef.current = Date.now()
            remind()
          }
          seenRef.current = new Set([...(seen ?? []), ...ids])
        })
        .catch(() => {})
    }
    load()
    const timer = window.setInterval(load, COUNT_REFRESH_MS)
    // El celular bloqueado no consulta: al volver, se lee en el momento en vez
    // de esperar el próximo intervalo.
    document.addEventListener('visibilitychange', load)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
    }
  }, [announce, enabled, eventSlug, loadQueue, open, remind])

  if (!enabled || !eventSlug) return null

  const className =
    variant === 'top' ? 'door-sale-trigger door-sale-trigger--top' : 'btn btn--secondary'
  const label = t('admin.ticketOrders.doorQueue.open')
  const stale = staleMinutes !== null
  const waited = stale ? waitLabel(staleMinutes) : ''
  const waitingText = count > 0 ? t('admin.ticketOrders.doorQueue.waiting', { count }) : ''
  // El ámbar y «Nueva» ya nombran la foto: el conteo se suma sólo cuando no.
  const proofsText =
    proofCount > 0 && !stale && !fresh
      ? t('admin.ticketOrders.doorQueue.proofsWaiting', { count: proofCount })
      : ''
  const staleText = stale ? t('admin.ticketOrders.doorQueue.staleProof', { time: waited }) : ''
  const freshText = fresh ? t('admin.ticketOrders.doorQueue.freshProof') : ''

  return (
    <>
      <button
        type="button"
        className={`${className} door-queue-trigger${stale ? ' door-queue-trigger--stale' : ''}${fresh ? ' door-queue-trigger--fresh' : ''}`}
        aria-haspopup="dialog"
        aria-label={[label, [waitingText, proofsText, staleText, freshText].filter(Boolean).join(' · ')]
          .filter(Boolean)
          .join(': ')}
        title={staleText || proofsText || undefined}
        onClick={() => {
          setFresh(false)
          lastRemindedRef.current = Date.now()
          setOpen(true)
        }}
      >
        <QrCode size={16} aria-hidden />
        <span>{variant === 'top' ? t('admin.ticketOrders.doorQueue.openShort') : label}</span>
        {count > 0 ? (
          <span className="door-queue-trigger__count" aria-hidden>
            {/* La cámara dice que entre las que esperan hay fotos para aprobar. */}
            {proofCount > 0 ? <Camera size={11} strokeWidth={2.5} aria-hidden /> : null}
            {count > 99 ? '99+' : count}
          </span>
        ) : null}
        {stale ? (
          <span className="door-queue-trigger__age" aria-hidden>
            {waited}
          </span>
        ) : null}
        {fresh ? (
          <span className="door-queue-trigger__new" aria-hidden>
            {t('admin.ticketOrders.doorQueue.freshShort')}
          </span>
        ) : null}
      </button>
      <span className="visually-hidden" role="status">
        {fresh ? t('admin.ticketOrders.doorQueue.freshAnnounce') : ''}
      </span>
      {open ? (
        <DoorQueueSheet
          eventSlug={eventSlug}
          eventTitle={eventTitle}
          loadQueue={loadQueue}
          initialFilter={stale ? 'proof' : 'all'}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  )
}
