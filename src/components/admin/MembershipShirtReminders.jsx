import { useEffect, useRef, useState } from 'react'
import { Mail } from 'lucide-react'
import Button from '../ui/Button.jsx'

/** Estado de los mails para elegir talle y envío a todos los que se puede avisar hoy. */
export default function MembershipShirtReminders({
  summary,
  automatic,
  canManage,
  disabled,
  sentCount,
  onSend,
  t,
}) {
  const [confirming, setConfirming] = useState(false)
  const cancelRef = useRef(null)
  const sending = sentCount !== null

  // El foco va a Cancelar: un segundo Enter no manda los mails.
  useEffect(() => {
    if (confirming) cancelRef.current?.focus()
  }, [confirming])

  const facts = [
    ['unsent', summary.unsent],
    ['notified', summary.notified],
    ['undeliverableCount', summary.undeliverable],
  ].filter(([, count]) => count > 0)

  return (
    <section className="admin-shirts__reminders" aria-label={t('admin.reminders.title')}>
      <div className="admin-shirts__reminders-text">
        <strong>{t('admin.reminders.missing', { count: summary.missing })}</strong>
        <ul>
          {facts.map(([key, count]) => (
            <li key={key}>{t(`admin.reminders.${key}`, { count })}</li>
          ))}
        </ul>
        <p role="status">
          {sending
            ? t('admin.reminders.progress', { count: sentCount })
            : confirming
              ? t('admin.reminders.confirm', { count: summary.ready })
              : t(automatic ? 'admin.reminders.automaticOn' : 'admin.reminders.automaticOff')}
        </p>
      </div>
      {canManage && (summary.ready > 0 || sending) ? (
        <div className="admin-shirts__reminders-actions">
          {confirming && !sending ? (
            <>
              <Button
                ref={cancelRef}
                variant="ghost"
                className="btn--small"
                onClick={() => setConfirming(false)}
              >
                {t('admin.reminders.cancel')}
              </Button>
              <Button
                className="btn--small"
                disabled={disabled}
                onClick={() => {
                  setConfirming(false)
                  onSend()
                }}
              >
                {t('admin.reminders.confirmSend')}
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              className="btn--small"
              disabled={disabled}
              aria-busy={sending || undefined}
              onClick={() => setConfirming(true)}
            >
              <Mail size={15} aria-hidden />
              {t(sending ? 'admin.reminders.sending' : 'admin.reminders.send')}
            </Button>
          )}
        </div>
      ) : null}
    </section>
  )
}
