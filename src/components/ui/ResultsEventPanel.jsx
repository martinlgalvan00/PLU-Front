import { useEffect, useId, useMemo, useState } from 'react'
import { X } from 'lucide-react'
import ResultsTopThree from './ResultsTopThree.jsx'
import Reveal from './Reveal.jsx'
import useMeetResults from '../../hooks/useMeetResults.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatShortDate } from '../../lib/format.js'
import MotionContentSwap from '../../motion/MotionContentSwap.tsx'
import {
  buildDivisionNav,
  filterDivisionNav,
  getDivisionGroupOptions,
  getDivisionSexOptions,
} from '../../services/resultsService.js'

function formatKg(value) {
  if (value == null) return '—'
  return Number.isInteger(value) ? String(value) : value.toFixed(1).replace('.0', '')
}

function formatWeight(value) {
  return value == null ? '—' : `${formatKg(value)} kg`
}

function formatAwardScore(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  return number.toFixed(1)
}

function FilterGroup({ ariaLabel, className, options, value, onChange }) {
  return (
    <div className={className} role="group" aria-label={ariaLabel}>
      {options.map(([key, label]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          className={`results-sheet-filter${value === key ? ' is-active' : ''}`}
          onClick={() => onChange(key)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

export default function ResultsEventPanel({ entry, onClose }) {
  const { locale, t } = useI18n()
  const { results, phase } = useMeetResults(entry)
  const baseId = useId()
  const [sexFilter, setSexFilter] = useState('all')
  const [groupFilter, setGroupFilter] = useState('all')
  const showStatus = !results && phase !== 'ready'

  const navItems = useMemo(() => buildDivisionNav(results?.divisions ?? []), [results])
  const sexOptions = useMemo(() => getDivisionSexOptions(navItems, t), [navItems, t])
  const groupOptions = useMemo(() => getDivisionGroupOptions(navItems, t), [navItems, t])
  const visibleItems = useMemo(
    () => filterDivisionNav(navItems, { sex: sexFilter, group: groupFilter }),
    [navItems, sexFilter, groupFilter],
  )

  useEffect(() => {
    setSexFilter('all')
    setGroupFilter('all')
  }, [entry.slug])

  useEffect(() => {
    if (groupFilter === 'all') return
    const stillVisible = filterDivisionNav(navItems, { sex: sexFilter }).some(
      (item) => item.group === groupFilter,
    )
    if (!stillVisible) setGroupFilter('all')
  }, [groupFilter, navItems, sexFilter])

  if (!results && !showStatus) return null

  const showNav = Boolean(sexOptions || groupOptions)
  const filterKey = `${sexFilter}|${groupFilter}`
  const eventDate = entry.dateISO ? formatShortDate(entry.dateISO, locale) : null
  const awards = results?.awards ?? {}
  const awardItems = [
    awards.bestLifter ? ['awardsBestLifter', awards.bestLifter] : null,
    awards.bestTeam ? ['awardsBestTeam', awards.bestTeam] : null,
  ].filter(Boolean)

  return (
    <div
      className="results-sheet"
      role="region"
      aria-label={t('pages.results.detailAria', { event: entry.title })}
    >
      <header className="results-sheet__head">
        <p className="results-sheet__kicker">
          <span>{t('pages.results.detailEyebrow')}</span>
          {eventDate ? <span className="results-sheet__date">{eventDate}</span> : null}
        </p>
        <button
          type="button"
          className="results-sheet__close"
          aria-label={t('pages.results.detailClose')}
          onClick={onClose}
        >
          <X size={16} aria-hidden />
        </button>
      </header>

      {showStatus ? (
        <p className="results-sheet__status" role="status">
          {phase === 'error' ? t('pages.results.sheetError') : t('pages.results.sheetLoading')}
        </p>
      ) : (
        <>
          {results.podium?.length || awardItems.length ? (
            <Reveal className="results-sheet__highlights" delay={60} distance={10}>
              {results.podium?.length ? (
                <div className="results-sheet__top">
                  <h4 className="results-sheet__label">{t('pages.results.podiumEyebrow')}</h4>
                  <ResultsTopThree
                    results={results.podium}
                    label={t('pages.results.podiumEyebrow')}
                  />
                </div>
              ) : null}

              {awardItems.length ? (
                <dl className="results-sheet__awards">
                  {awardItems.map(([key, award]) => (
                    <div key={key} className="results-sheet__award">
                      <dt>{t(`pages.results.${key}`)}</dt>
                      <dd>
                        <span className="results-sheet__award-name">{award.name}</span>
                        <span className="results-sheet__award-score">
                          {formatAwardScore(award.score)}
                        </span>
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </Reveal>
          ) : null}

          {showNav ? (
            <div className="results-sheet__nav">
              <p className="results-sheet__label">
                {t('pages.results.divisionsNavLabel')}
                <span className="results-sheet__nav-count">
                  {t('pages.results.divisionsCount', {
                    shown: visibleItems.length,
                    total: navItems.length,
                  })}
                </span>
              </p>
              <div className="results-sheet__filters">
                {groupOptions ? (
                  <FilterGroup
                    ariaLabel={t('pages.results.divisionsNavAria')}
                    className="results-sheet__groups"
                    options={groupOptions}
                    value={groupFilter}
                    onChange={setGroupFilter}
                  />
                ) : null}
                {sexOptions ? (
                  <FilterGroup
                    ariaLabel={t('pages.results.divisionSexAria')}
                    className="results-sheet__sex"
                    options={sexOptions}
                    value={sexFilter}
                    onChange={setSexFilter}
                  />
                ) : null}
              </div>
            </div>
          ) : null}

          <MotionContentSwap swapKey={filterKey} className="results-sheet__divisions">
            {visibleItems.length === 0 ? (
              <p className="results-sheet__empty">{t('pages.results.divisionsEmpty')}</p>
            ) : (
              visibleItems.map((item) => (
                <section
                  key={item.id}
                  id={`${baseId}-${item.id}`}
                  className="results-division"
                  aria-labelledby={`${baseId}-${item.id}-title`}
                >
                  <div className="results-division__head">
                    <h4 id={`${baseId}-${item.id}-title`} className="results-division__title">
                      {item.name}
                    </h4>
                    <span className="results-division__count">
                      {item.lifterCount === 1
                        ? t('pages.results.liftersCount_one', { count: item.lifterCount })
                        : t('pages.results.liftersCount_other', { count: item.lifterCount })}
                    </span>
                  </div>
                  <div className="results-lifters-table-wrap">
                    <table className="results-lifters-table">
                      <thead>
                        <tr>
                          <th scope="col" className="results-lifters-table__place">
                            {t('pages.results.tablePlace')}
                          </th>
                          <th scope="col">{t('pages.results.tableAthlete')}</th>
                          <th scope="col" className="results-lifters-table__lift">
                            {t('pages.results.tableBw')}
                          </th>
                          <th scope="col" className="results-lifters-table__lift">
                            {t('pages.results.tableSquat')}
                          </th>
                          <th scope="col" className="results-lifters-table__lift">
                            {t('pages.results.tableBench')}
                          </th>
                          <th scope="col" className="results-lifters-table__lift">
                            {t('pages.results.tableDeadlift')}
                          </th>
                          <th scope="col" className="results-lifters-table__total">
                            {t('pages.results.tableTotal')}
                          </th>
                          <th scope="col" className="results-lifters-table__dots">
                            {t('pages.results.tableDots')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {item.division.lifters.map((lifter) => (
                          <tr
                            key={`${item.name}-${lifter.name}`}
                            className={lifter.place === 1 ? 'is-winner' : undefined}
                          >
                            <td className="results-lifters-table__place">{lifter.place}</td>
                            <th scope="row" className="results-lifters-table__name">
                              <span>{lifter.name}</span>
                              <span className="results-lifters-table__lifts">
                                {t('pages.results.tableBw')} {formatKg(lifter.bodyweight)} ·{' '}
                                {t('pages.results.tableSquat')} {formatKg(lifter.squat)} ·{' '}
                                {t('pages.results.tableBench')} {formatKg(lifter.bench)} ·{' '}
                                {t('pages.results.tableDeadlift')} {formatKg(lifter.deadlift)}
                              </span>
                            </th>
                            <td className="results-lifters-table__lift">
                              {formatWeight(lifter.bodyweight)}
                            </td>
                            <td className="results-lifters-table__lift">
                              {formatWeight(lifter.squat)}
                            </td>
                            <td className="results-lifters-table__lift">
                              {formatWeight(lifter.bench)}
                            </td>
                            <td className="results-lifters-table__lift">
                              {formatWeight(lifter.deadlift)}
                            </td>
                            <td className="results-lifters-table__total">
                              {formatWeight(lifter.total)}
                            </td>
                            <td className="results-lifters-table__dots">
                              {lifter.dots?.toFixed(1) ?? '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              ))
            )}
          </MotionContentSwap>
        </>
      )}
    </div>
  )
}
