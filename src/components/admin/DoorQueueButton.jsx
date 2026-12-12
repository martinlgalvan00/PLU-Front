import { useEffect, useState } from 'react'
import { QrCode } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { listDoorQueue } from '../../services/ticketApi.js'
import DoorQueueSheet from './DoorQueueSheet.jsx'
import { staleProofMinutes, waitLabel } from '../../lib/doorQueueWait.js'

const COUNT_REFRESH_MS = 30_000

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
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [count, setCount] = useState(0)
  const [staleMinutes, setStaleMinutes] = useState(null)

  useEffect(() => {
    if (!enabled || !eventSlug || open) return undefined
    let cancelled = false
    const load = () => {
      if (document.visibilityState !== 'visible') return
      loadQueue(eventSlug, '')
        .then(({ orders }) => {
          if (cancelled) return
          setCount(orders.length)
          setStaleMinutes(staleProofMinutes(orders))
        })
        .catch(() => {})
    }
    load()
    const timer = window.setInterval(load, COUNT_REFRESH_MS)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [enabled, eventSlug, loadQueue, open])

  if (!enabled || !eventSlug) return null

  const className =
    variant === 'top' ? 'door-sale-trigger door-sale-trigger--top' : 'btn btn--secondary'
  const label = t('admin.ticketOrders.doorQueue.open')
  const stale = staleMinutes !== null
  const waited = stale ? waitLabel(staleMinutes) : ''
  const waitingText = count > 0 ? t('admin.ticketOrders.doorQueue.waiting', { count }) : ''
  const staleText = stale ? t('admin.ticketOrders.doorQueue.staleProof', { time: waited }) : ''

  return (
    <>
      <button
        type="button"
        className={`${className} door-queue-trigger${stale ? ' door-queue-trigger--stale' : ''}`}
        aria-haspopup="dialog"
        aria-label={[label, [waitingText, staleText].filter(Boolean).join(' · ')]
          .filter(Boolean)
          .join(': ')}
        title={staleText || undefined}
        onClick={() => setOpen(true)}
      >
        <QrCode size={16} aria-hidden />
        <span>{variant === 'top' ? t('admin.ticketOrders.doorQueue.openShort') : label}</span>
        {count > 0 ? (
          <span className="door-queue-trigger__count" aria-hidden>
            {count > 99 ? '99+' : count}
          </span>
        ) : null}
        {stale ? (
          <span className="door-queue-trigger__age" aria-hidden>
            {waited}
          </span>
        ) : null}
      </button>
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
