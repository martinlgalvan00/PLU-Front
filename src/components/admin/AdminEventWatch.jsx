import { useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import Button from '../ui/Button.jsx'
import AdminEventSecurityDiagram from './AdminEventSecurityDiagram.jsx'
import { useEventWatch } from '../../hooks/useEventWatch.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatAmounts } from '../../lib/orderTotals.js'
import {
  buildEventWatchAlerts,
  buildEventWatchFeed,
  buildEventWatchMetrics,
  elapsedParts,
  lastWatchUpdate,
  scanReportWindow,
  watchStatus,
} from '../../services/eventWatchAlerts.js'
import { fetchTicketSalesSummary } from '../../services/ticketSalesAnalyticsService.js'
import {
  getEventCommandCenter,
  getEventScanReport,
  listEventIncidents,
  listPendingTicketOrders,
} from '../../services/ticketApi.js'
import '../../styles/pages/admin-event-security.css'
import '../../styles/pages/admin-event-watch.css'

/** Ritmo de cada fuente. La puerta va más seguido; la venta cambia más lento. */
const WATCH_INTERVALS = {
  commandCenter: 15_000,
  scanReport: 30_000,
  incidents: 30_000,
  pending: 45_000,
  sales: 60_000,
}

const TIME_ZONE = 'America/Argentina/Buenos_Aires'
/** Lo recaudado del resumen de ventas va por rango de fechas: el máximo que acepta el servidor. */
const SALES_RANGE_DAYS = 90

/** Motivo corto para leer de un vistazo; si no hay uno propio, el del escáner. */
function outcomeLabel(t, outcome) {
  if (!outcome) return '—'
  for (const key of [`admin.eventWatch.outcome.${outcome}`, `admin.checkin.scanner.outcome.${outcome}`]) {
    const label = t(key)
    if (label !== key) return label
  }
  return outcome
}

function incidentKindLabel(t, kind) {
  const key = `admin.exports.incidentKind.${kind}`
  const label = t(key)
  return label === key ? kind : label
}

const CHAPTER_ACTION = { team: 'team', scans: 'scans', paper: 'paper', live: 'live' }

/**
 * Capítulo "Seguimiento" de un evento: responde "¿cómo viene y hay algo que
 * atender?" en una sola pantalla. Junta lo que ya existe (operativo en vivo,
 * escaneos de la última hora, ventas, transferencias y partes de incidente)
 * y lo resume con reglas puras (`services/eventWatchAlerts.js`).
 *
 * Cada fuente se pide solo si la cuenta puede verla (`canView*`): sin permiso
 * de cobros, el bloque de ventas no aparece y no se pide nada al servidor.
 * Una fuente caída no tumba a las demás: su bloque dice desde cuándo no
 * actualiza. Lectura sola; nunca acredita ni cambia nada.
 */
export default function AdminEventWatch({
  eventSlug,
  canViewDoor = false,
  canViewSales = false,
  canViewIncidents = false,
  onOpenChapter,
  onOpenSection,
  availableSections = [],
  loaders = {},
}) {
  const { t, locale } = useI18n()
  const feedRef = useRef(null)

  const load = {
    commandCenter: loaders.commandCenter ?? getEventCommandCenter,
    scanReport: loaders.scanReport ?? getEventScanReport,
    sales: loaders.sales ?? fetchTicketSalesSummary,
    pending: loaders.pending ?? listPendingTicketOrders,
    incidents: loaders.incidents ?? listEventIncidents,
  }
  const loadRef = useRef(load)
  loadRef.current = load

  // Las funciones viven en un ref: el sondeo no se reinicia en cada render.
  const sourceConfig = useMemo(
    () => ({
      commandCenter: {
        enabled: canViewDoor,
        intervalMs: WATCH_INTERVALS.commandCenter,
        load: () => loadRef.current.commandCenter(eventSlug),
      },
      scanReport: {
        enabled: canViewDoor,
        intervalMs: WATCH_INTERVALS.scanReport,
        load: () => loadRef.current.scanReport(eventSlug, scanReportWindow(Date.now())),
      },
      sales: {
        enabled: canViewSales,
        intervalMs: WATCH_INTERVALS.sales,
        load: () => loadRef.current.sales(eventSlug, { days: SALES_RANGE_DAYS }),
      },
      pending: {
        enabled: canViewSales,
        intervalMs: WATCH_INTERVALS.pending,
        load: () => loadRef.current.pending(),
      },
      incidents: {
        enabled: canViewIncidents,
        intervalMs: WATCH_INTERVALS.incidents,
        load: () => loadRef.current.incidents(eventSlug),
      },
    }),
    [canViewDoor, canViewIncidents, canViewSales, eventSlug],
  )

  const { sources, now, connected, reload } = useEventWatch(sourceConfig, {
    topic: canViewDoor && eventSlug ? `event-checkin:${eventSlug}` : null,
  })

  const snapshot = { now, eventSlug, sources }
  const alerts = buildEventWatchAlerts(snapshot)
  const status = watchStatus(alerts, sources)
  const metrics = buildEventWatchMetrics(snapshot)
  const feed = buildEventWatchFeed(snapshot)
  const updatedAt = lastWatchUpdate(sources)
  const anyLoading = Object.values(sources).some((source) => source.enabled && source.loading)
  const allAnswered = Object.values(sources).every(
    (source) => !source.enabled || source.data || source.error,
  )

  const timeFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone: TIME_ZONE }),
    [locale],
  )
  const formatTime = (value) => (value ? timeFormatter.format(new Date(value)) : '—')
  const sections = new Set(availableSections)

  // Alertas nuevas: se anuncian una vez (no en cada refresco) en una región
  // `polite`, para no interrumpir a quien lee.
  const seenAlertsRef = useRef(null)
  const [announcement, setAnnouncement] = useState('')
  const alertKey = alerts.map((alert) => alert.id).join('|')
  useEffect(() => {
    const ids = alertKey ? alertKey.split('|') : []
    if (seenAlertsRef.current === null) {
      // Primera lectura completa: lo que ya estaba no es "nuevo".
      if (allAnswered) seenAlertsRef.current = new Set(ids)
      return
    }
    const fresh = ids.filter((id) => !seenAlertsRef.current.has(id))
    seenAlertsRef.current = new Set(ids)
    if (fresh.length) {
      const first = alerts.find((alert) => alert.id === fresh[0])
      if (first) setAnnouncement(t('admin.eventWatch.announce', { title: alertTitle(first) }))
    }
    // `alerts` se recalcula en cada render; la clave es lo que importa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alertKey, allAnswered])

  /** `base + 'One'` para uno; para el resto, `base + 'Many'` si existe y si no `base`. */
  function plural(base, total, params = {}) {
    const values = { count: total, ...params }
    if (total === 1) return t(`${base}One`, values)
    const many = `${base}Many`
    const text = t(many, values)
    return text === many ? t(base, values) : text
  }

  function alertTitle(alert) {
    const p = alert.params ?? {}
    switch (alert.kind) {
      case 'offline':
        return t('admin.eventWatch.alert.offlineTitle')
      case 'source_failed':
        return t('admin.eventWatch.alert.sourceFailedTitle', {
          source: t(`admin.eventWatch.sources.${p.source}`),
        })
      case 'station_quiet':
        return plural('admin.eventWatch.alert.stationQuiet', alert.count)
      case 'sync_conflicts':
        return plural('admin.eventWatch.alert.syncConflicts', alert.count)
      case 'paper_rejected':
        return plural('admin.eventWatch.alert.paperRejected', alert.count)
      case 'reject_rate':
        return t('admin.eventWatch.alert.rejectRateTitle', { percent: p.percent })
      case 'incidents_open':
        return plural('admin.eventWatch.alert.incidentsOpen', alert.count)
      case 'pending_transfers':
        return plural('admin.eventWatch.alert.pending', alert.count)
      case 'capacity_full':
        return t('admin.eventWatch.alert.capacityFull')
      case 'capacity_low':
        return t('admin.eventWatch.alert.capacityLow')
      default:
        return alert.kind
    }
  }

  function alertDetail(alert) {
    const p = alert.params ?? {}
    switch (alert.kind) {
      case 'offline':
      case 'source_failed': {
        const lead = alert.kind === 'offline' ? `${t('admin.eventWatch.alert.offlineDetail')} ` : ''
        return `${lead}${
          p.lastOkAt
            ? t('admin.eventWatch.alert.lastOk', { time: formatTime(p.lastOkAt) })
            : t('admin.eventWatch.alert.neverOk')
        }`
      }
      case 'station_quiet':
        return t('admin.eventWatch.alert.stationQuietDetail', {
          names: p.names.slice(0, 3).join(', ') + (p.names.length > 3 ? '…' : ''),
          time: formatTime(p.since),
        })
      case 'sync_conflicts':
        return t('admin.eventWatch.alert.syncConflictsDetail')
      case 'paper_rejected':
        return t('admin.eventWatch.alert.paperRejectedDetail')
      case 'reject_rate':
        return t('admin.eventWatch.alert.rejectRateDetail', {
          count: alert.count,
          attempts: p.attempts,
          reason: outcomeLabel(t, p.reason),
        })
      case 'incidents_open':
        return t('admin.eventWatch.alert.incidentsOpenDetail')
      case 'pending_transfers':
        return `${t(p.tickets === 1 ? 'admin.eventWatch.alert.pendingDetailOne' : 'admin.eventWatch.alert.pendingDetail', {
          tickets: p.tickets,
          time: formatTime(p.oldestAt),
        })}${p.waitingLong ? ` ${t('admin.eventWatch.alert.pendingLong')}` : ''}`
      case 'capacity_full':
      case 'capacity_low':
        return p.items
          .map((item) =>
            item.scope === 'event'
              ? t('admin.eventWatch.alert.capacityEvent', item)
              : t('admin.eventWatch.alert.capacityType', item),
          )
          .join(' · ')
      default:
        return ''
    }
  }

  function goToFeed() {
    const target = feedRef.current
    if (!target) return
    target.scrollIntoView?.({ block: 'start' })
    target.focus({ preventScroll: true })
  }

  /** El botón de cada alerta, o nada si el destino no está disponible para esta cuenta. */
  function alertAction(alert) {
    const action = alert.action ?? {}
    if (action.type === 'retry') {
      return {
        label: t('admin.eventWatch.action.retry'),
        run: () => void reload(action.source === 'all' ? 'all' : action.source),
      }
    }
    if (action.type === 'feed') {
      return { label: t('admin.eventWatch.action.feed'), run: goToFeed }
    }
    if (action.type === 'chapter' && onOpenChapter && CHAPTER_ACTION[action.chapter]) {
      return {
        label: t(`admin.eventWatch.action.${action.chapter}`),
        run: () => onOpenChapter(action.chapter),
      }
    }
    if (action.type === 'section' && onOpenSection && sections.has(action.section)) {
      return {
        label: t(`admin.eventWatch.action.${action.section}`),
        run: () => onOpenSection(action.section),
      }
    }
    return null
  }

  function verdictText() {
    if (status === 'ok') return t('admin.eventWatch.verdict.ok')
    if (status === 'loading') return t('admin.eventWatch.verdict.loading')
    if (status === 'idle') return t('admin.eventWatch.verdict.idle')
    if (status === 'problem') {
      const problemCount = alerts.filter((alert) => alert.severity === 'problem').length
      const problems = plural('admin.eventWatch.verdict.problem', problemCount)
      const others = alerts.length - problemCount
      return others > 0 ? plural('admin.eventWatch.verdict.problemPlus', others, { problems }) : problems
    }
    return plural('admin.eventWatch.verdict.attention', alerts.length)
  }

  function updatedText() {
    const parts = elapsedParts(updatedAt, now)
    if (!parts) return t('admin.eventWatch.updated.never')
    if (parts.unit === 'seconds' && parts.value < 5) return t('admin.eventWatch.updated.justNow')
    return t(`admin.eventWatch.updated.${parts.unit}`, { value: parts.value })
  }

  /** Pie de cada bloque: cargando, caído sin datos o desactualizado con datos. */
  function blockState(id) {
    const source = sources[id]
    if (!source?.enabled) return { hidden: true }
    if (!source.data && source.error) return { failed: true }
    if (!source.data) return { loading: true }
    return { stale: source.error ? source.loadedAt : null }
  }

  function blockStatus(state) {
    if (state.loading) return <p className="admin-event-watch__metric-note">{t('admin.eventWatch.metric.loading')}</p>
    if (state.failed) {
      return (
        <p className="admin-event-watch__metric-note admin-event-watch__metric-note--alert">
          {t('admin.eventWatch.metric.failed')}
        </p>
      )
    }
    if (state.stale) {
      return (
        <p className="admin-event-watch__metric-note admin-event-watch__metric-note--alert">
          {t('admin.eventWatch.metric.staleSince', { time: formatTime(state.stale) })}
        </p>
      )
    }
    return null
  }

  const salesState = blockState('sales')
  const doorState = blockState('commandCenter')
  const rejectState = blockState('scanReport')
  const salesRevenue = metrics.sales
    ? formatAmounts(
        Object.fromEntries(metrics.sales.revenue.map((row) => [row.currency, row.amount])),
        locale,
      )
    : ''
  const salesDays = sources.sales?.data?.rangeDays ?? SALES_RANGE_DAYS
  const numberFormat = new Intl.NumberFormat(locale)
  const n = (value) => numberFormat.format(value ?? 0)

  function feedText(item) {
    const gate = item.gate ? ` ${t('admin.eventWatch.feed.at', { gate: item.gate })}` : ''
    switch (item.kind) {
      case 'rejected':
        return {
          title: `${t('admin.eventWatch.feed.rejected', { reason: outcomeLabel(t, item.outcome) })}${gate}`,
          detail: [item.label, item.code].filter(Boolean).join(' · '),
        }
      case 'sync_rejected':
        return {
          title: `${t('admin.eventWatch.feed.syncRejected', { reason: outcomeLabel(t, item.outcome) })}${gate}`,
          detail: [item.label, item.code].filter(Boolean).join(' · '),
          tone: 'alert',
        }
      case 'incident':
        return {
          title: `${t('admin.eventWatch.feed.incident', { kind: incidentKindLabel(t, item.incidentKind) })}${gate}`,
          detail: [item.note, item.reportedBy].filter(Boolean).join(' · '),
          tag: t(item.open ? 'admin.eventWatch.feed.incidentOpen' : 'admin.eventWatch.feed.incidentResolved'),
          tone: item.open ? 'alert' : undefined,
        }
      case 'station_quiet':
        return {
          title: `${t('admin.eventWatch.feed.stationQuiet', { name: item.name })}${gate}`,
          detail: t('admin.eventWatch.feed.stationQuietDetail', { time: formatTime(item.lastScanAt) }),
        }
      case 'pending_order':
        return {
          title: t('admin.eventWatch.feed.pendingOrder'),
          detail: plural(
            item.reference ? 'admin.eventWatch.feed.pendingOrderDetail' : 'admin.eventWatch.feed.pendingOrderDetailNoRef',
            item.tickets,
            { reference: item.reference },
          ),
        }
      default:
        return { title: item.kind, detail: '' }
    }
  }

  const blind = [
    canViewDoor ? 'queue' : null,
    canViewDoor ? 'exits' : null,
    'serverErrors',
    canViewIncidents ? 'incidents' : null,
    canViewDoor ? 'paper' : null,
    canViewSales ? null : 'noSales',
    canViewDoor ? null : 'noDoor',
    canViewIncidents ? null : 'noIncidents',
  ].filter(Boolean)

  return (
    <section
      className={`admin-event-security admin-event-watch admin-event-watch--${status}`}
      aria-labelledby="admin-event-watch-title"
    >
      <header className="admin-event-watch__head">
        <span className="admin-event-watch__signal" aria-hidden />
        <div className="admin-event-watch__head-copy">
          <p className="admin-event-watch__eyebrow">{t('admin.eventWatch.eyebrow')}</p>
          <h3 id="admin-event-watch-title">{verdictText()}</h3>
          <p className="admin-event-watch__updated">
            <span>{updatedText()}</span>
            <span aria-hidden> · </span>
            <span>
              {t(connected ? 'admin.eventWatch.updated.live' : 'admin.eventWatch.updated.polling')}
            </span>
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="btn--small admin-event-watch__refresh"
          aria-busy={anyLoading || undefined}
          onClick={() => void reload('all')}
        >
          <RefreshCw size={14} aria-hidden />
          {t('admin.eventWatch.refresh')}
        </Button>
      </header>

      <p className="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>

      {alerts.length ? (
        <ul className="admin-event-watch__alerts" aria-label={t('admin.eventWatch.alertsLabel')}>
          {alerts.map((alert) => {
            const action = alertAction(alert)
            return (
              <li
                key={alert.id}
                className={`admin-event-watch__alert admin-event-watch__alert--${alert.severity}`}
              >
                <span className="admin-event-watch__severity">
                  <span className="admin-event-watch__dot" aria-hidden />
                  {t(`admin.eventWatch.severity.${alert.severity}`)}
                </span>
                <div className="admin-event-watch__alert-copy">
                  <strong>{alertTitle(alert)}</strong>
                  <p>{alertDetail(alert)}</p>
                </div>
                {action ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="btn--small admin-event-watch__alert-action"
                    onClick={action.run}
                  >
                    {action.label}
                  </Button>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : status === 'ok' ? (
        <div className="admin-event-watch__clear">
          <strong>{t('admin.eventWatch.clear')}</strong>
          <p>{t('admin.eventWatch.clearLead')}</p>
        </div>
      ) : null}

      <AdminEventSecurityDiagram
        metrics={metrics}
        canViewDoor={canViewDoor}
        canViewSales={canViewSales}
        locale={locale}
        onOpenChapter={onOpenChapter}
      />

      <dl className="admin-event-watch__metrics" aria-label={t('admin.eventWatch.metricsLabel')}>
        {!salesState.hidden ? (
          <div className="admin-event-watch__metric">
            <dt>{t('admin.eventWatch.metric.salesLabel')}</dt>
            {metrics.sales ? (
              <>
                <dd className="admin-event-watch__metric-value">
                  {n(metrics.sales.sold)}
                  <small>
                    {metrics.sales.eventLimit !== null
                      ? t('admin.eventWatch.metric.salesOf', { limit: n(metrics.sales.eventLimit) })
                      : t('admin.eventWatch.metric.salesNoLimit')}
                  </small>
                </dd>
                <dd>
                  {salesRevenue
                    ? t('admin.eventWatch.metric.salesRevenue', { amount: salesRevenue, days: salesDays })
                    : t('admin.eventWatch.metric.salesRevenueNone', { days: salesDays })}
                </dd>
                <dd>
                  {t(
                    metrics.sales.soldToday === 1
                      ? 'admin.eventWatch.metric.salesTodayOne'
                      : 'admin.eventWatch.metric.salesToday',
                    { count: n(metrics.sales.soldToday) },
                  )}
                  {metrics.sales.pending
                    ? ` · ${t('admin.eventWatch.metric.salesPending', { count: n(metrics.sales.pending) })}`
                    : ''}
                </dd>
              </>
            ) : null}
            {blockStatus(salesState)}
          </div>
        ) : null}

        {!doorState.hidden ? (
          <div className="admin-event-watch__metric">
            <dt>{t('admin.eventWatch.metric.doorLabel')}</dt>
            {metrics.door ? (
              <>
                <dd className="admin-event-watch__metric-value">{n(metrics.door.inToday)}</dd>
                <dd>
                  {t('admin.eventWatch.metric.doorSplit', {
                    spectators: n(metrics.door.spectators),
                    competitors: n(metrics.door.competitors),
                  })}
                </dd>
                <dd>
                  {t('admin.eventWatch.metric.doorRate', {
                    lastMinute: n(metrics.door.lastMinute),
                    perMinute: n(metrics.door.perMinute),
                  })}
                </dd>
              </>
            ) : null}
            {blockStatus(doorState)}
          </div>
        ) : null}

        {!rejectState.hidden ? (
          <div className="admin-event-watch__metric">
            <dt>{t('admin.eventWatch.metric.rejectsLabel')}</dt>
            {metrics.rejections ? (
              <>
                <dd className="admin-event-watch__metric-value">
                  {n(metrics.rejections.rejected)}
                  <small>{t('admin.eventWatch.metric.rejectsOf', { total: n(metrics.rejections.total) })}</small>
                </dd>
                <dd>
                  {metrics.rejections.topReasons.length
                    ? metrics.rejections.topReasons
                        .map((reason) => `${outcomeLabel(t, reason.outcome)} ${n(reason.count)}`)
                        .join(' · ')
                    : t('admin.eventWatch.metric.rejectsNone')}
                </dd>
              </>
            ) : null}
            {blockStatus(rejectState)}
          </div>
        ) : null}

        {!doorState.hidden ? (
          <div className="admin-event-watch__metric">
            <dt>{t('admin.eventWatch.metric.teamLabel')}</dt>
            {metrics.team ? (
              <>
                <dd className="admin-event-watch__metric-value">
                  {n(metrics.team.active)}
                  <small>
                    {metrics.team.total
                      ? t('admin.eventWatch.metric.teamOf', { total: n(metrics.team.total) })
                      : t('admin.eventWatch.metric.teamNone')}
                  </small>
                </dd>
                {metrics.team.quiet ? (
                  <dd>{plural('admin.eventWatch.metric.teamQuiet', metrics.team.quiet, { count: n(metrics.team.quiet) })}</dd>
                ) : null}
                {metrics.team.offlineToday ? (
                  <dd>
                    {plural('admin.eventWatch.metric.teamOffline', metrics.team.offlineToday, {
                      count: n(metrics.team.offlineToday),
                    })}
                  </dd>
                ) : null}
              </>
            ) : null}
            {blockStatus(doorState)}
          </div>
        ) : null}
      </dl>

      <div className="admin-event-watch__columns">
        <section
          ref={feedRef}
          tabIndex={-1}
          className="admin-event-watch__feed"
          aria-labelledby="admin-event-watch-feed-title"
        >
          <h4 id="admin-event-watch-feed-title">{t('admin.eventWatch.feed.title')}</h4>
          <p className="admin-event-watch__note">{t('admin.eventWatch.feed.lead')}</p>
          {feed.length ? (
            <ol>
              {feed.map((item) => {
                const text = feedText(item)
                return (
                  <li key={item.id} data-tone={text.tone}>
                    <time dateTime={new Date(item.at).toISOString()}>{formatTime(item.at)}</time>
                    <div>
                      <p className="admin-event-watch__feed-title">
                        {text.title}
                        {text.tag ? <em>{text.tag}</em> : null}
                      </p>
                      {text.detail ? <p className="admin-event-watch__feed-detail">{text.detail}</p> : null}
                    </div>
                  </li>
                )
              })}
            </ol>
          ) : (
            <p className="admin-event-watch__empty">
              {t(status === 'loading' ? 'admin.eventWatch.metric.loading' : 'admin.eventWatch.feed.empty')}
            </p>
          )}
        </section>

        <aside className="admin-event-watch__blind" aria-labelledby="admin-event-watch-blind-title">
          <h4 id="admin-event-watch-blind-title">{t('admin.eventWatch.blind.title')}</h4>
          <p className="admin-event-watch__note">{t('admin.eventWatch.blind.lead')}</p>
          <ul>
            {blind.map((key) => (
              <li key={key}>{t(`admin.eventWatch.blind.${key}`)}</li>
            ))}
          </ul>
        </aside>
      </div>
    </section>
  )
}
