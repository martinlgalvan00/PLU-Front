import { useEffect, useState } from 'react'
import { CloudOff, Download, RefreshCw, Wifi } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'

function formatTime(iso) {
  if (!iso) return null
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' }).format(
    new Date(iso),
  )
}

/**
 * AdminOfflineSyncStatus — PLU ARG
 *
 * Barra compacta de estado para el scanner: conectividad, cola pendiente,
 * y descarga de la allow-list offline del evento activo.
 */
const CONFLICT_REASON_KEYS = {
  PLU06: 'admin.checkin.offline.conflictReason.alreadyIn',
  previous_day: 'admin.checkin.offline.previousDay',
  offline_review: 'admin.checkin.offline.offlineReview',
  event_scope: 'admin.checkin.offline.conflictReason.otherEvent',
  not_found: 'admin.checkin.offline.queueStatus.not_found',
  PLU05: 'admin.checkin.offline.conflictReason.notPaid',
  PLU14: 'admin.checkin.offline.conflictReason.notValidNow',
  PLU15: 'admin.checkin.offline.conflictReason.notValidNow',
  PLU16: 'admin.checkin.offline.conflictReason.wrongZone',
}

/** Por qué no entró, en el idioma de la puerta. */
function conflictReasonKey(reason) {
  return CONFLICT_REASON_KEYS[reason] ?? 'admin.checkin.offline.queueStatus.rejected'
}

