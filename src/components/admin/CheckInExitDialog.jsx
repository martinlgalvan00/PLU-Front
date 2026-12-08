import { useId } from 'react'
import { createPortal } from 'react-dom'
import { LogOut } from 'lucide-react'
import Button from '../ui/Button.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useAdminModal } from './useAdminModal.js'

/**
 * Salir de la puerta borra la cola de este teléfono. Si quedan ingresos sin
 * enviar, se avisa antes: con señal se ofrece sincronizar; sin señal no se
 * deja salir, porque esos ingresos no tienen otra copia.
 *
 * Sin ingresos pendientes (el puesto de Seguridad no guarda cola) sólo
 * confirma la salida con `lead`: salir cierra la sesión y volver pide el
 * código de puerta.
 */
export default function CheckInExitDialog({
  isOnline,
  onCancel,
  onConfirm,
  onSync,
  pendingCount,
  syncing = false,
  lead = null,
}) {
  const plainExit = !pendingCount
  const { t } = useI18n()
  const titleId = useId()
  const descriptionId = useId()
  const panelRef = useAdminModal(onCancel)

  return createPortal(
    <div className="admin-status-dialog">
      <button
        type="button"
        className="admin-status-dialog__backdrop"
        aria-label={t('admin.checkinApp.exitDialog.cancel')}
        onClick={onCancel}
      />
      <section
        ref={panelRef}
        className="admin-status-dialog__panel"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
      >
        <header className="admin-status-dialog__head">
          <span className="admin-status-dialog__icon admin-status-dialog__icon--danger" aria-hidden>
            <LogOut size={18} />
          </span>
          <div>
            <h2 id={titleId}>{t('admin.checkinApp.exitDialog.title')}</h2>
            <div id={descriptionId}>
              {plainExit ? (
                <p className="admin-status-dialog__lead">{lead}</p>
              ) : (
                <>
                  <p className="admin-status-dialog__lead">
                    {t(
                      pendingCount === 1
                        ? 'admin.checkinApp.exitDialog.pendingOne'
                        : 'admin.checkinApp.exitDialog.pending',
                      { count: pendingCount },
                    )}
                  </p>
                  <p className="admin-status-dialog__lead">
                    {isOnline
                      ? t('admin.checkinApp.exitDialog.pendingOnline')
                      : t('admin.checkinApp.exitDialog.pendingOffline')}
                  </p>
                </>
              )}
            </div>
          </div>
        </header>

        <div className="admin-status-dialog__actions">
          <Button type="button" variant="secondary" onClick={onCancel}>
            {t('admin.checkinApp.exitDialog.cancel')}
          </Button>
          {plainExit ? (
            <Button type="button" variant="danger" onClick={onConfirm}>
              {t('admin.checkinApp.exit')}
            </Button>
          ) : isOnline ? (
            <>
              <Button type="button" variant="danger" onClick={onConfirm} disabled={syncing}>
                {t('admin.checkinApp.exitDialog.confirm')}
              </Button>
              <Button type="button" onClick={onSync} disabled={syncing}>
                {t('admin.checkinApp.exitDialog.sync')}
              </Button>
            </>
          ) : null}
        </div>
      </section>
    </div>,
    document.body,
  )
}
