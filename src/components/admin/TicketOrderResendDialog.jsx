import { useId } from 'react'
import { createPortal } from 'react-dom'
import { LoaderCircle, Mail } from 'lucide-react'
import Button from '../ui/Button.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useAdminModal } from './useAdminModal.js'

/**
 * Confirma el reenvío de las entradas de una orden acreditada. Sale un mail real
 * al comprador, así que se muestra a qué casilla va antes de mandarlo.
 *
 * `order` es la fila de TicketOrdersSection (attendees, event, reference,
 * buyerEmail).
 */
export default function TicketOrderResendDialog({
  order,
  busy = false,
  error = '',
  onCancel,
  onConfirm,
}) {
  const { t } = useI18n()
  const titleId = useId()
  const descriptionId = useId()
  const panelRef = useAdminModal(() => {
    if (!busy) onCancel()
  })

  if (!order) return null

  function handleSubmit(event) {
    event.preventDefault()
    if (busy) return
    onConfirm()
  }

  return createPortal(
    <div className="admin-status-dialog">
      <button
        type="button"
        className="admin-status-dialog__backdrop"
        aria-label={t('admin.ticketOrders.lifecycle.close')}
        disabled={busy}
        onClick={onCancel}
      />
      <form
        ref={panelRef}
        className="admin-status-dialog__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onSubmit={handleSubmit}
      >
        <header className="admin-status-dialog__head">
          <span className="admin-status-dialog__icon" aria-hidden>
            <Mail size={18} />
          </span>
          <div>
            <h2 id={titleId}>{t('admin.ticketOrders.resend.title')}</h2>
            <p id={descriptionId} className="admin-status-dialog__lead">
              {t('admin.ticketOrders.resend.lead')}
            </p>
          </div>
        </header>

        <dl className="admin-status-dialog__meta">
          <div>
            <dt>{t('admin.ticketOrders.resend.to')}</dt>
            <dd>{order.buyerEmail}</dd>
          </div>
          <div>
            <dt>{t('admin.ticketOrders.lifecycle.attendees')}</dt>
            <dd>{order.attendees}</dd>
          </div>
          <div>
            <dt>{t('admin.ticketOrders.lifecycle.concept')}</dt>
            <dd>
              {order.event} · <span className="data-table__mono">{order.reference}</span>
            </dd>
          </div>
        </dl>

        {error ? (
          <p className="admin-status-dialog__error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="admin-status-dialog__actions">
          <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
            {t('admin.ticketOrders.lifecycle.back')}
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? <LoaderCircle size={15} aria-hidden className="is-spinning" /> : null}
            {busy ? t('admin.ticketOrders.resend.working') : t('admin.ticketOrders.resend.confirm')}
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
