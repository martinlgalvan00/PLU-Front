import { ArrowDown } from 'lucide-react'
import Button from './Button.jsx'
import ResultsTopThree from './ResultsTopThree.jsx'
import useMeetResults from '../../hooks/useMeetResults.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatShortDate } from '../../lib/format.js'

/** Último meet con planilla publicada: el protagonista de /resultados. */
export default function ResultsSpotlight({ entry, onOpen }) {
  const { locale, t } = useI18n()
  const { results } = useMeetResults(entry)
  const divisions = results?.divisions ?? []
  const lifters = divisions.reduce((sum, division) => sum + (division.lifters?.length ?? 0), 0)
  const place = [entry.venue, entry.location].filter(Boolean).join(' · ')

  return (
    <section className="results-spotlight" aria-labelledby="results-spotlight-title">
      <div className="results-spotlight__copy">
        <p className="results-spotlight__eyebrow">{t('pages.results.spotlightEyebrow')}</p>
        <h2 id="results-spotlight-title" className="results-spotlight__title">
          {entry.title}
        </h2>
        <p className="results-spotlight__meta">
          {entry.dateISO ? (
            <time dateTime={entry.dateISO}>{formatShortDate(entry.dateISO, locale)}</time>
          ) : null}
          {place ? <span>{place}</span> : null}
        </p>

        {divisions.length ? (
          <dl className="results-spotlight__stats">
            <div>
              <dt>{t('pages.results.divisionsNavLabel')}</dt>
              <dd>{divisions.length}</dd>
            </div>
            <div>
              <dt>{t('pages.results.spotlightLifters')}</dt>
              <dd>{lifters}</dd>
            </div>
          </dl>
        ) : null}

        <Button className="results-spotlight__cta" onClick={() => onOpen(entry.slug)}>
          {t('pages.results.spotlightCta')}
          <ArrowDown size={16} aria-hidden />
        </Button>
      </div>

      {results?.podium?.length ? (
        <div className="results-spotlight__top">
          <p className="results-spotlight__label" aria-hidden>
            {t('pages.results.podiumEyebrow')}
          </p>
          <ResultsTopThree
            className="results-top--spotlight"
            label={t('pages.results.podiumEyebrow')}
            results={results.podium}
          />
        </div>
      ) : null}
    </section>
  )
}
