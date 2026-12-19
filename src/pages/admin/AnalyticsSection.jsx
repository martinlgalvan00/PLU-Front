import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  CircleAlert,
  ClipboardList,
  Flame,
  LogIn,
  Minus,
  MousePointerClick,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  TrendingDown,
  TrendingUp,
  UserSearch,
  Users,
} from 'lucide-react'
import AdminPageHeader from '../../components/admin/AdminPageHeader.jsx'
import AnalyticsCalendarHeatmap from '../../components/admin/AnalyticsCalendarHeatmap.jsx'
import AnalyticsEventPanel from '../../components/admin/AnalyticsEventPanel.jsx'
import PublishedMeetCompetition from '../../components/admin/PublishedMeetCompetition.jsx'
import AnalyticsStatTile from '../../components/admin/AnalyticsStatTile.jsx'
import AnalyticsTrafficChart from '../../components/admin/AnalyticsTrafficChart.jsx'
import DetailTabs from '../../components/admin/DetailTabs.jsx'
import LivePresenceBar from '../../components/admin/LivePresenceBar.jsx'
import AnimatedNumber from '../../motion/AnimatedNumber.tsx'
import ErrorState from '../../components/ui/ErrorState.jsx'
import LoadingState from '../../components/ui/LoadingState.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { buildAnalyticsInsights } from '../../lib/analyticsInsights.js'
import { hasFormActivity, readIncompleteForms } from '../../lib/incompleteForms.js'
import { formatAnalyticsPath } from '../../lib/analyticsPathLabels.js'
import { findDayExtremes } from '../../lib/analyticsCalendar.js'
import { formatDayMonth, tidyPersonName } from '../../lib/format.js'
import { adminResourceKey } from '../../lib/adminResources.js'
import { fetchResource, peekResource } from '../../lib/resourceCache.js'
import {
  fetchAnalyticsElements,
  fetchAnalyticsFlows,
  fetchAnalyticsHeatmap,
  fetchAnalyticsReport,
  fetchAthleteJourney,
  withFunnelRates,
} from '../../services/analyticsReportService.js'
import { getPaymentFailureReasons } from '../../services/paymentService.js'

/**
 * AnalyticsSection — PLU ARG
 *
 * Informe de uso del sitio: cuanta gente entra, por donde navega, donde clickea
 * y donde abandona el embudo de afiliacion.
 *
 * Es la contracara de `AuditSection`. Aquella responde "que hizo el sistema"
 * (cobros, activaciones, credenciales) y es la evidencia ante un reclamo; esta
 * responde "que hizo la gente" y orienta decisiones de producto. Viven en
 * secciones distintas porque mezclarlas volveria ilegibles a las dos.
 *
 * Solo lectura y agregado: el detalle crudo tiene identidad vinculada al
 * atleta y no baja al navegador.
 */

const RANGES = [7, 30, 90]
const HEATMAP_GRID = 40
const TABS = {
  overview: 'overview',
  pages: 'pages',
  usage: 'usage',
  athlete: 'athlete',
  event: 'event',
}

/**
 * Un mapa de calor que mezcla mobile y desktop promedia dos documentos de alto
 * distinto: el mismo 0.5 vertical cae en secciones diferentes. Poder separarlos
 * es lo que hace el mapa accionable en vez de solo vistoso.
 */
const HEATMAP_DEVICES = ['', 'desktop', 'mobile', 'tablet']

/**
 * Etiquetas de los pasos del embudo. El backend devuelve el nombre tecnico del
 * evento (`payment_approved`); si algun dia emite uno que todavia no se tradujo,
 * `translate` devolveria la clave completa como texto. Por eso el fallback es
 * explicito y muestra el nombre crudo, que al menos es legible.
 */
const FUNNEL_LABELS = {
  landing_view: 'admin.analytics.funnelSteps.landingView',
  membership_view: 'admin.analytics.funnelSteps.membershipView',
  membership_checkout_opened: 'admin.analytics.funnelSteps.checkoutOpened',
  // Calificados por flujo: el `payment_submitted` a secas lo emiten tambien
  // inscripcion y entradas, y mezclarlos rompia la cadena del embudo.
  membership_payment_submitted: 'admin.analytics.funnelSteps.paymentSubmitted',
  membership_payment_approved: 'admin.analytics.funnelSteps.paymentApproved',
}

function funnelLabel(stepName, t) {
  const key = FUNNEL_LABELS[stepName]
  if (!key) return stepName
  const label = t(key)
  return label === key ? stepName : label
}

function percent(value, locale) {
  if (value === null || value === undefined) return '—'
  return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    style: 'percent',
    maximumFractionDigits: 1,
  }).format(value)
}

function numberLocale(locale) {
  return locale === 'en' ? 'en-US' : 'es-AR'
}

function count(value, locale) {
  return new Intl.NumberFormat(numberLocale(locale)).format(Number(value ?? 0))
}

function currentRange(days) {
  const now = Date.now()
  return {
    from: new Date(now - days * 24 * 60 * 60 * 1000).toISOString(),
    to: new Date(now).toISOString(),
  }
}

/** Un bloque opcional no debería tumbar el informe entero. */
async function fetchOptional(promise, fallback) {
  try {
    return await promise
  } catch {
    return fallback
  }
}

/**
 * Cuánto vive el informe en memoria antes de volver a pedirse solo. Mientras
 * tanto, volver a la sección o al mismo período lo muestra al instante; pasado
 * este tiempo se muestra igual y se actualiza detrás.
 */
const REPORT_MAX_AGE_MS = 60_000

/** Un pedido para el informe y otro (si el rol los ve) para los rechazos de pago. */
async function loadReport(days, canViewPaymentFailures) {
  const [report, failureReasons] = await Promise.all([
    fetchAnalyticsReport({ days, limit: 25 }),
    canViewPaymentFailures
      ? fetchOptional(getPaymentFailureReasons(currentRange(days)), [])
      : Promise.resolve([]),
  ])
  return { ...report, failureReasons }
}

function hasAccessMetrics(access) {
  if (!access) return false
  return (
    Number(access.succeeded?.events ?? 0) > 0 ||
    Number(access.failed?.events ?? 0) > 0 ||
    Number(access.accountsCreated ?? 0) > 0 ||
    (access.failureReasons?.length ?? 0) > 0
  )
}

function translateAccessReason(reason, t) {
  const key = `admin.analytics.access.reasons.${reason}`
  const label = t(key)
  return label === key ? String(reason ?? '').replace(/_/g, ' ') : label
}

const FAILURE_SEVERITY_TONE = { blocker: 'danger', degraded: 'warning', expected: 'neutral' }

/** `null` sin base de comparación (período anterior en cero o sin dato). */
function percentChange(current, previous) {
  const prev = Number(previous ?? 0)
  if (!(prev > 0)) return null
  return (Number(current ?? 0) - prev) / prev
}

function percentChangeLabel(value, locale) {
  if (value === null) return null
  return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    style: 'percent',
    maximumFractionDigits: 1,
    signDisplay: 'exceptZero',
  }).format(value)
}

