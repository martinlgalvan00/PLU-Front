import { useEffect, useState } from 'react'
import { AlertTriangle, ScanSearch, ShieldAlert, ShieldPlus } from 'lucide-react'
import AdminApiConnectionNotice from './AdminApiConnectionNotice.jsx'
import AdminDataTable from './AdminDataTable.jsx'
import AdminEmptyState from './AdminEmptyState.jsx'
import AnalyticsStatTile from './AnalyticsStatTile.jsx'
import Button from '../ui/Button.jsx'
import { Field } from '../ui/FormFields.jsx'
import Pill from '../ui/Pill.jsx'
import TicketAccessOverrideDialog from './TicketAccessOverrideDialog.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import '../../styles/pages/admin-event-security.css'

/**
 * Outcomes donde el QR existe pero el reloj o la zona lo rechazaron: son los
 * únicos que una excepción de acceso puede realmente resolver. Un QR
 * `not_found`/`invalid` no tiene ticketId que excepcionar, y `already_used`
 * ya entró -- otorgar acceso ahí no cambia nada.
 */
const ACCESS_OVERRIDE_OUTCOMES = new Set(['not_yet_valid', 'expired', 'wrong_zone'])

/**
 * Mismo criterio de tono que `SCAN_VERDICT_META` en useCheckInWorkspace.js,
 * pero acá es sólo el nombre del tono (no íconos): este panel resume
 * intentos ya pasados, no reacciona a un escaneo en vivo.
 */
const OUTCOME_TONE = Object.freeze({
  checked_in: 'success',
  ready: 'success',
  already_used: 'warning',
  not_ready: 'warning',
  no_registration: 'warning',
  denied_by_staff: 'warning',
  wrong_zone: 'warning',
  not_yet_valid: 'warning',
  not_found: 'danger',
  invalid: 'danger',
  expired: 'danger',
})

function outcomeLabel(t, outcome) {
  const key = `admin.checkin.scanner.outcome.${outcome}`
  const label = t(key)
  return label === key ? outcome : label
}

