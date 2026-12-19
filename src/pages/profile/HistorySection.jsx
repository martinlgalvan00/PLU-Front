import { useEffect, useMemo, useState } from 'react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import StatusPill from '../../components/ui/StatusPill.jsx'
import { isDeadRegistration } from '../../lib/athleteEventStatus.js'
import {
  athleteMeetEvolution,
  compareLatestAthleteMeets,
  filterAthleteMeetResultsBySeason,
  findMeetResultForRegistration,
  listAthleteMeetSeasons,
  summarizeAthleteMeetResults,
} from '../../lib/athleteMeetStats.js'
import { getMyMeetResults } from '../../services/resultStoryService.js'
import OfficialDocumentsPanel from './OfficialDocumentsPanel.jsx'

function formatKg(value, locale) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return '—'
  return `${number.toLocaleString(locale === 'en' ? 'en-US' : 'es-AR', { maximumFractionDigits: 1 })} kg`
}

function formatDots(value, locale) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return '—'
  return number.toLocaleString(locale === 'en' ? 'en-US' : 'es-AR', { maximumFractionDigits: 2 })
}

function formatDelta(value, locale) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  const formatted = Math.abs(number).toLocaleString(locale === 'en' ? 'en-US' : 'es-AR', {
    maximumFractionDigits: 1,
  })
  if (number > 0) return `+${formatted} kg`
  if (number < 0) return `−${formatted} kg`
  return `0 kg`
}

