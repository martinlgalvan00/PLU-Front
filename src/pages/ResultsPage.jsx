import '../styles/pages/design-phase2.css'
import '../styles/pages/results.css'
import { useEffect, useMemo, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import PluPageHero from '../components/layout/PluPageHero.jsx'
import Button from '../components/ui/Button.jsx'
import Reveal from '../components/ui/Reveal.jsx'
import ResultsArchiveList from '../components/ui/ResultsArchiveList.jsx'
import ResultsArchiveToolbar from '../components/ui/ResultsArchiveToolbar.jsx'
import ResultsSpotlight from '../components/ui/ResultsSpotlight.jsx'
import { useI18n } from '../i18n/I18nProvider.jsx'
import { UPCOMING_EVENTS } from '../lib/events.js'
import { useResource } from '../lib/resourceCache.js'
import { PUBLIC_RESOURCES } from '../services/publicViewData.js'
import ListSkeleton from '../components/ui/ListSkeleton.jsx'
import {
  filterResultsArchive,
  getResultsArchive,
  getResultsFilters,
  getResultsSorts,
  getResultsSummary,
  sortResultsArchive,
} from '../services/resultsService.js'

// Sin nota de "Exportación": prometía descargar CSV/XLSX por evento y el sitio
// público no ofrece ninguna descarga de resultados.
const ABOUT_NOTES = ['normalization', 'pluUsa']

export default function ResultsPage({ onNavigate, events = UPCOMING_EVENTS }) {
  const { locale, t } = useI18n()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState('recent')
  const [selectedSlug, setSelectedSlug] = useState(null)
  // Caché de la visita: volver a Resultados (o llegar desde un link precargado)
  // pinta el archivo al instante y lo actualiza detrás.
  const published = useResource(
    PUBLIC_RESOURCES.publishedResults.key,
    PUBLIC_RESOURCES.publishedResults.fetcher,
    { maxAgeMs: PUBLIC_RESOURCES.publishedResults.maxAgeMs },
  )
  const publishedSlugs = useMemo(
    () => (Array.isArray(published.data?.slugs) ? published.data.slugs : []),
    [published.data],
  )
  const slugsSettled = published.status !== 'loading'

  function handleSelectSlug(slug) {
    setSelectedSlug((current) => (current === slug ? null : slug))
  }

  /** Desde el destacado: abre la planilla en el archivo aunque un filtro la escondiera. */
  function openFromSpotlight(slug) {
    setFilter('all')
    setQuery('')
    setSelectedSlug(slug)
  }

  const resultsFilters = useMemo(() => getResultsFilters(t), [t])
  const resultsSorts = useMemo(() => getResultsSorts(t), [t])

  const archive = useMemo(
    () => getResultsArchive(events, publishedSlugs),
    [events, publishedSlugs],
  )
  const summary = useMemo(() => getResultsSummary(archive), [archive])
  const latestPublished = useMemo(
    () => sortResultsArchive(archive.filter((entry) => entry.resultsStatus === 'published'))[0],
    [archive],
  )

  const filteredEvents = useMemo(() => {
    const filtered = filterResultsArchive(archive, { query, filter })
    return sortResultsArchive(filtered, sort, locale)
  }, [archive, filter, query, sort, locale])

  useEffect(() => {
    if (selectedSlug && !filteredEvents.some((entry) => entry.slug === selectedSlug)) {
      setSelectedSlug(null)
    }
  }, [filteredEvents, selectedSlug])

  const loading = archive.length === 0 && !slugsSettled
  const listKey = `${filter}:${sort}:${query.trim().toLowerCase()}`

  return (
    <main className="page page--design page--plu-ref results-page">
      <PluPageHero
        compact
        material="steel"
        align="start"
        breadcrumbLabel={t('pages.results.heroBreadcrumb')}
        chapter={t('pages.results.heroChapter')}
        description={t('pages.results.heroDesc')}
        onHome={() => onNavigate?.('home')}
        title={t('pages.results.heroTitle')}
      />

      <div className="results-page__inner">
        {loading ? (
          <ListSkeleton rows={4} label={t('pages.results.archiveLoading')} />
        ) : latestPublished ? (
          <Reveal>
            <ResultsSpotlight entry={latestPublished} onOpen={openFromSpotlight} />
          </Reveal>
        ) : (
          <Reveal>
            <section className="results-awaiting" aria-labelledby="results-awaiting-title">
              <h2 id="results-awaiting-title" className="results-awaiting__title">
                {t('pages.results.emptyPublishedTitle')}
              </h2>
              <p className="results-awaiting__text">{t('pages.results.emptyPublishedDesc')}</p>
              <div className="results-awaiting__actions">
                <Button onClick={() => onNavigate?.('events')}>
                  {t('pages.results.emptyPublishedCtaCalendar')}
                  <ArrowRight size={16} aria-hidden />
                </Button>
                <button
                  type="button"
                  className="results-text-link"
                  onClick={() => onNavigate?.('members')}
                >
                  {t('pages.results.emptyPublishedCtaMembers')}
                  <ArrowRight size={14} aria-hidden />
                </button>
              </div>
            </section>
          </Reveal>
        )}

        {summary.total > 0 ? (
          <section className="results-archive" aria-label={t('pages.results.archiveAria')}>
            <ResultsArchiveToolbar
              count={filteredEvents.length}
              filter={filter}
              filters={resultsFilters}
              layout="page"
              query={query}
              showCount
              sort={sort}
              sorts={resultsSorts}
              onFilterChange={setFilter}
              onQueryChange={setQuery}
              onSortChange={setSort}
            />
            <ResultsArchiveList
              entries={filteredEvents}
              groupByYear={sort !== 'name'}
              listKey={listKey}
              onNavigate={onNavigate}
              onSelect={handleSelectSlug}
              selectedSlug={selectedSlug}
            />
          </section>
        ) : null}
      </div>

      <section className="results-about" aria-labelledby="results-about-title">
        <div className="results-about__inner">
          <h2 id="results-about-title" className="results-about__title">
            {t('pages.results.aboutTitle')}
          </h2>
          <dl className="results-about__list">
            {ABOUT_NOTES.map((key) => (
              <div key={key} className="results-about__item">
                <dt>{t(`pages.results.notes.${key}.title`)}</dt>
                <dd>{t(`pages.results.notes.${key}.text`)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
    </main>
  )
}
