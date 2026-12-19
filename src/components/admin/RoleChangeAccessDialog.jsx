import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ShieldAlert } from 'lucide-react'
import Button from '../ui/Button.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import '../../styles/pages/admin-event-access.css'
import { trapTab } from './useAdminModal.js'

/**
 * Aviso antes de cambiar el rol de alguien con acceso a la puerta de eventos.
 *
 * El 12/12, pasar a una coordinadora de Seguridad a Administrador le borró los
 * eventos asignados y con ellos el único login que tenía (su clave de atleta
 * por el link de la puerta). Acá se ve antes de confirmar qué eventos pierde y,
 * si el rol nuevo lo admite (`canKeep`), se ofrece conservarlos en el mismo paso.
 * Misma estructura que `UserEventAccessDialog` (foco, Escape, velo).
 */
export default function RoleChangeAccessDialog({
  athleteOnly = false,
  busy = false,
  canKeep = false,
  error = '',
  events = [],
  onCancel,
  onConfirm,
  roleName,
  userName,
}) {
  const { t } = useI18n()
  const titleId = useId()
  const descriptionId = useId()
  const panelRef = useRef(null)
  const [keep, setKeep] = useState(canKeep)
  const dialogStateRef = useRef({ busy, onCancel })
  dialogStateRef.current = { busy, onCancel }
  const loses = !canKeep || !keep
  const key = (name, values) => t(`admin.users.roleChangeAccess.${name}`, values)

  useEffect(() => {
    const previousFocus = document.activeElement
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panelRef.current?.querySelector('input, button:not([disabled])')?.focus()

    function handleKeyDown(event) {
      if (event.key === 'Escape' && !dialogStateRef.current.busy) {
        event.preventDefault()
        dialogStateRef.current.onCancel()
        return
      }
      trapTab(event, panelRef.current)
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', handleKeyDown)
      previousFocus?.focus?.()
    }
  }, [])

  return createPortal(
    <div className="admin-user-delete-dialog admin-event-access">
      <button
        type="button"
        className="admin-user-delete-dialog__backdrop"
        aria-label={key('cancel')}
        disabled={busy}
        onClick={onCancel}
      />
      <section
        ref={panelRef}
        className="admin-user-delete-dialog__panel admin-event-access__panel"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
      >
        <span className="admin-event-access__icon admin-event-access__icon--warning" aria-hidden>
          <ShieldAlert size={19} />
        </span>
        <div className="admin-user-delete-dialog__copy">
          <h2 id={titleId}>{key('title', { name: userName, role: roleName })}</h2>
          <p id={descriptionId}>
            {canKeep ? key('leadKeep', { role: roleName }) : key('leadLose', { role: roleName })}
          </p>

          <ul className="admin-event-access__list">
            {events.map((event) => (
              <li key={event.id}>
                <span className="admin-event-access__item admin-event-access__item--static">
                  <span className="admin-event-access__item-copy">
                    <strong>{event.title}</strong>
                    {event.slug && event.slug !== event.title ? <small>{event.slug}</small> : null}
                  </span>
                </span>
              </li>
            ))}
          </ul>

          {canKeep ? (
            <label className="admin-event-access__item admin-event-access__keep">
              <input
                type="checkbox"
                checked={keep}
                disabled={busy}
                onChange={(event) => setKeep(event.target.checked)}
              />
              <span className="admin-event-access__item-copy">
                <strong>{key('keep')}</strong>
                <small>{key('keepHint')}</small>
              </span>
            </label>
          ) : null}

          {loses ? (
            <p className="admin-event-access__warning" role="status">
              {athleteOnly ? key('athleteOnly') : key('loses', { count: events.length })}
            </p>
          ) : null}

          {error ? (
            <p className="admin-user-delete-dialog__error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="admin-user-delete-dialog__actions">
          <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
            {key('cancel')}
          </Button>
          <Button type="button" variant="gold" disabled={busy} onClick={() => onConfirm({ keepEventAccess: canKeep && keep })}>
            {busy ? key('saving') : key('confirm')}
          </Button>
        </div>
      </section>
    </div>,
    document.body,
  )
}
