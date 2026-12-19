import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import {
  MEET_RESULTS_PAGE_SIZE,
  filterMeetResultRows,
  meetResultDivisions,
  meetResultRowGaps,
  paginateMeetResultRows,
  sortMeetResultRows,
} from '../../lib/adminMeetResultsView.js'
import {
  getEventResults,
  importEventResults,
  importOpenPowerliftingResults,
  listOpenPowerliftingMeets,
  proposeRecordsFromPublishedSheet,
  publishEventResults,
  unpublishEventResults,
} from '../../services/meetResultsService.js'

function formatKg(value) {
  if (value == null || Number.isNaN(Number(value))) return '—'
  const number = Number(value)
  return Number.isInteger(number) ? `${number} kg` : `${number.toFixed(1)} kg`
}

function formatScore(value) {
  if (value == null || Number.isNaN(Number(value))) return '—'
  return Number(value).toFixed(1)
}

function AthleteResultRows({ row, open, gaps, t, onToggle }) {
  return (
    <Fragment>
      <tr>
        <td>{row.place ?? '—'}</td>
        <td>
          <button type="button" className="admin-event-results__athlete" onClick={onToggle}>
            {row.athleteName}
          </button>
        </td>
        <td>{row.division || '—'}</td>
        <td>{formatKg(row.bestSquatKg)}</td>
        <td>{formatKg(row.bestBenchKg)}</td>
        <td>{formatKg(row.bestDeadliftKg)}</td>
        <td className="admin-event-results__total">{formatKg(row.totalKg)}</td>
        <td>{formatScore(row.dots)}</td>
        <td>{formatScore(row.score)}</td>
      </tr>
      {open ? (
        <tr className="admin-event-results__detail">
          <td colSpan={9}>
            {t('admin.eventResults.athleteDetail', {
              category: row.category || '—',
              bodyweight: formatKg(row.bodyweightKg),
              equipment: row.equipment || '—',
              age: row.age ?? '—',
              coefficient: formatScore(row.score),
            })}
            {gaps.length
              ? ` · ${gaps.map((gap) => t(`admin.eventResults.gap.${gap}`)).join(' · ')}`
              : ` · ${t('admin.eventResults.athleteClear')}`}
          </td>
        </tr>
      ) : null}
    </Fragment>
  )
}

function sheetStatus(payload, preview) {
  if (preview) return payload?.sheet?.status === 'published' ? 'preview-published' : 'preview'
  return payload?.sheet?.status ?? 'empty'
}

