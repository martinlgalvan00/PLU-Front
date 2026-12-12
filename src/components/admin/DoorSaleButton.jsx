import { useEffect, useRef, useState } from 'react'
import { Ticket } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import DoorSaleSheet from './DoorSaleSheet.jsx'

/**
 * Botón "Entrada en puerta" (venta o alta sin cargo) y su hoja. Lo usan el puesto del celular, la
 * puerta del panel y Evento → Seguridad: un solo lugar decide cómo se abre.
 *
 * Sin `onSell` no se pinta: la cuenta no vende (lo decide `canSellAtDoor`
 * en quien lo monta; el servidor lo vuelve a decidir igual).
 *
 * `variant`: `top` (cabecera del puesto: corto en el teléfono) o `toolbar`
 * (barra de una sección del panel: botón del sistema).
 *
 * `defaultOpen`: llega desde el link del grupo (`?venta=1`); la hoja arranca
 * abierta y `onAutoOpen` avisa una vez para que se limpie la URL.
 */
export default function DoorSaleButton({
  eventSlug,
  eventTitle = '',
  ticketTypes = [],
  currency = 'ARS',
  onSell,
  onDiscard,
  getDraft,
  onCourtesy = null,
  variant = 'toolbar',
  defaultOpen = false,
  onAutoOpen,
}) {
  const { t } = useI18n()
  const canSell = Boolean(onSell && eventSlug)
  const [open, setOpen] = useState(defaultOpen && canSell)
  // El link abre la hoja una sola vez, aunque el puesto se vuelva a pintar.
  const autoOpenedRef = useRef(false)

  useEffect(() => {
    if (!defaultOpen || !canSell || autoOpenedRef.current) return
    autoOpenedRef.current = true
    onAutoOpen?.()
  }, [canSell, defaultOpen, onAutoOpen])

  if (!canSell) return null

  const className =
    variant === 'top' ? 'door-sale-trigger door-sale-trigger--top' : 'btn btn--secondary'

  return (
    <>
      <button
        type="button"
        className={className}
        aria-haspopup="dialog"
        aria-label={variant === 'top' ? t('admin.ticketOrders.doorSale.open') : undefined}
        onClick={() => setOpen(true)}
      >
        <Ticket size={16} aria-hidden />
        <span>
          {variant === 'top'
            ? t('admin.ticketOrders.doorSale.openShort')
            : t('admin.ticketOrders.doorSale.open')}
        </span>
      </button>
      {open ? (
        <DoorSaleSheet
          eventSlug={eventSlug}
          eventTitle={eventTitle}
          ticketTypes={ticketTypes}
          currency={currency}
          onSell={onSell}
          onDiscard={onDiscard}
          getDraft={getDraft}
          onCourtesy={onCourtesy}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  )
}
