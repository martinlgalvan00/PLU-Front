import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'

function formatSavedAt(iso, locale) {
  if (!iso) return ''
  const date = new Date(iso)
  const sameDay = date.toDateString() === new Date().toDateString()
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    ...(sameDay ? {} : { day: '2-digit', month: '2-digit' }),
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

/**
 * Estado de la lista cuando no hay nada que hacer: en línea, la lista ya
 * guardada en el teléfono y ningún ingreso por enviar. Una línea, no un
 * bloque: el bloque completo (AdminOfflineSyncStatus) vuelve en cuanto falta
 * señal, hay cola o hay que bajar la lista por primera vez.
 */
export default function DoorSyncLine({ lastDownloadedAt, onRefresh }) {
  const { locale, t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function handleRefresh() {
    setBusy(true)
    setFailed(false)
    try {
      await onRefresh()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="door-sync-line" role="status">
      <span className="door-sync-line__dot" aria-hidden />
      <span className="door-sync-line__text">
        <strong>{t('admin.checkin.offline.online')}</strong>
        <span>
          {failed
            ? t('admin.checkin.offline.reloadFailed')
            : t('admin.checkinApp.syncSaved', { time: formatSavedAt(lastDownloadedAt, locale) })}
        </span>
      </span>
      <button
        type="button"
        className="door-sync-line__action"
        aria-label={t('admin.checkinApp.syncRefreshAria')}
        disabled={busy}
        onClick={handleRefresh}
      >
        <RefreshCw size={14} aria-hidden className={busy ? 'is-spinning' : undefined} />
        <span>{busy ? t('admin.checkinApp.syncRefreshing') : t('admin.checkinApp.syncRefresh')}</span>
      </button>
    </div>
  )
}