export default function AdminEventResults({ event, canWrite = false }) {
  const { t } = useI18n()
  const fileRef = useRef(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState(false)
  const [payload, setPayload] = useState(null)
  const [csv, setCsv] = useState('')
  const [fileName, setFileName] = useState('')
  const [confirmReplace, setConfirmReplace] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [query, setQuery] = useState('')
  const [sex, setSex] = useState('all')
  const [division, setDivision] = useState('all')
  const [sort, setSort] = useState('place')
  const [page, setPage] = useState(1)
  const [oplMeets, setOplMeets] = useState([])
  const [oplMeetId, setOplMeetId] = useState('')
  const [oplError, setOplError] = useState('')
  const [previewMeetId, setPreviewMeetId] = useState('')
  const [openAthlete, setOpenAthlete] = useState('')
  const [recordNote, setRecordNote] = useState('')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    setPreview(false)
    setCsv('')
    setFileName('')
    setConfirmReplace(false)
    setQuery('')
    setSex('all')
    setDivision('all')
    setSort('place')
    setPage(1)
    setOplMeetId('')
    setOplError('')
    setPreviewMeetId('')
    setOpenAthlete('')
    setRecordNote('')
    getEventResults(event.slug)
      .then((result) => {
        if (!cancelled) setPayload(result)
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError?.message || t('admin.eventResults.loadFailed'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [event.slug, t])

  useEffect(() => {
    if (!canWrite) return undefined
    let cancelled = false
    listOpenPowerliftingMeets(event.slug)
      .then((result) => {
        if (cancelled) return
        setOplMeets(Array.isArray(result?.meets) ? result.meets : [])
        setOplMeetId(result?.suggestedMeetId || '')
        setOplError('')
      })
      .catch((loadError) => {
        if (!cancelled) {
          setOplMeets([])
          setOplError(loadError?.message || t('admin.eventResults.oplFailed'))
        }
      })
    return () => {
      cancelled = true
    }
  }, [canWrite, event.slug, t])

  async function readFile(file) {
    if (!file) return
    const text = await file.text()
    setCsv(text)
    setFileName(file.name)
    setBusy(true)
    setError('')
    setConfirmReplace(false)
    try {
      const result = await importEventResults(event.slug, { csv: text, apply: false })
      setPreviewMeetId('')
      setPayload(result)
      setPreview(true)
      setPage(1)
      setOpenAthlete('')
    } catch (importError) {
      setError(importError?.message || t('admin.eventResults.importFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function previewOpenPowerlifting() {
    if (!oplMeetId) return
    setBusy(true)
    setError('')
    setConfirmReplace(false)
    setRecordNote('')
    try {
      const result = await importOpenPowerliftingResults(event.slug, {
        meetId: oplMeetId,
        apply: false,
      })
      setCsv('')
      setFileName('')
      setPreviewMeetId(oplMeetId)
      setPayload(result)
      setPreview(true)
      setPage(1)
      setOpenAthlete('')
    } catch (importError) {
      setError(importError?.message || t('admin.eventResults.importFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function confirmImport() {
    if (!csv && !previewMeetId) return
    setBusy(true)
    setError('')
    try {
      const result = csv
        ? await importEventResults(event.slug, { csv, apply: true })
        : await importOpenPowerliftingResults(event.slug, { meetId: previewMeetId, apply: true })
      setPayload(result)
      setPreview(false)
      setCsv('')
      setFileName('')
      setPreviewMeetId('')
      setConfirmReplace(false)
      setPage(1)
    } catch (importError) {
      setError(importError?.message || t('admin.eventResults.importFailed'))
    } finally {
      setBusy(false)
    }
  }

  function requestSave() {
    if (payload?.sheet?.status === 'published') {
      setConfirmReplace(true)
      return
    }
    void confirmImport()
  }

  async function discardPreview() {
    setBusy(true)
    setError('')
    try {
      const result = await getEventResults(event.slug)
      setPayload(result)
      setPreview(false)
      setCsv('')
      setFileName('')
      setPreviewMeetId('')
      setConfirmReplace(false)
      setPage(1)
    } catch (loadError) {
      setError(loadError?.message || t('admin.eventResults.loadFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function publishSheet() {
    setBusy(true)
    setError('')
    try {
      const result = await publishEventResults(event.slug)
      setPayload(result)
    } catch (publishError) {
      setError(publishError?.message || t('admin.eventResults.publishFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function proposeRecords() {
    setBusy(true)
    setError('')
    setRecordNote('')
    try {
      const summary = await proposeRecordsFromPublishedSheet(event.slug)
      setRecordNote(
        t('admin.eventResults.recordsProposed', {
          proposed: summary?.proposed ?? 0,
          duplicates: summary?.duplicates ?? 0,
          skipped: summary?.skipped ?? 0,
        }),
      )
    } catch (scanError) {
      setError(scanError?.message || t('admin.eventResults.recordsFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function unpublishSheet() {
    setBusy(true)
    setError('')
    try {
      const result = await unpublishEventResults(event.slug)
      setPayload(result)
    } catch (unpublishError) {
      setError(unpublishError?.message || t('admin.eventResults.unpublishFailed'))
    } finally {
      setBusy(false)
    }
  }

  const rows = useMemo(() => payload?.rows ?? payload?.awards?.sheet ?? [], [payload])
  const awards = payload?.awards
  const analytics = payload?.analytics
  const errors = payload?.errors ?? []
  const status = sheetStatus(payload, preview)
  const savedStatus = payload?.sheet?.status ?? 'empty'
  const empty = !loading && !error && rows.length === 0 && !preview
  const divisions = useMemo(() => meetResultDivisions(rows), [rows])
  const visibleRows = useMemo(() => {
    const filtered = filterMeetResultRows(rows, { query, sex, division })
    return sortMeetResultRows(filtered, sort)
  }, [rows, query, sex, division, sort])
  const pageCount = Math.max(1, Math.ceil(visibleRows.length / MEET_RESULTS_PAGE_SIZE))
  const pageRows = paginateMeetResultRows(visibleRows, Math.min(page, pageCount))
  const quality = analytics?.quality
  const qualityNotes = [
    quality?.missingSex ? t('admin.eventResults.missingSex', { count: quality.missingSex }) : null,
    quality?.missingBodyweight
      ? t('admin.eventResults.missingBodyweight', { count: quality.missingBodyweight })
      : null,
    quality?.mastersMissingAge
      ? t('admin.eventResults.mastersMissingAge', { count: quality.mastersMissingAge })
      : null,
  ].filter(Boolean)

  useEffect(() => {
    if (page > pageCount) setPage(pageCount)
  }, [page, pageCount])

  return (
    <section className="admin-event-results" aria-labelledby="admin-event-results-title">
      <header className="admin-event-results__head">
        <div>
          <p className="admin-event-results__eyebrow">{t('admin.eventResults.eyebrow')}</p>
          <h2 id="admin-event-results-title">{t('admin.eventResults.title')}</h2>
          <p>{t('admin.eventResults.lead')}</p>
        </div>
        <p className={`admin-event-results__status is-${status}`} role="status">
          {t(`admin.eventResults.status.${status}`)}
          {payload?.sheet?.rowCount
            ? ` · ${t('admin.eventResults.rowCount', { count: payload.sheet.rowCount })}`
            : null}
        </p>
      </header>

      {canWrite ? (
        <div
          className={`admin-event-results__drop${dragging ? ' is-dragging' : ''}`}
          onDragEnter={(dragEvent) => {
            dragEvent.preventDefault()
            setDragging(true)
          }}
          onDragOver={(dragEvent) => {
            dragEvent.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(dragEvent) => {
            dragEvent.preventDefault()
            setDragging(false)
            const file = dragEvent.dataTransfer?.files?.[0]
            if (file) void readFile(file)
          }}
        >
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            hidden
            onChange={(change) => {
              const file = change.target.files?.[0]
              change.target.value = ''
              if (file) void readFile(file)
            }}
          />
          <div>
            <p className="admin-event-results__drop-title">{t('admin.eventResults.dropTitle')}</p>
            <p className="admin-event-results__drop-lead">
              {fileName
                ? t('admin.eventResults.fileName', { name: fileName })
                : t('admin.eventResults.dropLead')}
            </p>
          </div>
          <div className="admin-event-results__import">
            <button type="button" disabled={busy} onClick={() => fileRef.current?.click()}>
              {busy ? t('admin.eventResults.reading') : t('admin.eventResults.chooseFile')}
            </button>
            <label className="admin-event-results__opl">
              <span className="visually-hidden">{t('admin.eventResults.oplMeet')}</span>
              <select
                value={oplMeetId}
                disabled={busy || oplMeets.length === 0}
                onChange={(change) => setOplMeetId(change.target.value)}
              >
                <option value="">{t('admin.eventResults.oplMeet')}</option>
                {oplMeets.map((meet) => (
                  <option key={meet.meetId} value={meet.meetId}>
                    {meet.date} · {meet.name}
                    {meet.town ? ` · ${meet.town}` : ''}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={busy || !oplMeetId}
              onClick={() => void previewOpenPowerlifting()}
            >
              {t('admin.eventResults.oplLoad')}
            </button>
            {preview ? (
              <button type="button" disabled={busy} onClick={() => void discardPreview()}>
                {t('admin.eventResults.discardPreview')}
              </button>
            ) : null}
            {preview ? (
              <button
                type="button"
                className="is-primary"
                disabled={busy || rows.length === 0}
                onClick={requestSave}
              >
                {t('admin.eventResults.saveDraft')}
              </button>
            ) : null}
            {!preview && savedStatus === 'draft' && rows.length > 0 ? (
              <button
                type="button"
                className="is-primary"
                disabled={busy}
                onClick={() => void publishSheet()}
              >
                {t('admin.eventResults.publish')}
              </button>
            ) : null}
            {!preview && savedStatus === 'published' ? (
              <>
                <button type="button" disabled={busy} onClick={() => void proposeRecords()}>
                  {t('admin.eventResults.proposeRecords')}
                </button>
                <button type="button" disabled={busy} onClick={() => void unpublishSheet()}>
                  {t('admin.eventResults.unpublish')}
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      {confirmReplace ? (
        <div
          className="admin-event-results__confirm"
          role="alertdialog"
          aria-labelledby="admin-event-results-confirm-title"
          aria-describedby="admin-event-results-confirm-text"
        >
          <h3 id="admin-event-results-confirm-title">{t('admin.eventResults.replaceTitle')}</h3>
          <p id="admin-event-results-confirm-text">{t('admin.eventResults.replaceText')}</p>
          <div className="admin-event-results__import">
            <button type="button" disabled={busy} onClick={() => setConfirmReplace(false)}>
              {t('admin.eventResults.replaceCancel')}
            </button>
            <button
              type="button"
              className="is-primary"
              disabled={busy}
              onClick={() => void confirmImport()}
            >
              {t('admin.eventResults.replaceConfirm')}
            </button>
          </div>
        </div>
      ) : null}

      {error ? (
        <p className="admin-event-results__error" role="alert">
          {error}
        </p>
      ) : null}
      {oplError ? <p className="admin-event-results__note">{oplError}</p> : null}
      {recordNote ? <p className="admin-event-results__note">{recordNote}</p> : null}

      {loading ? <p className="admin-event-results__note">{t('admin.eventResults.loading')}</p> : null}

      {empty ? <p className="admin-event-results__note">{t('admin.eventResults.empty')}</p> : null}
      {preview ? <p className="admin-event-results__note">{t('admin.eventResults.preview')}</p> : null}
      {!preview && payload?.imported > 0 ? (
        <p className="admin-event-results__note">
          {t('admin.eventResults.saved', { count: payload.imported })}
        </p>
      ) : null}

      {!loading && rows.length > 0 && analytics ? (
        <div className="admin-event-results__analytics">
          <dl>
            <div>
              <dt>{t('admin.eventResults.bestCoefficient')}</dt>
              <dd>
                {analytics.bestCoefficient ? (
                  <>
                    <strong>{analytics.bestCoefficient.athleteName}</strong>
                    <span>
                      {t('admin.eventResults.dots', {
                        score: formatScore(analytics.bestCoefficient.score),
                      })}
                      {' · '}
                      {formatKg(analytics.bestCoefficient.totalKg)}
                    </span>
                  </>
                ) : (
                  t('admin.eventResults.noBestLifter')
                )}
              </dd>
            </div>
            <div>
              <dt>{t('admin.eventResults.bestTotal')}</dt>
              <dd>
                {analytics.bestTotal ? (
                  <>
                    <strong>{analytics.bestTotal.athleteName}</strong>
                    <span>{formatKg(analytics.bestTotal.markKg)}</span>
                  </>
                ) : (
                  '—'
                )}
              </dd>
            </div>
            <div>
              <dt>{t('admin.eventResults.bestSquat')}</dt>
              <dd>
                {analytics.bestSquat
                  ? `${analytics.bestSquat.athleteName} · ${formatKg(analytics.bestSquat.markKg)}`
                  : '—'}
              </dd>
            </div>
            <div>
              <dt>{t('admin.eventResults.bestBench')}</dt>
              <dd>
                {analytics.bestBench
                  ? `${analytics.bestBench.athleteName} · ${formatKg(analytics.bestBench.markKg)}`
                  : '—'}
              </dd>
            </div>
            <div>
              <dt>{t('admin.eventResults.bestDeadlift')}</dt>
              <dd>
                {analytics.bestDeadlift
                  ? `${analytics.bestDeadlift.athleteName} · ${formatKg(analytics.bestDeadlift.markKg)}`
                  : '—'}
              </dd>
            </div>
            <div>
              <dt>{t('admin.eventResults.lifters')}</dt>
              <dd>{analytics.counts?.lifters ?? rows.length}</dd>
            </div>
          </dl>
          {awards?.bestTeam ? (
            <p className="admin-event-results__note">
              {t('admin.eventResults.bestTeam')}: {awards.bestTeam.teamName}
              {' · '}
              {t('admin.eventResults.teamScore', {
                score: formatScore(awards.bestTeam.score),
                count: awards.bestTeam.lifterCount,
              })}
            </p>
          ) : null}
          <p className="admin-event-results__note">{t('admin.eventResults.standardsPending')}</p>
          {qualityNotes.length ? (
            <ul className="admin-event-results__quality">
              {qualityNotes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {errors.length ? (
        <ul className="admin-event-results__errors">
          {errors.map((item) => (
            <li key={`${item.row}-${item.message}`}>
              {t('admin.eventResults.rowError', { row: item.row, message: item.message })}
            </li>
          ))}
        </ul>
      ) : null}

      {rows.length ? (
        <div className="admin-event-results__sheet">
          <div className="admin-event-results__filters">
            <label>
              <span className="visually-hidden">{t('admin.eventResults.search')}</span>
              <input
                type="search"
                value={query}
                onChange={(change) => {
                  setQuery(change.target.value)
                  setPage(1)
                }}
                placeholder={t('admin.eventResults.search')}
              />
            </label>
            <label>
              <span>{t('admin.eventResults.filterSex')}</span>
              <select
                value={sex}
                onChange={(change) => {
                  setSex(change.target.value)
                  setPage(1)
                }}
              >
                <option value="all">{t('admin.eventResults.filterAll')}</option>
                <option value="F">{t('admin.eventResults.sexF')}</option>
                <option value="M">{t('admin.eventResults.sexM')}</option>
              </select>
            </label>
            <label>
              <span>{t('admin.eventResults.filterDivision')}</span>
              <select
                value={division}
                onChange={(change) => {
                  setDivision(change.target.value)
                  setPage(1)
                }}
              >
                <option value="all">{t('admin.eventResults.filterAll')}</option>
                {divisions.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{t('admin.eventResults.sort')}</span>
              <select
                value={sort}
                onChange={(change) => {
                  setSort(change.target.value)
                  setPage(1)
                }}
              >
                <option value="place">{t('admin.eventResults.sortPlace')}</option>
                <option value="dots">{t('admin.eventResults.sortDots')}</option>
                <option value="total">{t('admin.eventResults.sortTotal')}</option>
              </select>
            </label>
          </div>
          <table>
            <thead>
              <tr>
                <th scope="col">{t('admin.eventResults.columns.place')}</th>
                <th scope="col">{t('admin.eventResults.columns.name')}</th>
                <th scope="col">{t('admin.eventResults.columns.division')}</th>
                <th scope="col">{t('admin.eventResults.columns.squat')}</th>
                <th scope="col">{t('admin.eventResults.columns.bench')}</th>
                <th scope="col">{t('admin.eventResults.columns.deadlift')}</th>
                <th scope="col">{t('admin.eventResults.columns.total')}</th>
                <th scope="col">{t('admin.eventResults.columns.dots')}</th>
                <th scope="col">{t('admin.eventResults.columns.coefficient')}</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row, index) => {
                const key = `${row.athleteName}-${row.place ?? 'x'}-${index}`
                return (
                  <AthleteResultRows
                    key={key}
                    row={row}
                    open={openAthlete === key}
                    gaps={meetResultRowGaps(row)}
                    t={t}
                    onToggle={() => setOpenAthlete(openAthlete === key ? '' : key)}
                  />
                )
              })}
            </tbody>
          </table>
          {pageCount > 1 ? (
            <div className="admin-event-results__pager">
              <button type="button" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>
                {t('admin.eventResults.prevPage')}
              </button>
              <span>
                {t('admin.eventResults.page', { page: Math.min(page, pageCount), pages: pageCount })}
              </span>
              <button
                type="button"
                disabled={page >= pageCount}
                onClick={() => setPage((current) => current + 1)}
              >
                {t('admin.eventResults.nextPage')}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
