import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import AdminDataTable from '../../components/admin/AdminDataTable.jsx'
import { formatScheduleTime } from '../../lib/eventSchedule.js'
import { formatRelativeTime } from '../../lib/format.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { fetchSystemHealth } from '../../services/adminMaintenanceService.js'
import '../../styles/pages/admin-system-status.css'

// Una base que tarda más que esto ya se siente en el puesto de la puerta.
const SLOW_DB_MS = 1500
const PROOF_WAIT_ALERT_MIN = 20

function databaseCheck(database) {
  if (!database) return { tone: 'unknown', key: 'database.unknown' }
  const { used, max } = database.connections ?? {}
  const crowded = max > 0 && used / max >= 0.8
  return {
    tone: database.latencyMs > SLOW_DB_MS || crowded ? 'warn' : 'ok',
    key: 'database.value',
    values: { ms: database.latencyMs, used, max },
  }
}

function schedulerCheck(health) {
  if (!health.scheduler?.cronSecretConfigured) return { tone: 'warn', key: 'scheduler.noSecret' }
  if (!health.jobs) return { tone: 'warn', key: 'scheduler.noTable' }
  const stuck = health.jobs.filter((job) => job.critical && (job.state === 'failing' || job.state === 'late'))
  return stuck.length
    ? { tone: 'bad', key: 'scheduler.stuck', values: { count: stuck.length } }
    : { tone: 'ok', key: 'scheduler.ok' }
}

function proofsCheck(proofs) {
  if (!proofs) return { tone: 'unknown', key: 'unknown' }
  if (proofs.count === 0) return { tone: 'ok', key: 'proofs.none' }
  return {
    tone: proofs.oldestMinutes >= PROOF_WAIT_ALERT_MIN ? 'warn' : 'ok',
    key: 'proofs.waiting',
    values: { count: proofs.count, minutes: proofs.oldestMinutes },
  }
}

function mercadoPagoCheck(mp) {
  if (!mp) return { tone: 'unknown', key: 'unknown' }
  return mp.count === 0
    ? { tone: 'ok', key: 'mercadoPago.none' }
    : { tone: 'warn', key: 'mercadoPago.stuck', values: { count: mp.count, minutes: mp.oldestMinutes } }
}

function qrMailCheck(mail) {
  if (!mail) return { tone: 'unknown', key: 'unknown' }
  if (mail.count === 0) return { tone: 'ok', key: 'qrMail.none' }
  return {
    tone: 'bad',
    key: 'qrMail.failed',
    values: { count: mail.count, references: mail.recent.map((item) => item.reference ?? '—').join(', ') },
  }
}

function Status({ tone, children }) {
  return <span className={`admin-system-status__status is-${tone}`}>{children}</span>
}

export default function SystemStatusSection() {
  const { t, locale } = useI18n()
  const [health, setHealth] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setHealth(await fetchSystemHealth())
    } catch (failure) {
      setError(failure?.message || t('admin.systemStatus.loadError'))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    load()
  }, [load])

  const label = (key, values) => t(`admin.systemStatus.checks.${key}`, values)
  const checks = health
    ? [
        ['database', databaseCheck(health.database)],
        ['scheduler', schedulerCheck(health)],
        ['proofs', proofsCheck(health.transferProofs)],
        ['mercadoPago', mercadoPagoCheck(health.mercadoPagoPending)],
        ['qrMail', qrMailCheck(health.qrMail)],
      ]
    : []
  const alerts = health?.alerts ?? []

  const jobLabel = (key) => {
    const text = t(`admin.systemStatus.jobNames.${key}`)
    return text === `admin.systemStatus.jobNames.${key}` ? key : text
  }
  const columns = [
    {
      key: 'job',
      label: t('admin.systemStatus.columns.job'),
      mobile: true,
      render: (row) => (
        <div className="admin-system-status__job">
          <strong>{jobLabel(row.key)}</strong>
          <span>{t('admin.systemStatus.every', { minutes: row.everyMinutes })}</span>
        </div>
      ),
    },
    {
      key: 'state',
      label: t('admin.systemStatus.columns.state'),
      mobile: true,
      render: (row) => (
        <Status tone={{ ok: 'ok', late: 'warn', failing: 'bad' }[row.state] ?? 'unknown'}>
          {t(`admin.systemStatus.jobState.${row.state}`)}
        </Status>
      ),
    },
    {
      key: 'lastSuccess',
      label: t('admin.systemStatus.columns.lastSuccess'),
      mobile: true,
      render: (row) =>
        row.lastSuccessAt ? formatRelativeTime(row.lastSuccessAt, locale) : t('admin.systemStatus.never'),
    },
    {
      key: 'trigger',
      label: t('admin.systemStatus.columns.trigger'),
      render: (row) => (row.lastTrigger ? t(`admin.systemStatus.trigger.${row.lastTrigger}`) : '—'),
    },
    {
      key: 'error',
      label: t('admin.systemStatus.columns.error'),
      render: (row) =>
        row.lastStatus === 'failed' && row.lastError ? (
          <span className="admin-system-status__error-text">{row.lastError}</span>
        ) : (
          '—'
        ),
    },
  ]

  return (
    <section className="admin-system-status" aria-busy={loading}>
      <header className="admin-system-status__header">
        <div className="admin-system-status__title">
          <h1>{t('admin.systemStatus.title')}</h1>
          <p>{t('admin.systemStatus.lead')}</p>
        </div>
        <div className="admin-system-status__refresh">
          {health ? (
            <span>{t('admin.systemStatus.checkedAt', { time: formatScheduleTime(health.checkedAt, locale) })}</span>
          ) : null}
          <button type="button" onClick={load} disabled={loading}>
            <RefreshCw aria-hidden size={14} />
            {loading ? t('admin.systemStatus.refreshing') : t('admin.systemStatus.refresh')}
          </button>
        </div>
      </header>

      {error ? (
        <p className="admin-system-status__load-error" role="alert">
          {error}
        </p>
      ) : null}

      {health ? (
        <>
          <section className="admin-system-status__alerts" aria-labelledby="system-status-alerts">
            <h2 id="system-status-alerts">
              {alerts.length
                ? t('admin.systemStatus.alertsTitle', { count: alerts.length })
                : t('admin.systemStatus.allClear')}
            </h2>
            {alerts.length ? (
              <ul>
                {alerts.map((alert) => (
                  <li key={alert.key}>{alert.line}</li>
                ))}
              </ul>
            ) : (
              <p>{t('admin.systemStatus.allClearLead')}</p>
            )}
          </section>

          <dl className="admin-system-status__checks">
            {checks.map(([name, check]) => (
              <div key={name}>
                <dt>{t(`admin.systemStatus.checkNames.${name}`)}</dt>
                <dd>
                  <Status tone={check.tone}>{label(check.key, check.values)}</Status>
                </dd>
              </div>
            ))}
          </dl>

          <section className="admin-system-status__jobs" aria-labelledby="system-status-jobs">
            <h2 id="system-status-jobs">{t('admin.systemStatus.jobsTitle')}</h2>
            {health.jobs ? (
              <AdminDataTable
                columns={columns}
                rows={health.jobs.map((job) => ({ ...job, id: job.key }))}
                pagination={false}
                emptyMessage={t('admin.systemStatus.noJobs')}
              />
            ) : (
              <p className="admin-system-status__muted">{t('admin.systemStatus.checks.scheduler.noTable')}</p>
            )}
          </section>
        </>
      ) : null}
    </section>
  )
}
