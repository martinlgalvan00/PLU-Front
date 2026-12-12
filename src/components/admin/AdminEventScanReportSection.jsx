import { useEffect, useState } from 'react'
import { AlertTriangle, ScanSearch, Search, ShieldAlert, ShieldPlus } from 'lucide-react'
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

// "ready" es una lectura de la mesa todavía sin confirmar: ni ingreso ni
// rechazo. Contarla como admitida duplicaba cada ingreso por la mesa.
const ADMITTED_OUTCOMES = new Set(['checked_in'])
const NOT_REJECTED_OUTCOMES = new Set(['checked_in', 'ready'])

function percent(part, total) {
  return total > 0 ? Math.round((part / total) * 100) : 0
}

const ROW_FILTERS = [
  ['all', () => true],
  ['rejected', (row) => !NOT_REJECTED_OUTCOMES.has(row.outcome)],
  ['admitted', (row) => ADMITTED_OUTCOMES.has(row.outcome)],
  ['offline', (row) => Boolean(row.offline)],
]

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
  // Cuándo llegó la foto que se ve: el informe no se actualiza solo.
  const [loadedAt, setLoadedAt] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [range, setRange] = useState(null)
  const [rangeError, setRangeError] = useState(false)
  const [rowFilter, setRowFilter] = useState('all')
  const [rowSearch, setRowSearch] = useState('')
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
        if (active) {
          setReport(data)
          setLoadedAt(Date.now())
        }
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

  const timeFormatter = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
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
  const outcomes = summary?.byOutcome ?? []
  // El % de rechazo es sobre lo que se decidió (ingresos + rechazos): el total
  // incluye las vistas previas de la mesa ('ready'), que no son ni una cosa ni
  // la otra, y bajaban el porcentaje cuando la mesa del panel escaneaba.
  const decided = (summary?.admitted ?? 0) + (summary?.rejected ?? 0)
  const topRejection = outcomes
    .filter((entry) => !NOT_REJECTED_OUTCOMES.has(entry.outcome))
    .sort((a, b) => b.count - a.count)[0]
  const byGate = report?.byGate ?? []
  const gateTotal = byGate.reduce((sum, entry) => sum + entry.count, 0)
  const byHour = report?.byHour ?? []
  const hourPeak = byHour.reduce((best, entry) => (entry.count > (best?.count ?? 0) ? entry : best), null)
  const hourMax = Math.max(1, ...byHour.map((entry) => entry.count))
  const hourFormatter = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Argentina/Buenos_Aires',
  })
  const recent = report?.recent ?? []
  const needle = rowSearch.trim().toLowerCase()
  const visibleRows = recent
    .filter((row) => ROW_FILTERS.find(([id]) => id === rowFilter)[1](row))
    .filter(
      (row) =>
        !needle ||
        // También por quién escaneó: "¿qué hizo Pedro en la puerta 2?".
        [row.ticketCode, row.credentialLabel, row.ticketTypeName, row.gate, row.actorLabel]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(needle)),
    )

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
        <div className="admin-command-center__live" role="status">
          {loadedAt ? (
            <Pill tone="neutral">
              {t('admin.eventEditor.security.scanReport.updatedAt', {
                time: timeFormatter.format(new Date(loadedAt)),
              })}
            </Pill>
          ) : null}
          <Button type="button" variant="outline" className="btn--small" disabled={loading}
            onClick={() => setReloadKey((current) => current + 1)}>
            {t('admin.eventEditor.security.scanReport.refresh')}
          </Button>
        </div>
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

          <div className="admin-event-scan-report__analysis">
            <section className="admin-event-scan-report__distribution">
              <h4>{t('admin.eventEditor.security.scanReport.distributionTitle')}</h4>
              <div className="admin-event-scan-report__stack" aria-hidden>
                {outcomes.map((entry) => (
                  <span
                    key={entry.outcome}
                    data-tone={OUTCOME_TONE[entry.outcome] ?? 'neutral'}
                    style={{ flexGrow: entry.count }}
                    title={`${outcomeLabel(t, entry.outcome)} · ${entry.count}`}
                  />
                ))}
              </div>
              <ul className="admin-event-scan-report__outcomes">
                {outcomes.map((entry) => (
                  <li key={entry.outcome} data-tone={OUTCOME_TONE[entry.outcome] ?? 'neutral'}>
                    <span>{outcomeLabel(t, entry.outcome)}</span>
                    <strong>{entry.count}</strong>
                  </li>
                ))}
              </ul>
              <p className="admin-event-scan-report__insight">
                {topRejection
                  ? `${t('admin.eventEditor.security.scanReport.rejectionRate', {
                      percent: percent(summary.rejected, decided),
                    })} · ${t('admin.eventEditor.security.scanReport.topReason', {
                      reason: outcomeLabel(t, topRejection.outcome),
                      count: topRejection.count,
                    })}`
                  : t('admin.eventEditor.security.scanReport.noRejections')}
              </p>
            </section>

            {byGate.length ? (
              <section className="admin-command-center__gates">
                <h4>{t('admin.eventEditor.security.scanReport.gatesTitle')}</h4>
                <ul>
                  {byGate.map((entry) => (
                    <li key={entry.gate} style={{ '--share': percent(entry.count, gateTotal) / 100 }}>
                      <span>{entry.gate}</span>
                      <strong>{entry.count}</strong>
                      <i aria-hidden />
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {byHour.length > 1 ? (
              <figure
                className={`admin-command-center__rate admin-event-scan-report__hours${
                  byHour.length <= 12 ? ' admin-event-scan-report__hours--cells' : ''
                }`}
              >
                <figcaption>
                  <span>{t('admin.eventEditor.security.scanReport.hoursTitle')}</span>
                  {hourPeak ? (
                    <em>
                      {t('admin.eventEditor.security.scanReport.peakHour', {
                        time: hourFormatter.format(new Date(hourPeak.hour)),
                        count: hourPeak.count,
                      })}
                    </em>
                  ) : null}
                </figcaption>
                <div className="admin-command-center__chart" aria-hidden>
                  <div className="admin-command-center__bars">
                    {byHour.map((entry) => (
                      <span
                        key={entry.hour}
                        style={{ '--bar': entry.count / hourMax }}
                        data-peak={entry === hourPeak || undefined}
                        title={
                          // `admitted`/`rejected` llegan con 20280128150000.
                          Number.isFinite(entry.admitted)
                            ? `${hourFormatter.format(new Date(entry.hour))} · ${t(
                                'admin.eventEditor.security.scanReport.hourSplit',
                                { admitted: entry.admitted, rejected: entry.rejected },
                              )}`
                            : `${hourFormatter.format(new Date(entry.hour))} · ${entry.count}`
                        }
                      />
                    ))}
                  </div>
                </div>
                <div className="admin-command-center__axis" aria-hidden>
                  {byHour.length <= 12
                    ? byHour.map((entry) => (
                        <span key={entry.hour}>{hourFormatter.format(new Date(entry.hour))}</span>
                      ))
                    : [byHour[0], byHour[Math.floor(byHour.length / 2)], byHour[byHour.length - 1]].map(
                        (entry) => <span key={entry.hour}>{hourFormatter.format(new Date(entry.hour))}</span>,
                      )}
                </div>
              </figure>
            ) : null}
          </div>

          {report.repeated?.length ? (
            <div className="admin-event-scan-report__repeated">
              <h4>
                <ShieldAlert size={14} aria-hidden />
                {t('admin.eventEditor.security.scanReport.repeatedTitle')}
              </h4>
              <p>{t('admin.eventEditor.security.scanReport.repeatedLead')}</p>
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

          <div className="admin-event-scan-report__tools">
            <h4>{t('admin.eventEditor.security.scanReport.tableTitle', { count: recent.length })}</h4>
            <div
              className="admin-event-scan-report__chips"
              role="group"
              aria-label={t('admin.eventEditor.security.scanReport.filterLabel')}
            >
              {ROW_FILTERS.map(([id, test]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={rowFilter === id}
                  className={rowFilter === id ? 'is-active' : undefined}
                  onClick={() => setRowFilter(id)}
                >
                  {t(`admin.eventEditor.security.scanReport.filter${id[0].toUpperCase()}${id.slice(1)}`)}
                  <span>{recent.filter(test).length}</span>
                </button>
              ))}
            </div>
            <label className="admin-event-scan-report__search">
              <Search size={15} aria-hidden />
              <input
                type="search"
                value={rowSearch}
                autoComplete="off"
                aria-label={t('admin.eventEditor.security.scanReport.searchLabel')}
                placeholder={t('admin.eventEditor.security.scanReport.searchPlaceholder')}
                onChange={(event) => setRowSearch(event.target.value)}
              />
            </label>
          </div>

          <AdminDataTable
            className="admin-event-scan-report__table"
            emptyMessage={t(
              recent.length
                ? 'admin.eventEditor.security.scanReport.noMatches'
                : 'admin.eventEditor.security.scanReport.recentEmpty',
            )}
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
            rows={visibleRows.map((row) => ({ ...row }))}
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
