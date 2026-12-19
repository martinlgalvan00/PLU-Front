import { useEffect, useMemo, useState } from 'react'
import AnalyticsStatTile from './AnalyticsStatTile.jsx'
import ErrorState from '../ui/ErrorState.jsx'
import LoadingState from '../ui/LoadingState.jsx'
import StatusPill from '../ui/StatusPill.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatAnalyticsPath } from '../../lib/analyticsPathLabels.js'
import { formatDayMonth, money } from '../../lib/format.js'
import { adminResourceKey } from '../../lib/adminResources.js'
import { fetchResource, peekResource } from '../../lib/resourceCache.js'
import { fetchEventAnalyticsReport } from '../../services/analyticsReportService.js'

function count(value, locale) {
  return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-AR').format(Number(value ?? 0))
}

function shareLabel(part, whole, locale) {
  if (!whole) return '0%'
  return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    style: 'percent',
    maximumFractionDigits: 0,
  }).format(Number(part ?? 0) / Number(whole))
}

function dayMix(athletes, spectators) {
  const total = athletes + spectators
  if (!total) return 'empty'
  const athleteShare = athletes / total
  if (athleteShare >= 0.6) return 'athletes'
  if (athleteShare <= 0.4) return 'public'
  return 'even'
}

/**
 * Informe de un evento dentro de Analítica. Se pide al abrir la pestaña, no
 * junto con el tráfico del sitio: son lecturas distintas y el resumen del
 * sitio no tiene que esperarlas.
 *
 * Por día el informe solo parte la puerta. Inscripciones y entradas quedan
 * como totales del evento.
 */

