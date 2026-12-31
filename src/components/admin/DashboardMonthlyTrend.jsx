import { useMemo, useRef, useState } from 'react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { money } from '../../lib/format.js'

const WIDTH = 100
const HEIGHT = 42

function formatMonthLabel(monthKey, locale) {
  const [year, month] = String(monthKey ?? '')
    .split('-')
    .map(Number)
  if (!year || !month) return monthKey
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  })
    .format(new Date(Date.UTC(year, month - 1, 15)))
    .replace(/\.$/, '')
}

/**
 * DashboardMonthlyTrend — PLU ARG
 *
 * Serie mensual (últimos 6 meses) de altas de afiliación y recaudación ARS.
 * SVG liviano y nativo — cero librerías externas — con inspección por hover y
 * teclado (flechas izquierda/derecha).
 */
export default function DashboardMonthlyTrend({ series = [] }) {
  const { locale, t } = useI18n()
  const hasMemberships = series.some((item) => typeof item.memberships === 'number')
  const hasRevenue = series.some((item) => typeof item.revenueArs === 'number')
  const availableMetrics = useMemo(() => {
    const list = []
    if (hasMemberships) list.push({ id: 'memberships', label: t('admin.dashboard.trend.memberships') })
    if (hasRevenue) list.push({ id: 'revenueArs', label: t('admin.dashboard.trend.revenue') })
    return list
  }, [hasMemberships, hasRevenue, t])

  const [selectedMetric, setSelectedMetric] = useState(null)
  const [cursor, setCursor] = useState(null)
  const svgRef = useRef(null)

  const metric = availableMetrics.some((m) => m.id === selectedMetric)
    ? selectedMetric
    : (availableMetrics[0]?.id ?? null)

  const points = useMemo(
    () =>
      series.map((item) => ({
        month: item.month,
        label: formatMonthLabel(item.month, locale),
        memberships: Number(item.memberships ?? 0),
        revenueArs: Number(item.revenueArs ?? 0),
      })),
    [locale, series],
  )

  const values = points.map((point) => (metric ? point[metric] : 0))
  const max = Math.max(...values, 1)
  const totalValue = values.reduce((sum, v) => sum + v, 0)

  const geometry = useMemo(() => {
    if (!points.length || !metric) return null
    const step = points.length > 1 ? WIDTH / (points.length - 1) : WIDTH
    const coords = points.map((point, index) => ({
      x: index * step,
      y: HEIGHT - (point[metric] / max) * (HEIGHT - 8) - 4,
    }))
    const line = coords.map((coord) => `${coord.x.toFixed(2)},${coord.y.toFixed(2)}`).join(' ')
    const area = `0,${HEIGHT} ${line} ${WIDTH},${HEIGHT}`
    return { coords, line, area }
  }, [max, metric, points])

  if (!metric || !geometry) return null

  const activeIndex = cursor !== null && points[cursor] ? cursor : points.length - 1
  const activePoint = points[activeIndex]
  const activeCoord = geometry.coords[activeIndex]
  const prevPoint = activeIndex > 0 ? points[activeIndex - 1] : null
  const prevValue = prevPoint ? prevPoint[metric] : null
  const activeValue = activePoint?.[metric] ?? 0
  const momDelta =
    prevValue != null && prevValue > 0 ? Math.round(((activeValue - prevValue) / prevValue) * 100) : null

  const formatMetricValue = (value) =>
    metric === 'revenueArs'
      ? money(value, locale)
      : new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-AR').format(value)

  function moveCursor(event) {
    if (!svgRef.current || points.length === 0) return
    const rect = svgRef.current.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
    setCursor(Math.round(ratio * (points.length - 1)))
  }

  function handleKeyDown(event) {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      const delta = event.key === 'ArrowLeft' ? -1 : 1
      setCursor((current) => {
        const base = current ?? points.length - 1
        return Math.min(points.length - 1, Math.max(0, base + delta))
      })
    } else if (event.key === 'Escape') {
      setCursor(null)
    }
  }

  return (
    <section className="admin-ops__trend" aria-labelledby="admin-ops-trend-title">
      <header className="admin-ops__section-head">
        <div className="admin-ops__chart-copy">
          <p className="admin-ops__eyebrow">{t('admin.dashboard.trend.eyebrow')}</p>
          <h3 id="admin-ops-trend-title">{t('admin.dashboard.trend.title')}</h3>
        </div>
        {availableMetrics.length > 1 ? (
          <div className="admin-ops__trend-switch" role="tablist" aria-label={t('admin.dashboard.trend.metricAria')}>
            {availableMetrics.map((item) => {
              const selected = item.id === metric
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={`admin-ops__trend-pill${selected ? ' is-active' : ''}`}
                  onClick={() => setSelectedMetric(item.id)}
                >
                  {item.label}
                </button>
              )
            })}
          </div>
        ) : null}
      </header>

      <div className="admin-ops__trend-readout">
        <div className="admin-ops__trend-current">
          <span className="admin-ops__trend-month">{activePoint?.label}</span>
          <strong className="admin-ops__trend-value">{formatMetricValue(activeValue)}</strong>
          {momDelta !== null ? (
            <span
              className={`admin-ops__kpi-delta admin-ops__kpi-delta--${momDelta > 0 ? 'up' : momDelta < 0 ? 'down' : 'flat'}`}
            >
              {momDelta > 0 ? `+${momDelta}%` : `${momDelta}%`}
            </span>
          ) : null}
        </div>
        <span className="admin-ops__trend-total">
          {t('admin.dashboard.trend.sixMonthTotal', { value: formatMetricValue(totalValue) })}
        </span>
      </div>

      <div
        className={`admin-ops__trend-canvas admin-ops__trend-canvas--${metric === 'revenueArs' ? 'gold' : 'celeste'}`}
        tabIndex={0}
        role="img"
        aria-label={t('admin.dashboard.trend.chartAria', {
          metric: availableMetrics.find((m) => m.id === metric)?.label ?? '',
          month: activePoint?.label ?? '',
          value: formatMetricValue(activeValue),
        })}
        onPointerMove={moveCursor}
        onPointerLeave={() => setCursor(null)}
        onKeyDown={handleKeyDown}
      >
        <svg
          ref={svgRef}
          className="admin-ops__trend-svg"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          aria-hidden
        >
          <line className="admin-ops__trend-grid" x1="0" y1={HEIGHT * 0.25} x2={WIDTH} y2={HEIGHT * 0.25} vectorEffect="non-scaling-stroke" />
          <line className="admin-ops__trend-grid" x1="0" y1={HEIGHT * 0.62} x2={WIDTH} y2={HEIGHT * 0.62} vectorEffect="non-scaling-stroke" />
          {geometry.coords.map((coord, index) => {
            const barWidth = Math.min(8, WIDTH / Math.max(points.length * 2.2, 1))
            const barHeight = Math.max(HEIGHT - coord.y, 1)
            const x = Math.min(Math.max(coord.x - barWidth / 2, 0), WIDTH - barWidth)
            return (
              <rect
                key={points[index].month}
                className={`admin-ops__trend-bar${index === activeIndex ? ' is-active' : ''}`}
                x={x}
                y={coord.y}
                width={barWidth}
                height={barHeight}
                rx="1.2"
              />
            )
          })}
          <polygon className="admin-ops__trend-area" points={geometry.area} />
          <polyline
            className="admin-ops__trend-line"
            points={geometry.line}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {activeCoord ? (
          <span
            className="admin-ops__trend-dot"
            style={{
              '--dot-x': `${activeCoord.x}%`,
              '--dot-y': `${(activeCoord.y / HEIGHT) * 100}%`,
            }}
            aria-hidden
          />
        ) : null}
      </div>

      <ol className="admin-ops__trend-axis" aria-hidden>
        {points.map((point, index) => (
          <li
            key={point.month}
            className={index === activeIndex ? 'is-active' : undefined}
          >
            {point.label}
          </li>
        ))}
      </ol>
    </section>
  )
}
