import { useEffect, useState } from 'react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { getPublishedMeetCompetition } from '../../services/meetResultsService.js'

function formatScore(value) {
  if (value == null || Number.isNaN(Number(value))) return '—'
  return Number(value).toFixed(1)
}

/**
 * Competencia publicada en el resumen de Analítica. Solo planillas publicadas:
 * un borrador no entra, y estas cifras no se mezclan con el tráfico del sitio.
 */
export default function PublishedMeetCompetition({ onOpenEvent }) {
  const { t } = useI18n()
  const [summary, setSummary] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    getPublishedMeetCompetition()
      .then((result) => {
        if (!cancelled) setSummary(result)
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError?.message || t('admin.analytics.competition.unavailable'))
      })
    return () => {
      cancelled = true
    }
  }, [t])

  if (error) {
    return <p className="admin-analytics__empty">{t('admin.analytics.competition.unavailable')}</p>
  }
  if (!summary) return null
  if (!summary.publishedMeets) {
    return (
      <section className="admin-analytics__block admin-analytics__competition" aria-labelledby="analytics-competition">
        <h3 id="analytics-competition">{t('admin.analytics.competition.title')}</h3>
        <p>{t('admin.analytics.competition.empty')}</p>
      </section>
    )
  }

  const best = summary.bestCoefficient
  const meets = [...(summary.meets ?? [])].sort((left, right) => {
    const leftBest = left.slug === best?.eventSlug ? 1 : 0
    const rightBest = right.slug === best?.eventSlug ? 1 : 0
    if (leftBest !== rightBest) return rightBest - leftBest
    return (Number(right.bestCoefficient?.score) || 0) - (Number(left.bestCoefficient?.score) || 0)
  })
  return (
    <section className="admin-analytics__block admin-analytics__competition" aria-labelledby="analytics-competition">
      <h3 id="analytics-competition">{t('admin.analytics.competition.title')}</h3>
      <p>
        {t('admin.analytics.competition.subtitle')}{' '}
        {t(
          summary.publishedMeets === 1
            ? 'admin.analytics.competition.summaryOne'
            : 'admin.analytics.competition.summaryOther',
          { meets: summary.publishedMeets, athletes: summary.athletes },
        )}
      </p>
      {meets.length ? (
        <ul className="admin-analytics__competition-meets">
          {meets.map((meet) => {
            const coefficient = meet.bestCoefficient
            const totalKg = coefficient?.totalKg
            return (
              <li key={meet.slug} className={meet.slug === best?.eventSlug ? 'is-best' : undefined}>
                <div className="admin-analytics__competition-score">
                  <p>{t('admin.analytics.competition.best')}</p>
                  <strong>{coefficient?.score != null ? formatScore(coefficient.score) : '—'}</strong>
                </div>
                <div className="admin-analytics__competition-who">
                  <strong>{coefficient?.athleteName || meet.title}</strong>
                  <span>{meet.title}</span>
                  <span>
                    {t('admin.analytics.competition.meetAthletes', { count: meet.athletes })}
                    {totalKg != null
                      ? ` · ${t('admin.analytics.competition.meetTotal', { kg: totalKg })}`
                      : ''}
                  </span>
                </div>
                {onOpenEvent ? (
                  <button
                    type="button"
                    className="btn btn--small btn--outline"
                    onClick={() => onOpenEvent(meet.slug)}
                  >
                    {t('admin.analytics.competition.open')}
                  </button>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}