export default function AnalyticsEventPanel({
  events = [],
  canViewRevenue = false,
  slug: slugProp = '',
  onSlugChange,
}) {
  const { locale, t } = useI18n()
  const ordered = useMemo(
    () =>
      [...events]
        .filter((event) => event?.slug)
        .sort((left, right) => String(left.title ?? '').localeCompare(String(right.title ?? ''), 'es')),
    [events],
  )
  const [internalSlug, setInternalSlug] = useState('')
  const requestedSlug = slugProp || internalSlug
  const selectedSlug = ordered.some((event) => event.slug === requestedSlug)
    ? requestedSlug
    : (ordered.find((event) => event.status === 'finalizado')?.slug ?? ordered[0]?.slug ?? '')
  const selectedEvent = ordered.find((event) => event.slug === selectedSlug) ?? null
  const cacheKey = adminResourceKey('analytics', 'event', selectedSlug, canViewRevenue ? 'money' : 'base')
  const [report, setReport] = useState(() => (selectedSlug ? peekResource(cacheKey) : null))
  const [loading, setLoading] = useState(Boolean(selectedSlug) && !report)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  function changeSlug(nextSlug) {
    setInternalSlug(nextSlug)
    onSlugChange?.(nextSlug)
  }

  useEffect(() => {
    if (!selectedSlug) return undefined
    const key = adminResourceKey('analytics', 'event', selectedSlug, canViewRevenue ? 'money' : 'base')
    const cached = peekResource(key)
    let cancelled = false
    setReport(cached ?? null)
    setLoading(!cached)
    setError('')
    // Sin abortar: la caché comparte el pedido en vuelo. En Strict Mode el
    // primer montaje se desmonta, y abortar dejaba el segundo con el error
    // "signal is aborted" en vez del informe.
    fetchResource(key, () => fetchEventAnalyticsReport(selectedSlug))
      .then((next) => {
        if (!cancelled) setReport(next)
      })
      .catch((loadError) => {
        if (cancelled) return
        setError(loadError?.message ?? t('admin.analytics.event.loadError'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [canViewRevenue, reloadKey, selectedSlug, t])

  if (ordered.length === 0) {
    return <p className="admin-analytics__empty">{t('admin.analytics.event.emptyEvents')}</p>
  }

  const checkIns = report?.checkIns
  const tickets = report?.tickets
  const pages = report?.pages
  const days = checkIns?.byDay ?? []
  const entryTotal = Number(checkIns?.total ?? 0)
  const peakDay = days.reduce(
    (best, day) => (Number(day.entries ?? 0) > Number(best?.entries ?? 0) ? day : best),
    null,
  )
  const maxPageviews = Math.max(...(pages?.byPath ?? []).map((page) => Number(page.pageviews ?? 0)), 1)
  const unconfirmed = Math.max(
    0,
    Number(report?.registrations?.total ?? 0) - Number(report?.registrations?.confirmed ?? 0),
  )

  return (
    <section className="admin-analytics__event" aria-labelledby="analytics-event-title">
      <header className="admin-analytics__event-head">
        <div className="admin-analytics__event-identity">
          <div className="admin-analytics__event-title-row">
            <h3 id="analytics-event-title">{selectedEvent?.title ?? t('admin.analytics.event.title')}</h3>
            {report?.event?.status || selectedEvent?.status ? (
              <StatusPill value={report?.event?.status ?? selectedEvent.status} />
            ) : null}
          </div>
          <p>{t('admin.analytics.event.subtitle')}</p>
        </div>
        <label className="admin-analytics__event-picker">
          <span>{t('admin.analytics.event.picker')}</span>
          <select value={selectedSlug} onChange={(event) => changeSlug(event.target.value)}>
            {ordered.map((event) => (
              <option key={event.slug} value={event.slug}>
                {event.title}
              </option>
            ))}
          </select>
        </label>
      </header>

      {loading && !report ? (
        <LoadingState label={t('admin.analytics.event.loading')} />
      ) : error && !report ? (
        <ErrorState
          message={error}
          onRetry={() => setReloadKey((key) => key + 1)}
          retryLabel={t('common.retry')}
        />
      ) : report ? (
        <>
          <section className="admin-analytics__block" aria-labelledby="analytics-event-operation">
            <h4 id="analytics-event-operation">{t('admin.analytics.event.operation')}</h4>
            <div className="admin-analytics__stat-grid admin-analytics__event-ops">
              <AnalyticsStatTile
                label={t('admin.analytics.event.confirmed')}
                value={report.registrations?.confirmed ?? 0}
                hint={
                  unconfirmed > 0
                    ? t(
                        unconfirmed === 1
                          ? 'admin.analytics.event.unconfirmedOne'
                          : 'admin.analytics.event.unconfirmed',
                        {
                          total: count(report.registrations?.total, locale),
                          count: count(unconfirmed, locale),
                        },
                      )
                    : t('admin.analytics.event.registrationsHint', {
                        total: count(report.registrations?.total, locale),
                      })
                }
                tone="celeste"
              />
              <AnalyticsStatTile
                label={t('admin.analytics.event.ticketsSold')}
                value={tickets?.paid ?? 0}
                hint={t('admin.analytics.event.ticketsHint', {
                  orders: count(tickets?.ordersApproved, locale),
                })}
              />
              <AnalyticsStatTile
                label={t('admin.analytics.event.checkIns')}
                value={checkIns?.total ?? 0}
                hint={t('admin.analytics.event.checkInsHint', {
                  athletes: count(checkIns?.athletes, locale),
                  spectators: count(checkIns?.spectators, locale),
                })}
                tone="gold"
              />
              {canViewRevenue && tickets?.collectedArs != null ? (
                <AnalyticsStatTile
                  label={t('admin.analytics.event.collected')}
                  value={money(tickets.collectedArs, locale, 'ARS')}
                  hint={t('admin.analytics.event.collectedHint')}
                />
              ) : null}
            </div>
          </section>

          <div className="admin-analytics__event-grid">
            <section className="admin-analytics__block admin-analytics__event-flow">
              <h4>{t('admin.analytics.event.byDay')}</h4>
              <p className="admin-analytics__event-scope">{t('admin.analytics.event.dayScope')}</p>
              {days.length === 0 ? (
                <p className="admin-analytics__empty">{t('admin.analytics.event.noCheckIns')}</p>
              ) : (
                <>
                  {peakDay ? (
                    <p className="admin-analytics__event-peak">
                      {t('admin.analytics.event.peakLine', {
                        day: formatDayMonth(peakDay.day, locale),
                        entries: count(peakDay.entries, locale),
                        share: shareLabel(peakDay.entries, entryTotal, locale),
                      })}
                    </p>
                  ) : null}
                  <p className="admin-analytics__day-legend">
                    <span className="is-athletes">{t('admin.analytics.event.athletes')}</span>
                    <span className="is-public">{t('admin.analytics.event.spectators')}</span>
                  </p>
                  <ul className="admin-analytics__event-days">
                    {days.map((day, index) => {
                      const entries = Number(day.entries ?? 0)
                      const athletes = Number(day.athletes ?? 0)
                      const spectators = Number(day.spectators ?? 0)
                      const previous = index > 0 ? days[index - 1] : null
                      const previousEntries = Number(previous?.entries ?? 0)
                      const delta = previous ? entries - previousEntries : null
                      const cumulative = days
                        .slice(0, index + 1)
                        .reduce((sum, item) => sum + Number(item.entries ?? 0), 0)
                      const mix = dayMix(athletes, spectators)
                      const isPeak = peakDay?.day === day.day
                      const deltaKey =
                        delta == null
                          ? null
                          : delta > 0
                            ? 'admin.analytics.event.dayDeltaUp'
                            : delta < 0
                              ? 'admin.analytics.event.dayDeltaDown'
                              : 'admin.analytics.event.dayDeltaSame'
                      return (
                        <li key={day.day}>
                          <div className="admin-analytics__day-head">
                            <strong>{formatDayMonth(day.day, locale)}</strong>
                            {isPeak ? <span>{t('admin.analytics.event.peak')}</span> : null}
                            <b>{count(entries, locale)}</b>
                          </div>
                          <p className="admin-analytics__day-mix">
                            {t(`admin.analytics.event.dayMix.${mix}`)}
                            {deltaKey
                              ? ` ${t(deltaKey, {
                                  count: count(Math.abs(delta), locale),
                                  day: formatDayMonth(previous.day, locale),
                                })}`
                              : ''}
                          </p>
                          <dl className="admin-analytics__day-facts">
                            <div>
                              <dt>{t('admin.analytics.event.athletes')}</dt>
                              <dd>
                                {count(athletes, locale)}
                                <span>{shareLabel(athletes, entries, locale)}</span>
                              </dd>
                            </div>
                            <div>
                              <dt>{t('admin.analytics.event.spectators')}</dt>
                              <dd>
                                {count(spectators, locale)}
                                <span>{shareLabel(spectators, entries, locale)}</span>
                              </dd>
                            </div>
                            <div>
                              <dt>{t('admin.analytics.event.dayOfEvent')}</dt>
                              <dd>{shareLabel(entries, entryTotal, locale)}</dd>
                            </div>
                            <div>
                              <dt>{t('admin.analytics.event.dayCumulative')}</dt>
                              <dd>{count(cumulative, locale)}</dd>
                            </div>
                          </dl>
                          <span className="admin-analytics__day-split" aria-hidden>
                            <span
                              className="is-athletes"
                              style={{ '--share': entries ? athletes / entries : 0 }}
                            />
                            <span
                              className="is-public"
                              style={{ '--share': entries ? spectators / entries : 0 }}
                            />
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                </>
              )}
            </section>

            <section className="admin-analytics__block">
              <h4>{t('admin.analytics.event.pages')}</h4>
              <p className="admin-analytics__event-pageviews">
                {t('admin.analytics.event.pageviews', {
                  count: count(pages?.pageviews, locale),
                })}
              </p>
              {(pages?.byPath ?? []).length === 0 ? (
                <p className="admin-analytics__empty">{t('admin.analytics.event.noPages')}</p>
              ) : (
                <ul className="admin-analytics__bar-list">
                  {pages.byPath.map((page) => (
                    <li key={page.path}>
                      <div className="admin-analytics__bar-list-head">
                        <span className="admin-analytics__bar-list-label">
                          {formatAnalyticsPath(page.path, t).label}
                        </span>
                        <strong className="admin-analytics__bar-list-value">
                          {count(page.pageviews, locale)}
                        </strong>
                      </div>
                      <div className="admin-analytics__bar-list-track" aria-hidden>
                        <span
                          className="admin-analytics__bar-list-fill"
                          style={{ '--bar-fill': Number(page.pageviews ?? 0) / maxPageviews }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      ) : null}
    </section>
  )
}
