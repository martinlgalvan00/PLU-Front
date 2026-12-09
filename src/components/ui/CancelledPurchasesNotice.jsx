import '../../styles/components/cancelled-notice.css'
import { useEffect, useMemo, useState } from 'react'
import { CircleSlash, X } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import {
  markCancellationsSeen,
  pendingCancellationNotices,
  readSeenCancellations,
} from '../../lib/cancelledPurchases.js'

/**
 * Aviso de una línea por compra cerrada, en el lugar donde la persona la
 * buscaría. Se muestra una sola vez: lo avisado queda marcado al mostrarse y
 * la próxima visita ya no aparece. Lo que se vio al entrar sigue a la vista
 * hasta que la persona lo cierre o se vaya.
 *
 * `concept`: 'ticket' (Mis entradas) o 'registration' (inscripciones).
 */
/**
 * Dos compras cerradas iguales (mismo evento y mismo cierre) son una sola
 * línea con la cantidad: repetir la frase textual parecía un error.
 */
function groupNotices(notices) {
  const groups = new Map()
  for (const notice of notices) {
    const id = `${notice.concept}|${notice.kind}|${notice.eventTitle ?? ''}`
    const group = groups.get(id)
    if (group) group.count += 1
    else groups.set(id, { ...notice, count: 1 })
  }
  return [...groups.values()]
}

export default function CancelledPurchasesNotice({ items = [], concept }) {
  const { t } = useI18n()
  // Lo ya avisado se lee una vez al montar: marcarlo al mostrar no tiene que
  // esconder el aviso en el mismo render.
  const [seenAtMount] = useState(readSeenCancellations)
  const [dismissed, setDismissed] = useState(false)
  const notices = useMemo(
    () => pendingCancellationNotices(items, { seen: seenAtMount }),
    [items, seenAtMount],
  )
  const lines = useMemo(() => groupNotices(notices), [notices])
  const keys = notices.map((notice) => notice.key).join('\n')

  useEffect(() => {
    if (keys) markCancellationsSeen(keys.split('\n'))
  }, [keys])

  if (dismissed || notices.length === 0) return null

  return (
    <div className="cancelled-notice" role="status">
      <CircleSlash className="cancelled-notice__icon" size={18} aria-hidden />
      <div className="cancelled-notice__body">
        <ul className="cancelled-notice__list">
          {lines.map((notice) => (
            <li key={notice.key}>
              {t(
                `account.cancelled.${notice.concept}.${notice.kind}${notice.count > 1 ? 'Many' : ''}`,
                {
                  event: notice.eventTitle || t('account.cancelled.unknownEvent'),
                  count: notice.count,
                },
              )}
            </li>
          ))}
        </ul>
        <p className="cancelled-notice__hint">
          {t(
            concept === 'registration'
              ? 'account.cancelled.registrationHint'
              : 'account.cancelled.ticketHint',
          )}
        </p>
      </div>
      <button
        type="button"
        className="cancelled-notice__close"
        aria-label={t('account.cancelled.dismiss')}
        onClick={() => setDismissed(true)}
      >
        <X size={16} aria-hidden />
      </button>
    </div>
  )
}
