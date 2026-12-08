import { useId } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import Button from '../ui/Button.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import EventClosingSummary from './EventClosingSummary.jsx'
import { useAdminModal } from './useAdminModal.js'

/** Cierre de un evento abierto desde el libro de caja (desglose por evento). */
export default function EventClosingDialog({ eventId, title, onClose }) {
  const { t } = useI18n()
  const titleId = useId()
  const panelRef = useAdminModal(onClose)

  return createPortal(
    <div className="admin-expense-dialog">
      <button
        type="button"
        className="admin-expense-dialog__backdrop"
        aria-label={t('admin.eventClosing.close')}
        onClick={onClose}
      />
      <section
        ref={panelRef}
        className="admin-expense-dialog__panel event-closing-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="event-closing-dialog__head">
          <div>
            <span className="event-closing-dialog__eyebrow">{t('admin.eventClosing.title')}</span>
            <h2 id={titleId}>{title || t('admin.eventClosing.untitled')}</h2>
          </div>
          <button
            type="button"
            className="event-closing-dialog__dismiss"
            aria-label={t('admin.eventClosing.close')}
            onClick={onClose}
          >
            <X size={18} aria-hidden />
          </button>
        </header>
        <EventClosingSummary eventId={eventId} />
        <div className="admin-expense-dialog__actions">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('admin.eventClosing.close')}
          </Button>
        </div>
      </section>
    </div>,
    document.body,
  )
}
