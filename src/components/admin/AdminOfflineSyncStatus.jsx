import { useEffect, useState } from 'react'
import { CloudOff, Download, RefreshCw, Wifi } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'

/** Hora en la del evento; si no es de hoy, con el día adelante. */
function formatTime(iso, locale) {
  if (!iso) return null
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return null
  const zone = { timeZone: 'America/Argentina/Buenos_Aires' }
  const day = (value) => new Intl.DateTimeFormat('en-CA', { ...zone, dateStyle: 'short' }).format(value)
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'es-AR', {
    ...zone,
    ...(day(date) === day(new Date()) ? {} : { day: '2-digit', month: '2-digit' }),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date)
}

/**
 * En qué situación está el teléfono, de la más grave a la más tranquila. Cada
 * una tiene un título (qué pasa), una bajada (qué hacer) y a lo sumo una
 * acción: el operador lee una frase entre escaneo y escaneo.
 */
function stateOf({ isOnline, needsDownload, hasPending, syncing, sessionExpired, failedCount }) {
  if (needsDownload) return isOnline ? 'setup' : 'blocked'
  if (!isOnline) return 'offline'
  // Con la sesión vencida o envíos agotados, la acción es otra (volver a
  // entrar, reintentar): el título lo dice y el botón de actualizar se va.
  if (sessionExpired) return 'session'
  if (failedCount > 0) return 'failed'
  if (hasPending) return syncing ? 'sending' : 'pending'
  return 'ready'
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
  const { locale, t } = useI18n()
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
  const sessionExpired = syncIssue === 'auth' && hasPending
  const state = stateOf({ isOnline, needsDownload, hasPending, syncing, sessionExpired, failedCount })
  const savedAt = formatTime(lastDownloadedAt, locale)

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
    state === 'blocked' ? 'admin-offline-sync-status--blocked' : '',
    hasPending ? 'admin-offline-sync-status--pending' : '',
    workList ? 'admin-offline-sync-status--worklist' : '',
  ]
    .filter(Boolean)
    .join(' ')

  // La sesión vencida se explica en su aviso, con el botón para volver a
  // entrar: arriba alcanza con el título.
  const leadText =
    state === 'session'
      ? ''
      : t(`admin.checkin.offline.state.${state}.lead`, {
          time: savedAt ?? '',
          count: state === 'failed' ? failedCount : pendingCount,
        })
  // Sin señal no hay nada que tocar: los botones que no andan no se muestran.
  // Con la sesión vencida sigue a mano (si se renovó en otra pestaña, envía),
  // pero en segundo plano: la acción es volver a entrar.
  const showReload = Boolean(onReloadAndSync) && isOnline && !needsDownload && state !== 'failed'
  const showDownload = isOnline && (needsDownload || !onReloadAndSync)
  const showSyncNow = hasPending && !onReloadAndSync && isOnline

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
            {t(`admin.checkin.offline.state.${state}.title`, {
              count: state === 'failed' ? failedCount : pendingCount,
            })}
          </p>
          {/* Sin señal, lo que pasa con cada ingreso se anuncia: es lo que
              quien escanea necesita saber para seguir trabajando. */}
          {leadText ? (
            <p
              className="admin-offline-sync-status__lead"
              role={
                state === 'failed'
                  ? 'alert'
                  : state === 'offline' || state === 'blocked'
                    ? 'status'
                    : undefined
              }
            >
              {leadText}
            </p>
          ) : null}
        </div>

        <div className="admin-offline-sync-status__actions">
          {showReload ? (
            <button
              type="button"
              className={`btn btn--small${state === 'session' ? ' btn--ghost' : ''}`}
              onClick={handleReloadAndSync}
              disabled={reloading || syncing}
            >
              <RefreshCw size={14} aria-hidden />
              {reloading || syncing
                ? t('admin.checkin.offline.reloading')
                : t('admin.checkin.offline.reloadAndSync')}
            </button>
          ) : null}

          {showSyncNow ? (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={syncNow}
              disabled={syncing}
            >
              <RefreshCw size={14} aria-hidden />
              {syncing ? t('admin.checkin.offline.syncing') : t('admin.checkin.offline.syncNow')}
            </button>
          ) : null}

          {showDownload ? (
            <button
              type="button"
              className={`btn btn--small${needsDownload ? '' : ' btn--ghost'}`}
              onClick={handleDownload}
              disabled={downloading}
            >
              <Download size={14} aria-hidden />
              {downloading
                ? t('admin.checkin.offline.downloading')
                : needsDownload
                  ? t('admin.checkin.offline.downloadAllowlist')
                  : t('admin.checkin.offline.refreshAllowlist')}
            </button>
          ) : null}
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
            const when = formatTime(item.at, locale)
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

      {failedCount > 0 && state !== 'failed' ? (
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
                const detail = [item.gate, formatTime(item.queuedAt ?? item.resolvedAt, locale)]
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