export default function AdminOfflineSyncStatus({
  compact = false,
  conflictCount,
  conflicts = [],
  downloadAllowlist,
  failedCount = 0,
  isOnline,
  lastDownloadedAt,
  lastSyncedAt,
  onReauthenticate = null,
  onRetryExhausted = null,
  onReloadAndSync = null,
  pendingCount,
  queueLog = [],
  syncIssue = null,
  syncNow,
  syncing,
  workList = false,
}) {
  const { t } = useI18n()
  const [downloading, setDownloading] = useState(false)
  const [downloadFailed, setDownloadFailed] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [reloadFailed, setReloadFailed] = useState(false)
  const [showConflicts, setShowConflicts] = useState(false)
  const [showQueue, setShowQueue] = useState(pendingCount > 0)
  const queueOpen = workList || showQueue

  useEffect(() => {
    if (pendingCount > 0) setShowQueue(true)
  }, [pendingCount])

  const needsDownload = !lastDownloadedAt
  const hasPending = pendingCount > 0

  async function handleDownload() {
    setDownloading(true)
    setDownloadFailed(false)
    try {
      await downloadAllowlist()
    } catch {
      setDownloadFailed(true)
    } finally {
      setDownloading(false)
    }
  }

  async function handleReloadAndSync() {
    if (!onReloadAndSync || !isOnline) return
    setReloading(true)
    setReloadFailed(false)
    try {
      await onReloadAndSync()
    } catch {
      setReloadFailed(true)
    } finally {
      setReloading(false)
    }
  }

  function queueStatusKey(item) {
    if (syncIssue === 'auth' && item.status === 'pending') return 'session'
    return item.status
  }

  const statusClass = [
    'admin-offline-sync-status',
    `admin-offline-sync-status--${isOnline ? 'online' : 'offline'}`,
    compact ? 'admin-offline-sync-status--compact' : '',
    needsDownload ? 'admin-offline-sync-status--setup' : '',
    hasPending ? 'admin-offline-sync-status--pending' : '',
    workList ? 'admin-offline-sync-status--worklist' : '',
  ]
    .filter(Boolean)
    .join(' ')

  const metaText = needsDownload
    ? t('admin.checkin.offline.neverDownloaded')
    : [
        t('admin.checkin.offline.lastDownloaded', { time: formatTime(lastDownloadedAt) }),
        lastSyncedAt
          ? t('admin.checkin.offline.lastSynced', { time: formatTime(lastSyncedAt) })
          : null,
      ]
        .filter(Boolean)
        .join(' · ')

  return (
    <div className={statusClass}>
      <div className="admin-offline-sync-status__main">
        <div className="admin-offline-sync-status__identity">
          <div className="admin-offline-sync-status__status-row">
            <span className="admin-offline-sync-status__badge">
              {isOnline ? <Wifi size={14} aria-hidden /> : <CloudOff size={14} aria-hidden />}
              {isOnline ? t('admin.checkin.offline.online') : t('admin.checkin.offline.offline')}
            </span>

            {hasPending && (
              <span className="admin-offline-sync-status__pending">
                {t(
                  pendingCount === 1
                    ? 'admin.checkin.offline.pendingOne'
                    : 'admin.checkin.offline.pending',
                  { count: pendingCount },
                )}
              </span>
            )}
          </div>

          <p className="admin-offline-sync-status__title">
            {needsDownload
              ? t('admin.checkin.offline.setupTitle')
              : t('admin.checkin.offline.readyTitle')}
          </p>
          <p className="admin-offline-sync-status__meta">{metaText}</p>
        </div>

        <div className="admin-offline-sync-status__actions">
          {onReloadAndSync ? (
            <button
              type="button"
              // Mientras falte bajar la lista, esa descarga es la acción
              // principal: un solo dorado por bloque.
              className={`btn btn--small${needsDownload ? ' btn--ghost' : ''}`}
              onClick={handleReloadAndSync}
              disabled={reloading || syncing || !isOnline}
            >
              <RefreshCw size={14} aria-hidden />
              {reloading || syncing
                ? t('admin.checkin.offline.reloading')
                : t('admin.checkin.offline.reloadAndSync')}
            </button>
          ) : null}

          {hasPending && !onReloadAndSync ? (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={syncNow}
              disabled={syncing || !isOnline}
            >
              <RefreshCw size={14} aria-hidden />
              {syncing ? t('admin.checkin.offline.syncing') : t('admin.checkin.offline.syncNow')}
            </button>
          ) : null}

          <button
            type="button"
            className={`btn btn--small${needsDownload ? '' : ' btn--ghost'}`}
            onClick={handleDownload}
            disabled={downloading || !isOnline}
          >
            <Download size={14} aria-hidden />
            {downloading
              ? t('admin.checkin.offline.downloading')
              : needsDownload
                ? t('admin.checkin.offline.downloadAllowlist')
                : t('admin.checkin.offline.refreshAllowlist')}
          </button>
        </div>
      </div>

      {(downloadFailed || reloadFailed || syncIssue === 'storage') && (
        <p className="admin-offline-sync-status__meta admin-offline-sync-status__meta--warning" role="alert">
          {t(syncIssue === 'storage'
            ? 'admin.checkin.offline.storageFailed'
            : reloadFailed
              ? 'admin.checkin.offline.reloadFailed'
              : 'admin.checkin.offline.downloadFailed')}
        </p>
      )}

      {!isOnline && !needsDownload ? (
        <p className="admin-offline-sync-status__meta admin-offline-sync-status__meta--warning" role="status">
          {t('admin.checkin.offline.savedOnDevice')}
        </p>
      ) : null}

      {isOnline && hasPending ? (
        <p className="admin-offline-sync-status__meta admin-offline-sync-status__meta--warning" role="status">
          {syncing
            ? t('admin.checkin.offline.sendingNow')
            : t('admin.checkin.offline.waitingToSend')}
        </p>
      ) : null}

      {queueLog.length > 0 && !workList ? (
        <button
          type="button"
          className="admin-offline-sync-status__conflicts-toggle"
          aria-expanded={showQueue}
          onClick={() => setShowQueue((current) => !current)}
        >
          {t('admin.checkin.offline.queueTitle', { count: queueLog.length })}
        </button>
      ) : null}

      {workList && queueLog.length > 0 ? (
        <p className="admin-offline-sync-status__queue-title">
          {t('admin.checkin.offline.queueTitle', { count: queueLog.length })}
        </p>
      ) : null}

      {queueOpen && queueLog.length > 0 ? (
        <ul className="admin-offline-sync-status__queue">
          {queueLog.map((item) => {
            const when = formatTime(item.at)
            const reason =
              item.reason === 'previous_day'
                ? t('admin.checkin.offline.previousDay')
                : item.reason === 'offline_review'
                  ? t('admin.checkin.offline.offlineReview')
                  : null
            const detail = [item.gate, when, reason].filter(Boolean).join(' · ')
            return (
              <li key={item.localId} className="admin-offline-sync-status__queue-item">
                <span className="admin-offline-sync-status__queue-label">{item.label}</span>
                <span>{t(`admin.checkin.offline.queueStatus.${queueStatusKey(item)}`)}</span>
                {detail ? (
                  <span className="admin-offline-sync-status__queue-meta">{detail}</span>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}

      {failedCount > 0 ? (
        <p
          className="admin-offline-sync-status__meta admin-offline-sync-status__meta--warning"
          role="alert"
        >
          {t('admin.checkin.offline.exhausted', { count: failedCount })}
        </p>
      ) : null}

      {failedCount > 0 && onRetryExhausted ? (
        <button
          type="button"
          className="btn btn--small"
          onClick={onRetryExhausted}
          disabled={!isOnline || syncing}
        >
          {t('admin.checkin.offline.retryExhausted')}
        </button>
      ) : null}

      {syncIssue === 'auth' && hasPending ? (
        <div
          className="admin-offline-sync-status__meta admin-offline-sync-status__meta--warning"
          role="alert"
        >
          <p>{t('admin.checkin.offline.sessionExpired', { count: pendingCount })}</p>
          {onReauthenticate ? (
            <button
              type="button"
              className="btn btn--small"
              onClick={onReauthenticate}
              disabled={!isOnline}
            >
              {t('admin.checkin.offline.reenter')}
            </button>
          ) : null}
        </div>
      ) : null}

      {conflictCount > 0 && (
        <button
          type="button"
          className="admin-offline-sync-status__conflicts-toggle"
          onClick={() => setShowConflicts((current) => !current)}
        >
          {t('admin.checkin.offline.conflictsTitle')} ({conflictCount})
        </button>
      )}

      {showConflicts && conflictCount > 0 && (
        <>
          <p className="admin-offline-sync-status__meta admin-offline-sync-status__meta--warning">
            {t('admin.checkin.offline.conflictsHint')}
          </p>
          {conflicts.length > 0 ? (
            <ul className="admin-offline-sync-status__queue">
              {conflicts.map((item) => {
                const detail = [item.gate, formatTime(item.queuedAt ?? item.resolvedAt)]
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <li key={item.localId} className="admin-offline-sync-status__queue-item">
                    <span className="admin-offline-sync-status__queue-label">{item.label}</span>
                    <span>{t(conflictReasonKey(item.reason))}</span>
                    {detail ? (
                      <span className="admin-offline-sync-status__queue-meta">{detail}</span>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          ) : null}
        </>
      )}
    </div>
  )
}
