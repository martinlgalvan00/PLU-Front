import { useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { AtSign, LoaderCircle } from 'lucide-react'
import Button from '../ui/Button.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useAdminModal } from './useAdminModal.js'
import EmailFixHint from '../ui/EmailFixHint.jsx'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/**
 * Corrige el mail del comprador (11/12: alguien escribió gmail y era
 * hotmail). Si hay una cuenta con ese mail verificado, la compra pasa a su
 * Mis entradas; con la orden acreditada, las entradas salen al mail nuevo.
 *
 * `order` es la fila de TicketOrdersSection (buyerEmail, attendees, event,
 * reference, status).
 */
export default function TicketOrderBuyerEmailDialog({
  order,
  busy = false,
  error = '',
  onCancel,
  onConfirm,
}) {
  const { t } = useI18n()
  const titleId = useId()
  const descriptionId = useId()
  const inputId = useId()
  const hintId = useId()
  const [email, setEmail] = useState(order?.buyerEmail ?? '')
  const panelRef = useAdminModal(() => {
    if (!busy) onCancel()
  })

  if (!order) return null

  const next = email.trim().toLowerCase()
  const current = String(order.buyerEmail ?? '').trim().toLowerCase()
  const valid = EMAIL_RE.test(next)
  const changed = valid && next !== current
  const approved = order.status === 'aprobado'

  function handleSubmit(event) {
    event.preventDefault()
    if (busy || !changed) return
    onConfirm(next)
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
        noValidate
      >
        <header className="admin-status-dialog__head">
          <span className="admin-status-dialog__icon" aria-hidden>
            <AtSign size={18} />
          </span>
          <div>
            <h2 id={titleId}>{t('admin.ticketOrders.buyerEmail.title')}</h2>
            <p id={descriptionId} className="admin-status-dialog__lead">
              {t('admin.ticketOrders.buyerEmail.lead')}
            </p>
          </div>
        </header>

        <dl className="admin-status-dialog__meta">
          <div>
            <dt>{t('admin.ticketOrders.buyerEmail.current')}</dt>
            <dd>{order.buyerEmail || '—'}</dd>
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

        <div className="admin-status-dialog__field">
          <label htmlFor={inputId}>{t('admin.ticketOrders.buyerEmail.label')}</label>
          <input
            id={inputId}
            type="email"
            inputMode="email"
            autoComplete="off"
            spellCheck={false}
            value={email}
            disabled={busy}
            aria-invalid={next !== '' && !valid ? true : undefined}
            aria-describedby={hintId}
            onChange={(event) => setEmail(event.target.value)}
          />
          <EmailFixHint value={email} disabled={busy} onAccept={setEmail} />
          <small id={hintId} className="admin-status-dialog__hint">
            {approved
              ? t('admin.ticketOrders.buyerEmail.hintApproved')
              : t('admin.ticketOrders.buyerEmail.hintPending')}
          </small>
        </div>

        {error ? (
          <p className="admin-status-dialog__error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="admin-status-dialog__actions">
          <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
            {t('admin.ticketOrders.lifecycle.back')}
          </Button>
          <Button type="submit" variant="primary" disabled={busy || !changed}>
            {busy ? <LoaderCircle size={15} aria-hidden className="is-spinning" /> : null}
            {busy ? t('admin.ticketOrders.buyerEmail.working') : t('admin.ticketOrders.buyerEmail.confirm')}
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