/** Variación contra el período anterior, al lado del número absoluto. */
function MetricDelta({ current, previous, locale, t }) {
  const change = percentChange(current, previous)
  if (change === null) return null
  const label = percentChangeLabel(change, locale)
  const direction = change > 0 ? 'up' : change < 0 ? 'down' : 'flat'
  // La dirección va en un ícono y en el signo del número, no solo en un color.
  const DirectionIcon = direction === 'up' ? ArrowUpRight : direction === 'down' ? ArrowDownRight : Minus
  const absolute = Number(current ?? 0) - Number(previous ?? 0)
  const absoluteLabel = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    signDisplay: 'exceptZero',
    maximumFractionDigits: 0,
  }).format(absolute)
  const previousLabel = count(previous, locale)
  const currentLabel = count(current, locale)

  return (
    <span className="admin-analytics__stat-delta-wrap">
      <span
        className={`admin-analytics__stat-delta admin-analytics__stat-delta--${direction}`}
        title={t('admin.analytics.metricsDeltaDetail', {
          previous: previousLabel,
          current: currentLabel,
        })}
        aria-label={t('admin.analytics.metricsDeltaAriaRich', {
          value: label,
          absolute: absoluteLabel,
          previous: previousLabel,
          current: currentLabel,
        })}
      >
        <DirectionIcon size={11} aria-hidden />
        {label}
        <span className="admin-analytics__stat-delta-abs"> ({absoluteLabel})</span>
      </span>
    </span>
  )
}

function metricDeltaNode(current, previous, locale, t) {
  if (percentChange(current, previous) === null) return null
  return <MetricDelta current={current} previous={previous} locale={locale} t={t} />
}

