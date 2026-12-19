import { useEffect, useRef } from 'react'
import { AnimatePresence, m } from 'motion/react'
import { ArrowRight, ChevronDown } from 'lucide-react'
import ResultsEventPanel from './ResultsEventPanel.jsx'
import PitbullBrandMark from './PitbullBrandMark.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { isPitbullClassicEvent } from '../../lib/eventNavigation.js'
import { hasEventResults } from '../../services/resultsService.js'
import MotionContentSwap from '../../motion/MotionContentSwap.tsx'
import { MOTION_DURATION } from '../../motion/tokens.ts'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'

function formatArchiveDate(dateISO, locale) {
  const date = new Date(`${dateISO}T12:00:00`)
  const month = date
    .toLocaleDateString(locale === 'en' ? 'en-US' : 'es-AR', { month: 'short' })
    .replace('.', '')
  return { day: date.getDate(), month, year: date.getFullYear() }
}

function todayISO() {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

/** Agrupa por año respetando el orden ya elegido (recientes o antiguos). */
function groupBySeason(entries) {
  const seasons = []
  for (const entry of entries) {
    const year = String(entry.dateISO ?? '').slice(0, 4) || '—'
    const last = seasons.at(-1)
    if (last?.year === year) last.entries.push(entry)
    else seasons.push({ year, entries: [entry] })
  }
  return seasons
}

function ResultsArchiveRow({ entry, isExpanded, onSelect, onNavigate, t, locale, showYear }) {
  const { reducedMotion } = useMotionConfig()
  const isPublished = entry.resultsStatus === 'published'
  const canShowResults =
    isPublished && (entry.resultsSource === 'sheet' || hasEventResults(entry.slug))
  const isPitbull = isPitbullClassicEvent(entry) || String(entry.slug ?? '').includes('pitbull')
  const isUpcoming = !isPublished && Boolean(entry.dateISO) && entry.dateISO >= todayISO()
  const opensEvent = !canShowResults && Boolean(entry.slug)
  const { day, month, year } = formatArchiveDate(entry.dateISO, locale)
  const itemRef = useRef(null)
  const panelId = `results-sheet-${entry.slug}`

  // Al abrir, la fila sube al tope y la planilla se despliega a la vista
  // (también cuando se abre desde el destacado, lejos de la fila).
  useEffect(() => {
    if (!isExpanded || !itemRef.current) return
    itemRef.current.scrollIntoView({
      behavior: reducedMotion ? 'auto' : 'smooth',
      block: 'start',
    })
  }, [isExpanded, reducedMotion])

  function activate() {
    if (canShowResults) onSelect(entry.slug)
    else if (opensEvent) onNavigate?.('events', { eventSlug: entry.slug })
  }

  function handleAction(event) {
    event.stopPropagation()
    activate()
  }

  const status = isPublished ? 'published' : isUpcoming ? 'upcoming' : 'preparing'
  const statusLabel = isPublished
    ? t('pages.results.listPublished')
    : isUpcoming
      ? t('pages.results.listNext')
      : t('pages.results.listPreparing')

  const rowClass = [
    'results-archive-row',
    entry.featured ? 'results-archive-row--featured' : '',
    isPitbull ? 'results-archive-row--pitbull' : '',
    isPublished ? 'results-archive-row--published' : '',
    canShowResults || opensEvent ? 'results-archive-row--interactive' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <li
      ref={itemRef}
      className={`results-archive-item${isExpanded ? ' results-archive-item--expanded' : ''}`}
    >
      {/* Click en toda la fila como atajo de mouse; el teclado usa el botón. */}
      <div className={rowClass} onClick={canShowResults || opensEvent ? activate : undefined}>
        <time className="results-archive-row__date" dateTime={entry.dateISO}>
          <span className="results-archive-row__day">{day}</span>
          <span className="results-archive-row__month">
            {month}
            {showYear ? <span className="results-archive-row__year"> {year}</span> : null}
          </span>
        </time>

        <div className="results-archive-row__main">
          {isPitbull ? (
            <>
              <PitbullBrandMark size="sm" label={entry.title} />
              <h3 className="results-archive-row__title visually-hidden">{entry.title}</h3>
            </>
          ) : (
            <h3 className="results-archive-row__title">{entry.title}</h3>
          )}
          <p className="results-archive-row__meta">
            {[entry.venue, entry.location].filter(Boolean).join(' · ')}
          </p>
        </div>

        <span className={`results-status results-status--${status}`}>{statusLabel}</span>

        <div className="results-archive-row__action-slot">
          {canShowResults ? (
            <button
              type="button"
              className="results-archive-row__action"
              aria-expanded={isExpanded}
              aria-controls={isExpanded ? panelId : undefined}
              onClick={handleAction}
            >
              {isExpanded ? t('pages.results.listHideResults') : t('pages.results.listViewResults')}
              <ChevronDown size={15} aria-hidden className="results-archive-row__chevron" />
            </button>
          ) : opensEvent ? (
            <button type="button" className="results-archive-row__action" onClick={handleAction}>
              {t('pages.results.listViewEvent')}
              <ArrowRight size={15} aria-hidden className="results-archive-row__arrow" />
            </button>
          ) : null}
        </div>
      </div>

      <AnimatePresence initial={false}>
        {isExpanded && canShowResults ? (
          <m.div
            id={panelId}
            className="results-archive-item__panel"
            initial={reducedMotion ? false : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
            transition={{
              duration: reducedMotion ? 0 : MOTION_DURATION.slow,
              ease: [0.22, 1, 0.36, 1],
              opacity: { duration: reducedMotion ? 0 : MOTION_DURATION.base },
            }}
          >
            <ResultsEventPanel entry={entry} onClose={() => onSelect(entry.slug)} />
          </m.div>
        ) : null}
      </AnimatePresence>

      {isExpanded && !canShowResults ? (
        <p className="results-archive-item__pending" role="status">
          {t('pages.results.sheetPreparing')}
        </p>
      ) : null}
    </li>
  )
}

export default function ResultsArchiveList({
  entries,
  groupByYear = true,
  listKey = 'default',
  onNavigate,
  selectedSlug,
  onSelect,
}) {
  const { locale, t } = useI18n()

  function renderRows(list, showYear) {
    return (
      <ol className="results-archive-list">
        {list.map((entry) => (
          <ResultsArchiveRow
            key={entry.slug}
            entry={entry}
            isExpanded={selectedSlug === entry.slug}
            locale={locale}
            onNavigate={onNavigate}
            onSelect={onSelect}
            showYear={showYear}
            t={t}
          />
        ))}
      </ol>
    )
  }

  return (
    <MotionContentSwap swapKey={listKey} className="results-archive-swap">
      {!entries.length ? (
        <div className="results-filter-empty" role="status">
          <p className="results-filter-empty__title">{t('pages.results.emptyNoMatchesTitle')}</p>
          <p className="results-filter-empty__desc">{t('pages.results.emptyNoMatchesDesc')}</p>
        </div>
      ) : groupByYear ? (
        groupBySeason(entries).map((season) => (
          <section
            key={season.year}
            className="results-season"
            aria-labelledby={`results-season-${season.year}`}
          >
            <header className="results-season__head">
              <h2 id={`results-season-${season.year}`} className="results-season__year">
                {season.year}
              </h2>
              <span className="results-season__count">
                {season.entries.length === 1
                  ? t('pages.results.eventCount_one', { count: 1 })
                  : t('pages.results.eventCount_other', { count: season.entries.length })}
              </span>
            </header>
            {renderRows(season.entries, false)}
          </section>
        ))
      ) : (
        renderRows(entries, true)
      )}
    </MotionContentSwap>
  )
}