export default function AdminEventScanReportSection({
  canManageAccessOverride = false,
  eventSlug,
  onGetReport,
  onSetTicketAccessOverride,
}) {
  const { t, locale } = useI18n()
  const [report, setReport] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [range, setRange] = useState(null)
  const [rangeError, setRangeError] = useState(false)
  const [overrideTarget, setOverrideTarget] = useState(null)
  const [overrideBusy, setOverrideBusy] = useState(false)
  const [overrideError, setOverrideError] = useState('')

  useEffect(() => {
    let active = true
    if (!eventSlug || !onGetReport) return undefined

    setLoading(true)
    setError(null)
    const request = range ? onGetReport(eventSlug, { ...range, limit: 200 }) : onGetReport(eventSlug)
    request
      .then((data) => {
        if (active) setReport(data)
      })
      .catch((err) => {
        if (active) setError(err)
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [eventSlug, onGetReport, range, reloadKey])

  const dateTimeFormatter = new Intl.DateTimeFormat(locale, {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Argentina/Buenos_Aires',
  })

  const canOfferOverride = canManageAccessOverride && Boolean(onSetTicketAccessOverride)

  async function handleConfirmOverride(payload) {
    if (!overrideTarget) return
    setOverrideBusy(true)
    setOverrideError('')
    try {
      await onSetTicketAccessOverride(overrideTarget.ticketId, payload)
      setOverrideTarget(null)
    } catch (err) {
      setOverrideError(
        err?.message ?? t('admin.eventEditor.security.scanReport.accessOverride.error'),
      )
    } finally {
      setOverrideBusy(false)
    }
  }

  const summary = report?.summary ?? null
  const hasActivity = Boolean(summary?.total)

  function handleRange(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const from = Date.parse(`${fields.get('from')}:00-03:00`)
    const until = Date.parse(`${fields.get('until')}:00-03:00`)
    setRangeError(!(from < until))
    if (from < until) {
      setRange({ from: new Date(from).toISOString(), until: new Date(until).toISOString() })
    }
  }

  return (
    <section
      className="admin-event-security admin-event-scan-report"
      aria-labelledby="admin-event-scan-report-title"
    >
      <header className="admin-event-security__head">
        <div className="admin-event-security__head-copy">
          <h3 id="admin-event-scan-report-title">
            {t('admin.eventEditor.security.scanReport.title')}
          </h3>
          <p className="admin-event-security__lead">
            {t('admin.eventEditor.security.scanReport.lead')}
          </p>
        </div>
        <Button type="button" variant="outline" className="btn--small" disabled={loading}
          onClick={() => setReloadKey((current) => current + 1)}>
          {t('admin.eventEditor.security.scanReport.refresh')}
        </Button>
      </header>

      <form className="admin-event-scan-report__filter" onSubmit={handleRange}>
        <Field name="from" type="datetime-local" label={t('admin.eventEditor.security.scanReport.from')} />
        <Field name="until" type="datetime-local" label={t('admin.eventEditor.security.scanReport.until')} />
        <Button type="submit" variant="outline" className="btn--small">
          {t('admin.eventEditor.security.scanReport.filter')}
        </Button>
        {range && (
          <Button type="reset" variant="ghost" className="btn--small" onClick={() => {
            setRange(null)
            setRangeError(false)
          }}>
            {t('admin.eventEditor.security.scanReport.reset')}
          </Button>
        )}
      </form>
      {rangeError && (
        <p role="alert" className="admin-users__form-error">
          {t('admin.eventEditor.security.scanReport.rangeError')}
        </p>
      )}

      {error && (
        <AdminApiConnectionNotice
          error={error}
          retrying={loading}
          onRetry={() => setReloadKey((current) => current + 1)}
        />
      )}

      {loading ? (
        <p className="admin-event-security__empty">
          {t('admin.eventEditor.security.scanReport.loading')}
        </p>
      ) : !error && !hasActivity ? (
        <AdminEmptyState
          icon={ScanSearch}
          title={t('admin.eventEditor.security.scanReport.emptyTitle')}
          lead={t('admin.eventEditor.security.scanReport.empty')}
        />
      ) : !error ? (
        <>
          <div className="admin-event-scan-report__stats">
            <AnalyticsStatTile
              label={t('admin.eventEditor.security.scanReport.statTotal')}
              value={summary.total}
              tone="default"
            />
            <AnalyticsStatTile
              label={t('admin.eventEditor.security.scanReport.statAdmitted')}
              value={summary.admitted}
              tone="celeste"
            />
            <AnalyticsStatTile
              label={t('admin.eventEditor.security.scanReport.statRejected')}
              value={summary.rejected}
              tone={summary.rejected > 0 ? 'alert' : 'default'}
              icon={summary.rejected > 0 ? AlertTriangle : undefined}
            />
          </div>

          {summary.byOutcome?.length ? (
            <ul className="admin-event-scan-report__outcomes">
              {summary.byOutcome
                .filter((entry) => entry.outcome !== 'checked_in' && entry.outcome !== 'ready')
                .map((entry) => (
                  <li key={entry.outcome}>
                    <Pill tone={OUTCOME_TONE[entry.outcome] ?? 'neutral'}>
                      {outcomeLabel(t, entry.outcome)} · {entry.count}
                    </Pill>
                  </li>
                ))}
            </ul>
          ) : null}

          {report.repeated?.length ? (
            <div className="admin-event-scan-report__repeated">
              <h4>
                <ShieldAlert size={13} aria-hidden />
                {t('admin.eventEditor.security.scanReport.repeatedTitle')}
              </h4>
              <ul>
                {report.repeated.map((item) => (
                  <li key={item.qrFingerprint}>
                    <span className="admin-event-scan-report__repeated-credential">
                      {item.credentialLabel || item.ticketCode || t('admin.eventEditor.security.scanReport.repeatedUnknown')}
                    </span>
                    <span className="admin-event-scan-report__repeated-detail">
                      {t('admin.eventEditor.security.scanReport.repeatedAttempts', {
                        count: item.attempts,
                      })}
                      {item.gates?.length
                        ? ` · ${item.gates.join(', ')}`
                        : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <AdminDataTable
            className="admin-event-scan-report__table"
            emptyMessage={t('admin.eventEditor.security.scanReport.recentEmpty')}
            columns={[
              {
                key: 'scannedAt',
                label: t('admin.eventEditor.security.scanReport.columnWhen'),
                mobile: 'primary',
                render: (row) => dateTimeFormatter.format(new Date(row.scannedAt)),
              },
              {
                key: 'outcome',
                label: t('admin.eventEditor.security.scanReport.columnOutcome'),
                mobile: 'badge',
                render: (row) => (
                  <Pill tone={OUTCOME_TONE[row.outcome] ?? 'neutral'}>
                    {outcomeLabel(t, row.outcome)}
                  </Pill>
                ),
              },
              {
                key: 'credential',
                label: t('admin.eventEditor.security.scanReport.columnCredential'),
                mobile: 'default',
                render: (row) => [row.credentialLabel || row.ticketTypeName, row.ticketCode]
                  .filter(Boolean).join(' · ') || (row.kind === 'registration' ? t('admin.checkin.athlete') : '—'),
              },
              {
                key: 'gate',
                label: t('admin.eventEditor.security.scanReport.columnGate'),
                mobile: 'default',
                render: (row) => row.gate || '—',
              },
              {
                key: 'actorLabel',
                label: t('admin.eventEditor.security.scanReport.columnOperator'),
                mobile: 'default',
                mobileMeta: 'labeled',
                render: (row) => row.actorLabel?.replace(/^[^:\s]+:(?=[^\s]+@)/, '') || '—',
              },
              {
                key: 'evidence',
                label: t('admin.eventEditor.security.scanReport.columnEvidence'),
                mobile: 'default',
                render: (row) => (
                  <Pill tone={row.evidence === 'server' ? 'info' : 'neutral'}>
                    {t(`admin.eventEditor.security.scanReport.evidence.${
                      row.offline && row.evidence === 'operator' ? 'offline' : row.evidence
                    }`)}
                  </Pill>
                ),
              },
              ...(canOfferOverride
                ? [
                    {
                      key: 'action',
                      label: t('admin.eventEditor.security.scanReport.columnAction'),
                      mobile: 'action',
                      render: (row) =>
                        row.ticketId && ACCESS_OVERRIDE_OUTCOMES.has(row.outcome) ? (
                          <Button
                            type="button"
                            variant="secondary"
                            className="btn--small"
                            onClick={() => {
                              setOverrideError('')
                              setOverrideTarget(row)
                            }}
                          >
                            <ShieldPlus size={13} aria-hidden />
                            {t('admin.eventEditor.security.scanReport.accessOverride.action')}
                          </Button>
                        ) : null,
                    },
                  ]
                : []),
            ]}
            rows={(report.recent ?? []).map((row) => ({ ...row }))}
          />
        </>
      ) : null}

      {overrideTarget ? (
        <TicketAccessOverrideDialog
          row={overrideTarget}
          busy={overrideBusy}
          error={overrideError}
          onCancel={() => {
            if (!overrideBusy) setOverrideTarget(null)
          }}
          onConfirm={handleConfirmOverride}
        />
      ) : null}
    </section>
  )
}