function RelativeBarList({ items, getKey, getLabel, getWeight, renderValue, mono = false }) {
  if (!items?.length) return null
  const max = Math.max(...items.map((item) => Number(getWeight(item) ?? 0)), 1)

  return (
    <ul className="admin-analytics__bar-list">
      {items.map((item) => {
        const weight = Number(getWeight(item) ?? 0)
        return (
          <li key={getKey(item)}>
            <div className="admin-analytics__bar-list-head">
              <span
                className={`admin-analytics__bar-list-label${mono ? ' admin-analytics__bar-list-label--mono' : ''}`}
              >
                {getLabel(item)}
              </span>
              <strong className="admin-analytics__bar-list-value">{renderValue(item)}</strong>
            </div>
            <div className="admin-analytics__bar-list-track" aria-hidden>
              <span
                className="admin-analytics__bar-list-fill"
                style={{ '--bar-fill': weight / max }}
              />
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * Una sola línea de aclaración bajo las cifras: cómo leer el tiempo de
 * atención. Antes repetía sesiones, tiempo e interacciones, que ya están en las
 * cifras de arriba.
 */
function PulseFootnote({ overview, t }) {
  const hasActiveTime = Boolean(overview?.avgActiveSeconds)

  return (
    <p className="admin-analytics__summary">
      {hasActiveTime
        ? t('admin.analytics.summaryFootnoteActiveTime', {
            duration: duration(overview?.avgDurationSeconds),
          })
        : t('admin.analytics.summaryFootnoteNoActiveTime')}
    </p>
  )
}

/** Traduce un titular calculado (`analyticsInsights.js`) a etiqueta, cifra y detalle. */
function describeInsight(insight, { locale, t }) {
  const base = 'admin.analytics.insights'

  switch (insight.id) {
    case 'settled':
      return {
        label: t(`${base}.settled.label`),
        value: count(insight.approved, locale),
        detail: t(`${base}.settled.detail`, {
          transfer: count(insight.transfer, locale),
          online: count(insight.online, locale),
          cash: count(insight.cash, locale),
        }),
      }
    case 'conversion':
      return {
        label: t(`${base}.conversion.label`),
        value: percent(insight.rate, locale),
        detail: t(`${base}.conversion.detail`, {
          completed: count(insight.completed, locale),
          entered: count(insight.entered, locale),
        }),
      }
    case 'leak':
      return {
        label: t(`${base}.leak.label`),
        value: t(`${base}.leak.value`, { rate: percent(insight.lossRate, locale) }),
        detail: t(`${base}.leak.detail`, {
          lost: count(insight.lost, locale),
          from: funnelLabel(insight.from, t),
          to: funnelLabel(insight.to, t),
        }),
      }
    case 'bestDay':
      return {
        label: t(`${base}.bestDay.label`),
        value: formatDayMonth(insight.day, locale),
        detail: insight.ratio
          ? t(`${base}.bestDay.detailRatio`, {
              visitors: count(insight.visitors, locale),
              ratio: new Intl.NumberFormat(numberLocale(locale), {
                maximumFractionDigits: 1,
              }).format(insight.ratio),
            })
          : t(`${base}.bestDay.detail`, { visitors: count(insight.visitors, locale) }),
      }
    case 'rhythm':
      return {
        label: t(`${base}.rhythm.label`),
        value: t(`${base}.rhythm.${insight.leader === 'weekdays' ? 'weekdays' : 'weekend'}`),
        detail: t(`${base}.rhythm.detail`, {
          gap: percent(insight.gap, locale),
          other: t(
            `${base}.rhythm.${insight.leader === 'weekdays' ? 'otherWeekend' : 'otherWeekdays'}`,
          ),
        }),
      }
    case 'topPage':
      return {
        label: t(`${base}.topPage.label`),
        value: formatAnalyticsPath(insight.path, t).label,
        detail: t(`${base}.topPage.detail`, { share: percent(insight.share, locale) }),
      }
    default:
      return null
  }
}

/**
 * Lo que se destaca del período, en cifras grandes: una lectura de hasta cinco
 * titulares antes de entrar al detalle. Salen de los mismos datos que el resto
 * del informe, así que no hay nada que no se pueda verificar más abajo.
 */
function AnalyticsHighlights({ insights, locale, t }) {
  const items = insights.map((insight) => ({ insight, ...describeInsight(insight, { locale, t }) }))
  if (items.length === 0) return null

  return (
    <section className="admin-analytics__highlights" aria-labelledby="analytics-highlights">
      <h3 id="analytics-highlights" className="admin-analytics__highlights-title">
        {t('admin.analytics.insights.title')}
      </h3>
      <div className="admin-analytics__highlights-list">
        <ul>
          <li className="admin-analytics__highlight is-lead">
            <p className="admin-analytics__highlight-value">{items[0].value}</p>
            <div className="admin-analytics__highlight-copy">
              <p className="admin-analytics__highlight-label">{items[0].label}</p>
              <p className="admin-analytics__highlight-detail">{items[0].detail}</p>
            </div>
          </li>
        </ul>
        {items.length > 1 ? (
          <ul>
            {items.slice(1).map((item) => (
              <li key={item.insight.id} className="admin-analytics__highlight">
                <p className="admin-analytics__highlight-label">{item.label}</p>
                <p className="admin-analytics__highlight-value">{item.value}</p>
                <p className="admin-analytics__highlight-detail">{item.detail}</p>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  )
}

function formLine(flow, locale, t) {
  const lines = []
  if (flow.viewed === 0 && flow.opened === 0) {
    return [t('admin.analytics.forms.idle')]
  }
  if (!flow.viewsTracked) {
    lines.push(t('admin.analytics.forms.viewsPending'))
  } else if (flow.incomplete === 1) {
    lines.push(t('admin.analytics.forms.incompleteOne'))
  } else if (flow.incomplete > 1) {
    lines.push(t('admin.analytics.forms.incomplete', { count: count(flow.incomplete, locale) }))
  }

  if (flow.unpaid === 1) {
    lines.push(t('admin.analytics.forms.unpaidOne'))
  } else if (flow.unpaid > 1) {
    lines.push(t('admin.analytics.forms.unpaid', { count: count(flow.unpaid, locale) }))
  }

  if (lines.length === 0) lines.push(t('admin.analytics.forms.settled'))
  return lines
}

/**
 * Formularios y checkouts, separados de las listas de cobro. No nombra a
 * nadie: el informe llega agregado.
 */
function AnalyticsForms({ flows, locale, t }) {
  return (
    <section className="admin-analytics__block" aria-labelledby="analytics-forms">
      <AnalyticsBlockHead
        id="analytics-forms"
        icon={ClipboardList}
        title={t('admin.analytics.forms.title')}
        subtitle={t('admin.analytics.forms.lead')}
      />
      {!hasFormActivity(flows) ? (
        <p className="admin-analytics__empty">{t('admin.analytics.forms.empty')}</p>
      ) : (
        <ul className="admin-analytics__forms">
          {flows.map((flow) => (
            <li key={flow.id}>
              <p className="admin-analytics__forms-name">{t(`admin.analytics.forms.flow.${flow.id}`)}</p>
              {formLine(flow, locale, t).map((line) => (
                <p key={line} className="admin-analytics__forms-line">
                  {line}
                </p>
              ))}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function AnalyticsBlockHead({ id, icon: Icon, title, subtitle }) {
  return (
    <header className="admin-analytics__block-head">
      <h3 id={id}>
        <Icon size={16} aria-hidden /> {title}
      </h3>
      {subtitle ? <p className="admin-analytics__block-subtitle">{subtitle}</p> : null}
    </header>
  )
}

function PageRankingList({ pages, locale, t, selectedPath, onSelect }) {
  if (!pages?.length) {
    return <p className="admin-analytics__empty">{t('admin.analytics.pagesEmpty')}</p>
  }

  const maxPageviews = Math.max(...pages.map((page) => Number(page.pageviews ?? 0)), 1)

  return (
    <ol className="admin-analytics__page-ranking">
      {pages.map((page, index) => {
        const pathMeta = formatAnalyticsPath(page.path, t)
        const isSelected = page.path === selectedPath
        return (
          <li key={page.path}>
            <button
              type="button"
              className={`admin-analytics__page-rank${isSelected ? ' is-selected' : ''}`}
              onClick={() => onSelect(page.path)}
              aria-pressed={isSelected}
            >
              <span className="admin-analytics__page-rank-index" aria-hidden>
                {index + 1}
              </span>
              <span className="admin-analytics__page-rank-body">
                <span className="admin-analytics__page-rank-head">
                  <strong>{pathMeta.label}</strong>
                  {!pathMeta.mono ? (
                    <code className="admin-analytics__page-rank-path">{page.path}</code>
                  ) : null}
                </span>
                <span className="admin-analytics__page-rank-metrics">
                  <span>
                    {count(page.visitors, locale)} {t('admin.analytics.columns.visitors')}
                  </span>
                  <span>
                    {count(page.clicks, locale)} {t('admin.analytics.columns.clicks')}
                  </span>
                </span>
                <span className="admin-analytics__page-rank-track" aria-hidden>
                  <span
                    className="admin-analytics__page-rank-fill"
                    style={{ '--bar-fill': Number(page.pageviews ?? 0) / maxPageviews }}
                  />
                </span>
              </span>
              <span className="admin-analytics__page-rank-views">
                <strong>{count(page.pageviews, locale)}</strong>
                <small>{t('admin.analytics.columns.pageviews')}</small>
              </span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}

function duration(seconds) {
  const total = Number(seconds ?? 0)
  if (total <= 0) return '0s'
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return minutes > 0 ? `${minutes}m ${rest}s` : `${rest}s`
}

/**
 * Mapa de calor en SVG. Solo se dibujan las celdas con clicks —la grilla es de
 * 40x40, y pintar las 1600 siempre agregaria ~1500 nodos vacios al DOM.
 *
 * La intensidad se reparte por raiz cuadrada y no de forma lineal: un solo
 * punto muy caliente aplanaba todo el resto contra el fondo y el mapa dejaba de
 * mostrar los focos secundarios.
 *
 * La caja toma la proporcion real del documento (`aspectRatio` = alto/ancho,
 * mediana de los clicks del periodo). Antes se dibujaba una grilla cuadrada con
 * `preserveAspectRatio="none"`: como las coordenadas se normalizan sobre un
 * documento que suele medir cuatro veces mas alto que ancho, el mapa comprimia
 * todo el largo de la pagina en un cuadrado y los focos no caian donde la gente
 * habia clickeado. Sin dimensiones guardadas (datos viejos) se cae a 1:1 y se
 * avisa en el pie en vez de fingir una forma.
 */
function Heatmap({ data, locale, t }) {
  const cells = data?.cells ?? []
  const max = Number(data?.max ?? 0)
  const ratio = Number(data?.aspectRatio ?? 0)
  const hasRatio = Number.isFinite(ratio) && ratio > 0
  // Techo de 6: mas alto que eso el mapa se vuelve una tira ilegible dentro del
  // panel, y el detalle fino ya lo da la lista de elementos.
  const boxRatio = hasRatio ? Math.min(6, Math.max(0.2, ratio)) : 1
  const viewHeight = HEATMAP_GRID * boxRatio
  const stageRef = useRef(null)
  const [canScroll, setCanScroll] = useState(false)

  useEffect(() => {
    const stage = stageRef.current
    const svg = stage?.querySelector('svg')
    const nextCells = data?.cells ?? []
    if (!stage || !svg || !nextCells.length) return undefined

    function sync() {
      setCanScroll(stage.scrollHeight > stage.clientHeight + 1)
    }

    const firstRow = Math.min(...nextCells.map((cell) => Number(cell.cell_y) || 0))
    const svgHeight = svg.getBoundingClientRect().height
    stage.scrollTop = Math.max(0, (firstRow / HEATMAP_GRID) * svgHeight - 28)
    sync()

    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(sync)
    observer.observe(stage)
    observer.observe(svg)
    return () => observer.disconnect()
  }, [boxRatio, data])

  if (!cells.length) {
    return <p className="admin-analytics__empty">{t('admin.analytics.heatmapEmpty')}</p>
  }

  return (
    <figure className="admin-analytics__heatmap">
      <div className="admin-analytics__heatmap-stage" ref={stageRef}>
        <svg
          viewBox={`0 0 ${HEATMAP_GRID} ${viewHeight}`}
          width={HEATMAP_GRID}
          height={viewHeight}
          preserveAspectRatio="xMidYMin meet"
          role="img"
          aria-label={t('admin.analytics.heatmapAlt', { path: data.path })}
        >
          <defs>
            <filter
              id="admin-analytics-heatmap-soft"
              x="-30%"
              y="-30%"
              width="160%"
              height="160%"
            >
              <feGaussianBlur stdDeviation="0.42" />
            </filter>
          </defs>
          <g filter="url(#admin-analytics-heatmap-soft)">
            {cells.map((cell) => {
              const intensity = max > 0 ? Math.sqrt(cell.weight / max) : 0
              return (
                <rect
                  key={`${cell.cell_x}-${cell.cell_y}`}
                  x={cell.cell_x}
                  y={cell.cell_y * boxRatio}
                  width="1"
                  height={boxRatio}
                  fill="currentColor"
                  opacity={Math.max(0.38, intensity)}
                />
              )
            })}
          </g>
        </svg>
      </div>
      <figcaption>
        <span>
          {t('admin.analytics.heatmapCaption', {
            clicks: count(data.total, locale),
            path: data.path,
          })}
          {hasRatio ? null : ` · ${t('admin.analytics.heatmapNoRatio')}`}
        </span>
        {canScroll ? <span>{t('admin.analytics.heatmapScroll')}</span> : null}
      </figcaption>
    </figure>
  )
}

/**
 * Recorrido de un atleta puntual: por donde paso y que toco.
 *
 * Es la unica parte del informe que muestra a una persona identificada, asi que
 * se comporta distinto al resto: no carga sola (hay que elegir a alguien),
 * avisa en pantalla que la consulta queda registrada, y solo se monta si el
 * backend va a aceptar el pedido (`admin.analytics.identity`).
 */
function AthleteJourney({ athletes, days, locale, t }) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(null)
  const [journey, setJourney] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const matches = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (term.length < 2) return []
    return athletes
      .filter((athlete) => {
        const name = String(athlete.fullName ?? '').toLowerCase()
        const document = String(athlete.documentId ?? '').toLowerCase()
        return name.includes(term) || document.includes(term)
      })
      .slice(0, 6)
  }, [athletes, query])

  // El click solo elige a la persona; la carga la maneja el efecto de abajo.
  // Así cambiar el rango con alguien ya elegido refresca el recorrido sin
  // duplicar el pedido, y el efecto no necesita dependencias mentidas.
  const select = useCallback((athlete) => {
    setSelected(athlete)
    setQuery('')
  }, [])

  useEffect(() => {
    if (!selected) return undefined

    let cancelled = false
    setLoading(true)
    setError('')

    fetchAthleteJourney(selected.id, { days, limit: 25 })
      .then((result) => {
        if (!cancelled) setJourney(result)
      })
      .catch((journeyError) => {
        if (cancelled) return
        setJourney(null)
        setError(journeyError?.message ?? t('admin.analytics.journeyError'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [days, selected, t])

  const summary = journey?.summary ?? null

  return (
    <section className="admin-analytics__block" aria-labelledby="analytics-journey">
      <AnalyticsBlockHead
        id="analytics-journey"
        icon={UserSearch}
        title={t('admin.analytics.journeyTitle')}
        subtitle={t('admin.analytics.journeySubtitle')}
      />

      <p className="admin-analytics__notice" role="note">
        <ShieldAlert size={14} aria-hidden />
        {t('admin.analytics.journeyAuditNotice')}
      </p>

      <label className="admin-analytics__journey-search">
        <span className="admin-analytics__journey-search-label">
          {t('admin.analytics.journeySearchLabel')}
        </span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('admin.analytics.journeySearchPlaceholder')}
          autoComplete="off"
        />
      </label>

      {matches.length ? (
        <ul className="admin-analytics__journey-matches">
          {matches.map((athlete) => (
            <li key={athlete.id}>
              <button type="button" onClick={() => select(athlete)}>
                <strong>{tidyPersonName(athlete.fullName)}</strong>
                <span>{athlete.documentId}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {loading ? <LoadingState label={t('admin.analytics.journeyLoading')} /> : null}
      {error ? <p className="admin-analytics__empty">{error}</p> : null}

      {!loading && !error && selected && summary ? (
        <div className="admin-analytics__journey">
          <header className="admin-analytics__journey-profile">
            <div>
              <strong>{selected.fullName}</strong>
              <span>{selected.documentId}</span>
            </div>
          </header>

          <div className="admin-analytics__stat-grid admin-analytics__stat-grid--secondary">
            <AnalyticsStatTile
              compact
              label={t('admin.analytics.journeyMetricSessions')}
              value={summary.sessions ?? 0}
            />
            <AnalyticsStatTile
              compact
              label={t('admin.analytics.journeyMetricPageviews')}
              value={summary.pageviews ?? 0}
            />
            <AnalyticsStatTile
              compact
              label={t('admin.analytics.journeyMetricClicks')}
              value={summary.clicks ?? 0}
            />
          </div>

          {summary.pageviews === 0 && summary.clicks === 0 ? (
            <p className="admin-analytics__empty">{t('admin.analytics.journeyEmpty')}</p>
          ) : (
            <div className="admin-analytics__journey-grid">
              <div>
                <h4>{t('admin.analytics.journeyPages')}</h4>
                {(journey.pages ?? []).length === 0 ? (
                  <p className="admin-analytics__empty">{t('admin.analytics.journeyPagesEmpty')}</p>
                ) : (
                  <RelativeBarList
                    items={journey.pages}
                    getKey={(page) => page.path}
                    getLabel={(page) => formatAnalyticsPath(page.path, t).label}
                    getWeight={(page) => page.pageviews}
                    renderValue={(page) =>
                      t('admin.analytics.journeyPageviews', {
                        count: count(page.pageviews, locale),
                      })
                    }
                  />
                )}
              </div>
              <div>
                <h4>{t('admin.analytics.journeyElements')}</h4>
                {(journey.elements ?? []).length === 0 ? (
                  <p className="admin-analytics__empty">{t('admin.analytics.journeyElementsEmpty')}</p>
                ) : (
                  <RelativeBarList
                    items={journey.elements}
                    getKey={(element) => element.element_selector}
                    getLabel={(element) => element.label || element.element_selector}
                    getWeight={(element) => element.clicks}
                    renderValue={(element) =>
                      t('admin.analytics.journeyElementClicks', {
                        count: count(element.clicks, locale),
                      })
                    }
                  />
                )}
              </div>
            </div>
          )}
        </div>
      ) : !loading && !error && selected && !summary ? (
        <p className="admin-analytics__empty">{t('admin.analytics.journeyEmpty')}</p>
      ) : !loading && !error && !selected ? (
        <p className="admin-analytics__empty admin-analytics__journey-idle">
          {t('admin.analytics.journeyIdle')}
        </p>
      ) : null}
    </section>
  )
}

export default function AnalyticsSection({
  athletes = [],
  events = [],
  canViewIdentity = false,
  canViewPaymentFailures = false,
  canViewMeetResults = false,
  onNavigate,
  onOpenEvent,
}) {
  const { locale, t } = useI18n()
  const [days, setDays] = useState(30)
  const [activeTab, setActiveTab] = useState(TABS.overview)
  const [eventSlug, setEventSlug] = useState('')
  const [heatmapPath, setHeatmapPath] = useState(null)
  const [heatmapDevice, setHeatmapDevice] = useState('')
  const [heatmap, setHeatmap] = useState(null)
  const reportKey = adminResourceKey('analytics', 'report', days, canViewPaymentFailures ? 'pay' : 'base')
  // Lo último que se mostró. Al cambiar de período, la pantalla sigue con eso
  // (atenuada) hasta que llega el nuevo, en vez de volver a "Cargando…".
  const [report, setReport] = useState(() => peekResource(reportKey) ?? null)
  const [updating, setUpdating] = useState(false)
  const [error, setError] = useState('')
  const [refreshError, setRefreshError] = useState('')
  const [usage, setUsage] = useState(() => peekResource(adminResourceKey('analytics', 'usage', days)) ?? null)
  const [usageLoading, setUsageLoading] = useState(false)
  const [usageError, setUsageError] = useState('')
  const [heatmapError, setHeatmapError] = useState('')
  const reportKeyRef = useRef(reportKey)
  const reportRef = useRef(report)

  useEffect(() => {
    reportRef.current = report
  }, [report])

  const load = useCallback(
    async ({ force = false } = {}) => {
      reportKeyRef.current = reportKey
      const cached = peekResource(reportKey)
      if (cached) setReport(cached)
      setUpdating(true)
      setError('')
      setRefreshError('')
      try {
        const data = await fetchResource(
          reportKey,
          () => loadReport(days, canViewPaymentFailures),
          { maxAgeMs: REPORT_MAX_AGE_MS, force },
        )
        if (reportKeyRef.current === reportKey) setReport(data)
      } catch (loadError) {
        if (reportKeyRef.current !== reportKey) return
        // Con algo en pantalla, un fallo no la borra: se avisa y queda lo anterior.
        if (reportRef.current) {
          setRefreshError(loadError?.message ?? t('admin.analytics.refreshError'))
        } else {
          setError(loadError?.message ?? t('admin.analytics.error'))
        }
      } finally {
        if (reportKeyRef.current === reportKey) setUpdating(false)
      }
    },
    [canViewPaymentFailures, days, reportKey, t],
  )

  useEffect(() => {
    void load()
  }, [load])

  const refresh = useCallback(() => load({ force: true }), [load])

  const overview = report?.overview ?? null
  const previousOverview = report?.previousOverview ?? null
  const pages = useMemo(() => report?.pages ?? [], [report])
  const funnel = useMemo(() => withFunnelRates(report?.funnel ?? []), [report])
  const formFlows = useMemo(
    () =>
      readIncompleteForms({
        membershipFunnel: report?.funnel ?? [],
        registrationFormFunnel: report?.formFunnels?.registrationForm ?? [],
        registrationCheckoutFunnel: report?.formFunnels?.registrationCheckout ?? [],
        ticketsFormFunnel: report?.formFunnels?.ticketsForm ?? [],
        ticketsCheckoutFunnel: report?.formFunnels?.ticketsCheckout ?? [],
      }),
    [report],
  )
  const access = report?.access ?? null
  const operational = report?.operational ?? null
  const failureReasons = report?.failureReasons ?? []
  const traffic = report?.timeseries ?? null
  const flows = usage?.flows ?? []
  const elements = usage?.elements ?? []
  const maxElementClicks = Math.max(...elements.map((element) => Number(element.clicks ?? 0)), 1)
  const loading = updating && !report

  useEffect(() => {
    if (pages.length > 0) setHeatmapPath((current) => current ?? pages[0].path)
  }, [pages])

  // Uso (recorridos y elementos): solo cuando se abre la pestaña, una vez por período.
  useEffect(() => {
    if (activeTab !== TABS.usage) return undefined
    const usageKey = adminResourceKey('analytics', 'usage', days)
    let cancelled = false
    const cached = peekResource(usageKey)
    setUsage(cached ?? null)
    setUsageLoading(!cached)
    setUsageError('')

    fetchResource(
      usageKey,
      async () => {
        const [flowsResult, elementsResult] = await Promise.all([
          fetchAnalyticsFlows({ days, limit: 20 }),
          fetchAnalyticsElements({ days, limit: 25 }),
        ])
        return { flows: flowsResult, elements: elementsResult }
      },
      { maxAgeMs: REPORT_MAX_AGE_MS },
    )
      .then((result) => {
        if (!cancelled) setUsage(result)
      })
      .catch((usageLoadError) => {
        if (cancelled) return
        setUsageError(usageLoadError?.message ?? t('admin.analytics.usageError'))
      })
      .finally(() => {
        if (!cancelled) setUsageLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [activeTab, days, t])

  useEffect(() => {
    if (!heatmapPath || activeTab !== TABS.pages) return undefined
    // Cambiar de página o de dispositivo corta el pedido anterior: el mapa que
    // llega siempre es el de la selección actual.
    const controller = new AbortController()
    setHeatmapError('')
    fetchAnalyticsHeatmap(
      { days, path: heatmapPath, deviceType: heatmapDevice || undefined },
      { signal: controller.signal },
    )
      .then((result) => setHeatmap(result))
      .catch((heatmapLoadError) => {
        if (controller.signal.aborted) return
        setHeatmap(null)
        setHeatmapError(heatmapLoadError?.message ?? t('admin.analytics.heatmapError'))
      })
    return () => controller.abort()
  }, [activeTab, days, heatmapDevice, heatmapPath, t])

  const tabs = useMemo(() => {
    const items = [
      { id: TABS.overview, label: t('admin.analytics.tabs.overview'), group: 'site' },
      { id: TABS.pages, label: t('admin.analytics.tabs.pages'), group: 'site' },
      { id: TABS.usage, label: t('admin.analytics.tabs.usage'), group: 'site' },
      { id: TABS.event, label: t('admin.analytics.tabs.event'), group: 'focus' },
    ]
    if (canViewIdentity) {
      items.push({ id: TABS.athlete, label: t('admin.analytics.tabs.athlete'), group: 'focus' })
    }
    return items
  }, [canViewIdentity, t])

  const dayExtremes = useMemo(() => findDayExtremes(traffic?.series ?? []), [traffic])
  const insights = useMemo(
    () =>
      buildAnalyticsInsights({
        funnel,
        pages,
        series: traffic?.series ?? [],
        pageviews: overview?.pageviews,
        settledMemberships: report?.settledMemberships ?? null,
      }),
    [funnel, overview?.pageviews, pages, report?.settledMemberships, traffic],
  )
  // El tramo con la mayor caída se marca dentro del propio embudo.
  const worstFunnelStep = insights.find((item) => item.id === 'leak')?.to ?? null

  if (loading && !overview) return <LoadingState label={t('admin.analytics.loading')} />
  if (error && !overview) return <ErrorState message={error} onRetry={refresh} />

  return (
    <section
      className={`admin-analytics${updating && report ? ' is-updating' : ''}`}
      aria-busy={updating || undefined}
    >
      <AdminPageHeader
        className="admin-analytics__page-header"
        compact
        eyebrow={t('admin.analytics.eyebrow')}
        title={t('admin.analytics.title')}
        subtitle={t('admin.analytics.subtitle')}
        actions={
          activeTab === TABS.event ? null : (
          <div className="admin-analytics__controls">
            <div
              className="admin-analytics__ranges"
              role="group"
              aria-label={t('admin.analytics.rangeLabel')}
            >
              {RANGES.map((range) => (
                <button
                  key={range}
                  type="button"
                  className={range === days ? 'is-active' : ''}
                  aria-label={t('admin.analytics.rangeDays', { days: range })}
                  aria-pressed={range === days}
                  onClick={() => setDays(range)}
                >
                  <span className="admin-analytics__range-long">
                    {t('admin.analytics.rangeDays', { days: range })}
                  </span>
                  <span className="admin-analytics__range-short" aria-hidden>
                    {t('admin.analytics.rangeDaysShort', { days: range })}
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn--small btn--outline"
              onClick={refresh}
              disabled={updating}
              aria-busy={updating || undefined}
            >
              <RefreshCw size={14} aria-hidden className={updating ? 'is-spinning' : undefined} />{' '}
              {t('admin.analytics.refresh')}
            </button>
          </div>
          )
        }
      />

      {refreshError ? (
        <p className="admin-analytics__refresh-error" role="status">
          {refreshError}
        </p>
      ) : null}

      {/*
        Arriba del pulso historico y no en una pestaña propia: cuando hay un
        evento en curso, "ahora" manda sobre "los ultimos 30 dias". Se refresca
        sola y no depende de `load`, asi que el boton Actualizar no la toca.
      */}
      {activeTab === TABS.event ? null : <LivePresenceBar />}

      {activeTab === TABS.event ? null : (
        <section className="admin-analytics__pulse" aria-label={t('admin.analytics.metricsAria')}>
          <div className="admin-analytics__hero">
            <div className="admin-analytics__hero-main">
              <p className="admin-analytics__hero-label">{t('admin.analytics.metrics.visitors')}</p>
              <p className="admin-analytics__hero-value">
                <AnimatedNumber
                  className="admin-analytics__hero-number"
                  locale={numberLocale(locale)}
                  value={overview?.visitors ?? 0}
                />
                {metricDeltaNode(overview?.visitors, previousOverview?.visitors, locale, t)}
              </p>
              <p className="admin-analytics__comparison-note">
                {t('admin.analytics.metricsComparisonNote', { days })}
              </p>
            </div>

            <dl className="admin-analytics__hero-side">
              <div>
                <dt>{t('admin.analytics.metrics.pageviews')}</dt>
                <dd>
                  <AnimatedNumber
                    className="admin-analytics__hero-sidenum"
                    locale={numberLocale(locale)}
                    value={overview?.pageviews ?? 0}
                  />
                  {metricDeltaNode(overview?.pageviews, previousOverview?.pageviews, locale, t)}
                </dd>
              </div>
              <div>
                <dt>{t('admin.analytics.metrics.identified')}</dt>
                <dd>
                  <AnimatedNumber
                    className="admin-analytics__hero-sidenum"
                    locale={numberLocale(locale)}
                    value={overview?.identifiedVisitors ?? 0}
                  />
                  {metricDeltaNode(
                    overview?.identifiedVisitors,
                    previousOverview?.identifiedVisitors,
                    locale,
                    t,
                  )}
                </dd>
              </div>
              <div>
                <dt>{t('admin.analytics.metrics.engaged')}</dt>
                <dd>
                  <AnimatedNumber
                    className="admin-analytics__hero-sidenum"
                    locale={numberLocale(locale)}
                    value={overview?.engagedSessions ?? 0}
                  />
                  {metricDeltaNode(
                    overview?.engagedSessions,
                    previousOverview?.engagedSessions,
                    locale,
                    t,
                  )}
                </dd>
                <dd className="admin-analytics__hero-hint">
                  {t('admin.analytics.metricsEngagedHint', {
                    rate: percent(overview?.engagementRate, locale),
                  })}
                </dd>
              </div>
            </dl>
          </div>

          <div className="admin-analytics__stat-grid admin-analytics__stat-grid--secondary admin-analytics__pulse-band">
            <AnalyticsStatTile
              compact
              label={t('admin.analytics.metrics.sessions')}
              value={overview?.sessions ?? 0}
            />
            <AnalyticsStatTile
              compact
              label={t('admin.analytics.metrics.duration')}
              value={duration(overview?.avgDurationSeconds)}
            />
            {overview?.avgActiveSeconds ? (
              <AnalyticsStatTile
                compact
                label={t('admin.analytics.summaryHighlightActiveTime')}
                value={duration(overview.avgActiveSeconds)}
              />
            ) : null}
            <AnalyticsStatTile
              compact
              label={t('admin.analytics.metrics.interactions')}
              value={overview?.interactions ?? 0}
            />
          </div>

          <PulseFootnote overview={overview} t={t} />
        </section>
      )}

      <div className="admin-analytics__tabs">
        <DetailTabs
          tabs={tabs}
          activeTab={activeTab}
          onChange={setActiveTab}
          variant="editorial"
          ariaLabel={t('admin.analytics.tabsAria')}
        />
      </div>

      {activeTab === TABS.overview ? (
        <div className="admin-analytics__panel" role="tabpanel">
          {/*
            Orden de lectura: cómo viene el tráfico (curva) → qué se destaca → dónde se
            pierde la gente (embudo) → cómo se distribuye en el calendario → operación.
            El pico y los extremos salen de la serie perpetua, no del detalle crudo,
            así que siguen siendo comparables pasados los 90 días de retención.
          */}
          <section className="admin-analytics__block" aria-labelledby="analytics-traffic">
            <AnalyticsBlockHead
              id="analytics-traffic"
              icon={TrendingUp}
              title={t('admin.analytics.traffic.title')}
              subtitle={t('admin.analytics.traffic.subtitle', { days })}
            />
            <AnalyticsTrafficChart series={traffic?.series ?? []} />
            <div className="admin-analytics__stat-grid admin-analytics__stat-grid--secondary">
              <AnalyticsStatTile
                compact
                tone="gold"
                label={t('admin.analytics.traffic.peak')}
                value={traffic?.peak?.visitors ?? 0}
                hint={
                  traffic?.peak?.day
                    ? formatDayMonth(traffic.peak.day, locale)
                    : t('admin.analytics.traffic.noData')
                }
              />
              <AnalyticsStatTile
                compact
                tone="celeste"
                label={t('admin.analytics.traffic.bestDay')}
                value={dayExtremes.best?.visitors ?? 0}
                hint={
                  dayExtremes.best?.day
                    ? formatDayMonth(dayExtremes.best.day, locale)
                    : t('admin.analytics.traffic.noData')
                }
              />
              <AnalyticsStatTile
                compact
                label={t('admin.analytics.traffic.worstDay')}
                value={dayExtremes.worst?.visitors ?? 0}
                hint={
                  dayExtremes.worst?.day
                    ? formatDayMonth(dayExtremes.worst.day, locale)
                    : t('admin.analytics.traffic.noData')
                }
              />
            </div>
          </section>

          <AnalyticsHighlights insights={insights} locale={locale} t={t} />

          {canViewMeetResults ? (
            <PublishedMeetCompetition
              onOpenEvent={(slug) => {
                setEventSlug(slug)
                setActiveTab(TABS.event)
              }}
            />
          ) : null}

          <section className="admin-analytics__block" aria-labelledby="analytics-funnel">
            <AnalyticsBlockHead
              id="analytics-funnel"
              icon={Activity}
              title={t('admin.analytics.funnelTitle')}
            />
            {funnel.length === 0 ? (
              <p className="admin-analytics__empty">{t('admin.analytics.funnelEmpty')}</p>
            ) : (
              <ol className="admin-analytics__funnel">
                {funnel.map((step, index) => {
                  const isWorst = worstFunnelStep !== null && step.step_name === worstFunnelStep
                  return (
                    <li
                      key={step.step_name}
                      className={`admin-analytics__funnel-step${isWorst ? ' is-worst' : ''}`}
                      style={{ '--funnel-rate': step.totalRate ?? 0, '--funnel-index': index }}
                    >
                      <div
                        className="admin-analytics__funnel-bar"
                        role="img"
                        aria-label={t('admin.analytics.funnelBarAlt', {
                          rate: percent(step.totalRate, locale),
                        })}
                      >
                        <span />
                      </div>
                      <strong className="admin-analytics__funnel-value">
                        {count(step.visitors, locale)}
                      </strong>
                      <span className="admin-analytics__funnel-name">
                        {funnelLabel(step.step_name, t)}
                      </span>
                      <p className="admin-analytics__funnel-meta">
                        {index === 0
                          ? t('admin.analytics.funnelStart')
                          : t('admin.analytics.funnelStepRate', {
                              rate: percent(step.stepRate, locale),
                              dropoff: count(step.dropoff, locale),
                            })}
                      </p>
                      {isWorst ? (
                        <span className="admin-analytics__funnel-flag">
                          <TrendingDown size={12} aria-hidden />
                          {t('admin.analytics.funnelBiggestDrop')}
                        </span>
                      ) : null}
                    </li>
                  )
                })}
              </ol>
            )}
          </section>

          <AnalyticsForms flows={formFlows} locale={locale} t={t} />

          <section className="admin-analytics__block" aria-labelledby="analytics-calendar">
            <AnalyticsBlockHead
              id="analytics-calendar"
              icon={CalendarDays}
              title={t('admin.analytics.calendar.title')}
              subtitle={t('admin.analytics.calendar.subtitle')}
            />
            <AnalyticsCalendarHeatmap
              series={traffic?.series ?? []}
              peak={traffic?.peak ?? null}
            />
          </section>

          <section className="admin-analytics__operation" aria-labelledby="analytics-operation">
            <header className="admin-analytics__operation-head">
              <h3 id="analytics-operation">{t('admin.analytics.operationTitle')}</h3>
              <p>{t('admin.analytics.operationSubtitle')}</p>
            </header>
            <div className="admin-analytics__operation-grid">
              <div className="admin-analytics__operation-col">
                {/*
            Accesos al sistema (login), distinto del bloque "Actividad y
            accesos" de mas abajo, que cuenta ingresos por puerta a un evento.
            Se separan porque responden preguntas distintas y confundirlos
            llevaria a reportar entradas al predio como entradas a la cuenta.

            Personas e intentos van siempre juntos y con nombre distinto: la
            bitacora tiene cientos de asientos de login exitoso que son unas
            pocas personas entrando muchas veces, y leer eventos como personas
            es el error mas facil de cometer con este dato.
          */}
          <section className="admin-analytics__block" aria-labelledby="analytics-access">
            <AnalyticsBlockHead
              id="analytics-access"
              icon={LogIn}
              title={t('admin.analytics.access.title')}
              subtitle={t('admin.analytics.access.subtitle')}
            />
            {!hasAccessMetrics(access) ? (
              <p className="admin-analytics__empty">{t('admin.analytics.access.empty')}</p>
            ) : (
              <>
                <div className="admin-analytics__stat-grid">
                  <AnalyticsStatTile
                    label={t('admin.analytics.access.peopleIn')}
                    value={access.succeeded?.people ?? 0}
                    hint={`${t('admin.analytics.access.athletes')} ${count(access.succeeded?.athletes, locale)} · ${t('admin.analytics.access.staff')} ${count(access.succeeded?.staff, locale)}`}
                  />
                  <AnalyticsStatTile
                    label={t('admin.analytics.access.failed')}
                    value={access.failed?.events ?? 0}
                    hint={`${t('admin.analytics.access.failureRate')} ${percent(access.failureRate, locale)}`}
                    tone="alert"
                  />
                  <AnalyticsStatTile
                    label={t('admin.analytics.access.blocked')}
                    value={access.blockedPeople ?? 0}
                    hint={t('admin.analytics.access.blockedHint')}
                  />
                  <AnalyticsStatTile
                    label={t('admin.analytics.access.accountsCreated')}
                    value={access.accountsCreated ?? 0}
                  />
                </div>

                <h4>{t('admin.analytics.access.reasonsTitle')}</h4>
                {(access.failureReasons ?? []).length === 0 ? (
                  <p className="admin-analytics__empty">
                    {t('admin.analytics.access.reasonsEmpty')}
                  </p>
                ) : (
                  <RelativeBarList
                    items={access.failureReasons}
                    getKey={(reason) => reason.reason}
                    getLabel={(reason) => translateAccessReason(reason.reason, t)}
                    getWeight={(reason) => reason.attempts}
                    renderValue={(reason) =>
                      t('admin.analytics.access.reasonsCount', {
                        attempts: count(reason.attempts, locale),
                        people: count(reason.people, locale),
                      })
                    }
                  />
                )}
              </>
            )}
          </section>
              </div>
              <div className="admin-analytics__operation-col">
          <section className="admin-analytics__block" aria-labelledby="analytics-activity">
            <AnalyticsBlockHead
              id="analytics-activity"
              icon={Users}
              title={t('admin.analytics.activityTitle')}
            />
            <div className="admin-analytics__stat-grid admin-analytics__stat-grid--secondary admin-analytics__stat-grid--duo">
              <AnalyticsStatTile
                compact
                label={t('admin.analytics.activityEngaged')}
                value={operational?.engagedVisitors ?? 0}
              />
              <AnalyticsStatTile
                compact
                label={t('admin.analytics.activityEntries')}
                value={operational?.access?.total ?? 0}
              />
            </div>
            <div className="admin-analytics__journey-grid">
              <div>
                <h4>{t('admin.analytics.activityActions')}</h4>
                {(operational?.keyActions ?? []).length === 0 ? (
                  <p className="admin-analytics__empty">{t('admin.analytics.activityActionsEmpty')}</p>
                ) : (
                  <RelativeBarList
                    items={operational.keyActions}
                    getKey={(item) => item.action}
                    getLabel={(item) => item.action}
                    getWeight={(item) => item.people}
                    mono
                    renderValue={(item) =>
                      t('admin.analytics.activityPeople', { count: count(item.people, locale) })
                    }
                  />
                )}
              </div>
              <div>
                <h4>{t('admin.analytics.activityGates')}</h4>
                {(operational?.access?.byGate ?? []).length === 0 ? (
                  <p className="admin-analytics__empty">{t('admin.analytics.activityGatesEmpty')}</p>
                ) : (
                  <RelativeBarList
                    items={operational.access.byGate}
                    getKey={(item) => item.gate}
                    getLabel={(item) => item.gate}
                    getWeight={(item) => item.entries}
                    renderValue={(item) => count(item.entries, locale)}
                  />
                )}
              </div>
            </div>
          </section>

          {canViewPaymentFailures ? (
            <section className="admin-analytics__block" aria-labelledby="analytics-failure-reasons">
              <h3 id="analytics-failure-reasons">
                <CircleAlert size={16} aria-hidden /> {t('admin.analytics.failureReasonsTitle')}
              </h3>
              {failureReasons.length === 0 ? (
                <p className="admin-analytics__empty">{t('admin.analytics.failureReasonsEmpty')}</p>
              ) : (
                <ul className="admin-analytics__journey-list">
                  {failureReasons.map((reason) => (
                    <li key={reason.code}>
                      <span
                        className={`status-pill status-pill--${FAILURE_SEVERITY_TONE[reason.severity] ?? 'neutral'}`}
                      >
                        {reason.title}
                      </span>
                      <strong>
                        {t('admin.analytics.failureReasonsCount', {
                          count: count(reason.count, locale),
                        })}
                      </strong>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}
              </div>
            </div>
          </section>
        </div>
      ) : null}

      {activeTab === TABS.pages ? (
        <div className="admin-analytics__panel" role="tabpanel">
          <div className="admin-analytics__pages">
            <section className="admin-analytics__block" aria-labelledby="analytics-pages">
              <AnalyticsBlockHead
                id="analytics-pages"
                icon={MousePointerClick}
                title={t('admin.analytics.pagesTitle')}
                subtitle={t('admin.analytics.pagesSubtitle')}
              />
              <PageRankingList
                pages={pages}
                locale={locale}
                t={t}
                selectedPath={heatmapPath}
                onSelect={setHeatmapPath}
              />
            </section>

            <section className="admin-analytics__block" aria-labelledby="analytics-heatmap">
              <AnalyticsBlockHead
                id="analytics-heatmap"
                icon={Flame}
                title={t('admin.analytics.heatmapTitle')}
                subtitle={
                  heatmapPath
                    ? t('admin.analytics.heatmapSubtitle', {
                        path: formatAnalyticsPath(heatmapPath, t).label,
                      })
                    : null
                }
              />
              <div
                className="admin-analytics__devices"
                role="group"
                aria-label={t('admin.analytics.heatmapDeviceLabel')}
              >
                {HEATMAP_DEVICES.map((device) => (
                  <button
                    key={device || 'all'}
                    type="button"
                    className={device === heatmapDevice ? 'is-active' : ''}
                    aria-pressed={device === heatmapDevice}
                    onClick={() => setHeatmapDevice(device)}
                  >
                    {t(`admin.analytics.devices.${device || 'all'}`)}
                  </button>
                ))}
              </div>
              {heatmapError ? (
                <p className="admin-analytics__empty" role="alert">
                  {heatmapError}
                </p>
              ) : (
                <div className="admin-analytics__heatmap-layout">
                  <Heatmap data={heatmap} locale={locale} t={t} />
                  {heatmap?.elements?.length ? (
                    <div className="admin-analytics__heatmap-elements">
                      <h4>{t('admin.analytics.heatmapElementsTitle')}</h4>
                      <RelativeBarList
                        items={heatmap.elements.slice(0, 8)}
                        getKey={(element) => element.element_selector}
                        getLabel={(element) => element.label || element.element_selector}
                        getWeight={(element) => element.clicks}
                        renderValue={(element) => count(element.clicks, locale)}
                      />
                    </div>
                  ) : null}
                </div>
              )}
            </section>
          </div>
        </div>
      ) : null}

      {activeTab === TABS.usage ? (
        <div className="admin-analytics__panel" role="tabpanel">
          {usageError ? (
            <p className="admin-analytics__empty" role="alert">
              {usageError}
            </p>
          ) : usageLoading && !usage ? (
            <LoadingState label={t('admin.analytics.usageLoading')} />
          ) : (
            <div className="admin-analytics__split">
              <section className="admin-analytics__block" aria-labelledby="analytics-flows">
                <header className="admin-analytics__block-head">
                  <h3 id="analytics-flows">
                    <Users size={16} aria-hidden /> {t('admin.analytics.flowsTitle')}
                  </h3>
                  <p className="admin-analytics__block-subtitle">{t('admin.analytics.flowsLead')}</p>
                </header>
                {flows.length === 0 ? (
                  <p className="admin-analytics__empty">{t('admin.analytics.flowsEmpty')}</p>
                ) : (
                  <ul className="admin-analytics__flows">
                    {flows.map((flow) => {
                      const from = formatAnalyticsPath(flow.from_path, t)
                      const to = formatAnalyticsPath(flow.to_path, t)
                      return (
                        <li key={`${flow.from_path}->${flow.to_path}`}>
                          <p className="admin-analytics__flow-path">
                            <span title={from.path}>{from.label}</span>
                            <ArrowRight size={13} aria-hidden />
                            <span title={to.path}>{to.label}</span>
                          </p>
                          <p className="admin-analytics__flow-count">
                            <strong>{count(flow.transitions, locale)}</strong>
                            <small>{t('admin.analytics.flowsUnit')}</small>
                          </p>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>

              <section className="admin-analytics__block" aria-labelledby="analytics-elements">
                <header className="admin-analytics__block-head">
                  <h3 id="analytics-elements">
                    <Sparkles size={16} aria-hidden /> {t('admin.analytics.elementsTitle')}
                  </h3>
                  <p className="admin-analytics__block-subtitle">{t('admin.analytics.elementsLead')}</p>
                </header>
                {elements.length === 0 ? (
                  <p className="admin-analytics__empty">{t('admin.analytics.elementsEmpty')}</p>
                ) : (
                  <ol className="admin-analytics__ranking">
                    {elements.map((element, index) => {
                      const where =
                        Number(element.paths) > 1
                          ? t('admin.analytics.elementsPaths', {
                              count: count(element.paths, locale),
                            })
                          : formatAnalyticsPath(element.sample_path, t).label
                      const clicks = Number(element.clicks ?? 0)
                      return (
                        <li key={element.element_selector}>
                          <span className="admin-analytics__ranking-index" aria-hidden>
                            {index + 1}
                          </span>
                          <div className="admin-analytics__ranking-copy">
                            <p
                              className="admin-analytics__ranking-label"
                              title={element.label || element.element_selector}
                            >
                              {element.label || element.element_selector}
                            </p>
                            <p className="admin-analytics__ranking-meta">
                              {where}
                              {' · '}
                              {t('admin.analytics.elementsVisitors', {
                                visitors: count(element.visitors, locale),
                              })}
                            </p>
                            <span className="admin-analytics__ranking-track" aria-hidden>
                              <span
                                className="admin-analytics__ranking-fill"
                                style={{ '--bar-fill': clicks / maxElementClicks }}
                              />
                            </span>
                          </div>
                          <p className="admin-analytics__flow-count">
                            <strong>{count(element.clicks, locale)}</strong>
                            <small>{t('admin.analytics.elementsClicks')}</small>
                          </p>
                        </li>
                      )
                    })}
                  </ol>
                )}
              </section>
            </div>
          )}
        </div>
      ) : null}

      {activeTab === TABS.event ? (
        <div className="admin-analytics__panel" role="tabpanel">
          <AnalyticsEventPanel
            events={events}
            canViewRevenue={canViewPaymentFailures}
            canViewMeetResults={canViewMeetResults}
            slug={eventSlug}
            onSlugChange={setEventSlug}
            onOpenEvent={onOpenEvent}
          />
        </div>
      ) : null}

      {activeTab === TABS.athlete && canViewIdentity ? (
        <div className="admin-analytics__panel" role="tabpanel">
          <AthleteJourney athletes={athletes} days={days} locale={locale} t={t} />
        </div>
      ) : null}
    </section>
  )
}