export default function HistorySection({
  athleteRegistrations,
  onNavigateSection,
  onNavigate,
  demoMode = false,
}) {
  const { locale, t } = useI18n()
  const registrations = athleteRegistrations.filter((item) => !isDeadRegistration(item))
  const [results, setResults] = useState([])
  const [resultsPhase, setResultsPhase] = useState(demoMode ? 'ready' : 'loading')
  const [season, setSeason] = useState('all')

  useEffect(() => {
    if (demoMode) return undefined
    let alive = true
    getMyMeetResults()
      .then((rows) => {
        if (!alive) return
        setResults(rows)
        setResultsPhase('ready')
      })
      .catch(() => {
        if (!alive) return
        setResults([])
        setResultsPhase('error')
      })
    return () => {
      alive = false
    }
  }, [demoMode])

  const seasons = useMemo(() => listAthleteMeetSeasons(results), [results])
  const visibleResults = useMemo(
    () => filterAthleteMeetResultsBySeason(results, season),
    [results, season],
  )
  const stats = summarizeAthleteMeetResults(visibleResults)
  const evolution = athleteMeetEvolution(visibleResults, 'total')
  const comparison = compareLatestAthleteMeets(visibleResults)
  const evolutionMax = evolution.reduce((max, point) => Math.max(max, point.mark), 0)

  return (
    <section id="account-history" className="account-section account-section--neutral">
      <div className="account-section__heading">
        <div>
          <span>{t('account.history.eyebrow')}</span>
          <h2>{t('account.history.title')}</h2>
        </div>
      </div>

      {resultsPhase === 'loading' ? (
        <p className="account-section__lead">{t('account.history.resultsLoading')}</p>
      ) : null}
      {resultsPhase === 'error' ? (
        <p className="account-section__lead" role="status">
          {t('account.history.resultsError')}
        </p>
      ) : null}

      {seasons.length > 1 ? (
        <div className="account-history-seasons" role="group" aria-label={t('account.history.seasonAria')}>
          <button
            type="button"
            className={season === 'all' ? 'is-active' : ''}
            onClick={() => setSeason('all')}
          >
            {t('account.history.seasonAll')}
          </button>
          {seasons.map((year) => (
            <button
              key={year}
              type="button"
              className={season === String(year) || season === year ? 'is-active' : ''}
              onClick={() => setSeason(year)}
            >
              {year}
            </button>
          ))}
        </div>
      ) : null}

      {stats.competitions > 0 ? (
        <div className="account-history-stats" aria-label={t('account.history.statsAria')}>
          <article>
            <span>{t('account.history.competitions')}</span>
            <strong>{stats.competitions}</strong>
          </article>
          <article>
            <span>{t('account.history.bestSquat')}</span>
            <strong>{formatKg(stats.best.squat, locale)}</strong>
          </article>
          <article>
            <span>{t('account.history.bestBench')}</span>
            <strong>{formatKg(stats.best.bench, locale)}</strong>
          </article>
          <article>
            <span>{t('account.history.bestDeadlift')}</span>
            <strong>{formatKg(stats.best.deadlift, locale)}</strong>
          </article>
          <article>
            <span>{t('account.history.bestTotal')}</span>
            <strong>{formatKg(stats.best.total, locale)}</strong>
          </article>
          <article>
            <span>{t('account.history.bestDots')}</span>
            <strong>{formatDots(stats.best.dots, locale)}</strong>
          </article>
        </div>
      ) : null}

      {evolution.length >= 2 ? (
        <div className="account-history-series" aria-label={t('account.history.evolutionAria')}>
          <p className="account-history-series__title">{t('account.history.evolutionTitle')}</p>
          {evolution.map((point) => (
            <div key={point.eventSlug ?? point.eventTitle} className="account-history-series__bar">
              <span>{point.eventTitle}</span>
              <span className="account-history-series__track" aria-hidden>
                <span
                  className="account-history-series__fill"
                  style={{ width: `${evolutionMax ? (point.mark / evolutionMax) * 100 : 0}%` }}
                />
              </span>
              <strong>{formatKg(point.mark, locale)}</strong>
            </div>
          ))}
        </div>
      ) : null}

      {comparison ? (
        <p className="account-history-compare">
          {t('account.history.compare', {
            latest: comparison.latest.eventTitle,
            previous: comparison.previous.eventTitle,
            delta: formatDelta(comparison.totalDelta, locale),
          })}
        </p>
      ) : null}

      {registrations.length ? (
        <div className="account-history-list">
          {registrations.map((item) => {
            const result = findMeetResultForRegistration(visibleResults, item)
            const hiddenBySeason =
              season !== 'all' && findMeetResultForRegistration(results, item) && !result
            const lifts = [
              ['squat', result?.bestSquatKg],
              ['bench', result?.bestBenchKg],
              ['deadlift', result?.bestDeadliftKg],
              ['total', result?.totalKg],
            ]
            return (
              <article key={item.id} className="account-history-meet">
                <header className="account-history-meet__head">
                  <div>
                    <p>
                      {item.division} · {item.category}
                    </p>
                    <h3>{item.event}</h3>
                  </div>
                  <StatusPill value={item.status} />
                </header>
                <dl className="account-history-score">
                  {lifts.map(([lift, value]) => {
                    const hasMark = Number(value) > 0
                    return (
                      <div key={lift} className={lift === 'total' && hasMark ? 'is-mark' : ''}>
                        <dt>{t(`pages.records.lifts.${lift}`)}</dt>
                        <dd>{formatKg(value, locale)}</dd>
                      </div>
                    )
                  })}
                </dl>
                {result ? (
                  <>
                    <p className="account-history-list__result">
                      {result.official === false
                        ? t('account.history.provisionalResult')
                        : t('account.history.officialResult')}
                      {result.bodyweightKg ? ` · ${formatKg(result.bodyweightKg, locale)}` : ''}
                      {result.dots
                        ? ` · ${t('account.history.dotsValue', { dots: formatDots(result.dots, locale) })}`
                        : ''}
                      {result.place ? ` · ${t('account.history.place', { place: result.place })}` : ''}
                    </p>
                    {result.eventSlug && typeof onNavigate === 'function' ? (
                      <button
                        type="button"
                        className="account-history-list__sheet"
                        onClick={() => onNavigate('results', { meet: result.eventSlug })}
                      >
                        {t('account.history.openSheet')}
                      </button>
                    ) : null}
                  </>
                ) : hiddenBySeason ? null : resultsPhase === 'ready' ? (
                  <p className="account-history-list__result">{t('account.history.noOfficialResult')}</p>
                ) : null}
              </article>
            )
          })}
        </div>
      ) : (
        <div className="account-empty">
          <p className="account-empty__title">{t('account.history.emptyTitle')}</p>
          <p className="account-empty__lead">{t('account.history.emptyLead')}</p>
          {typeof onNavigateSection === 'function' ? (
            <button
              type="button"
              className="account-empty__action"
              onClick={() => onNavigateSection('account-events')}
            >
              {t('account.history.emptyAction')}
            </button>
          ) : null}
        </div>
      )}
      {athleteRegistrations.length ? <OfficialDocumentsPanel /> : null}
    </section>
  )
}
