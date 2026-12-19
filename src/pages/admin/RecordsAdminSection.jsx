import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AdminAthletePicker } from '../../components/admin/ManualEntryFields.jsx'
import AdminPageHeader from '../../components/admin/AdminPageHeader.jsx'
import Button from '../../components/ui/Button.jsx'
import EmptyState from '../../components/ui/EmptyState.jsx'
import { DateField, Field, Select } from '../../components/ui/FormFields.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { apiGet, apiPost } from '../../lib/api.js'
import { notifyError, notifySuccess } from '../../lib/adminToast.js'
import {
  EMPTY_RECORD_DRAFT,
  RECORD_LIFTS,
  applyAthlete,
  applyDraftChange,
  applyMeet,
  clearMarks,
  clearProposalFields,
  countRecordsByStatus,
  duplicateLifts,
  markVersusPublished,
  proposalPayloads,
  publishedRecordForClass,
  queueVerdict,
} from '../../lib/recordProposalDraft.js'
import { EQUIPMENT_TYPES } from '../../../shared/competitionLexicon.js'
import { COMPETITION_DIVISIONS } from '../../../shared/ageDivision.js'
import { weightClassLabelsForSex } from '../../../shared/pluWeightClasses.js'
import '../../styles/components/admin-sheet.css'
import '../../styles/pages/admin-records.css'

const QUEUE = ['pending', 'observed', 'homologated', 'published', 'all']

export default function RecordsAdminSection({ adminEvents = [], canWrite = false }) {
  const { locale, t } = useI18n()
  const athleteRef = useRef(null)
  const markRefs = useRef({})
  const pendingFocus = useRef(null)
  const [focusTick, setFocusTick] = useState(0)
  const [records, setRecords] = useState([])
  const [phase, setPhase] = useState('loading')
  const [error, setError] = useState('')
  const [draft, setDraft] = useState(EMPTY_RECORD_DRAFT)
  const [athlete, setAthlete] = useState(null)
  const [athleteLookupForbidden, setAthleteLookupForbidden] = useState(false)
  const [saving, setSaving] = useState(false)
  const [filter, setFilter] = useState('pending')
  const [scanning, setScanning] = useState(false)
  const [busyId, setBusyId] = useState(null)
  const busyRef = useRef(null)
  const [openHistoryId, setOpenHistoryId] = useState(null)
  const [revisions, setRevisions] = useState([])
  const [revisionsPhase, setRevisionsPhase] = useState('idle')
  const [reviewDraft, setReviewDraft] = useState(null)

  const requestFocus = useCallback((target) => {
    pendingFocus.current = target
    setFocusTick((tick) => tick + 1)
  }, [])

  useEffect(() => {
    if (!pendingFocus.current) return undefined
    const target = pendingFocus.current
    const id = window.setTimeout(() => {
      pendingFocus.current = null
      if (target === 'athlete') athleteRef.current?.focus()
      else markRefs.current[target]?.focus()
    }, 0)
    return () => window.clearTimeout(id)
  }, [focusTick])

  const load = useCallback(async (options = {}) => {
    const silent = options.silent === true
    if (!silent) {
      setPhase('loading')
      setError('')
    }
    try {
      const payload = await apiGet('/api/records/admin')
      setRecords(Array.isArray(payload?.records) ? payload.records : [])
      setPhase('ready')
      setError('')
    } catch (loadError) {
      const message =
        loadError?.status === 503
          ? t('admin.records.schemaMissing')
          : loadError?.message || t('admin.records.loadError')
      if (silent) {
        notifyError(message)
        return
      }
      setError(message)
      setPhase('error')
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  const meets = useMemo(
    () => (adminEvents ?? []).filter((event) => event?.slug),
    [adminEvents],
  )
  const counts = useMemo(() => countRecordsByStatus(records), [records])
  const visible = useMemo(() => {
    if (filter === 'all') return records
    return records.filter((record) => record.status === filter)
  }, [filter, records])
  const publishedByLift = useMemo(() => {
    if (phase !== 'ready') return {}
    return Object.fromEntries(
      RECORD_LIFTS.map((lift) => [lift, publishedRecordForClass(records, { ...draft, lift })]),
    )
  }, [draft, phase, records])
  const repeatedLifts = useMemo(
    () => (phase === 'ready' ? duplicateLifts(records, draft) : []),
    [draft, phase, records],
  )
  const marginLabel = locale === 'en' ? '0.5' : '0,5'

  const handleLookupStatus = useCallback((status) => {
    if (status === 'forbidden') setAthleteLookupForbidden(true)
  }, [])

  const mergeRecords = useCallback((incoming) => {
    const rows = (incoming ?? []).filter((record) => record?.id)
    if (!rows.length) return
    setRecords((current) => {
      const next = [...current]
      for (const record of rows) {
        const index = next.findIndex((row) => row.id === record.id)
        if (index >= 0) next[index] = record
        else next.unshift(record)
      }
      return next
    })
    setPhase('ready')
    setError('')
  }, [])

  function changeDraft(event) {
    const { name, value } = event.target
    setDraft((current) => applyDraftChange(current, name, value))
  }

  function changeMeet(event) {
    const slug = event.target.value
    const meet = meets.find((item) => item.slug === slug) ?? null
    setDraft((current) => applyMeet(current, meet))
  }

  function chooseAthlete(next) {
    setAthlete(next)
    setDraft((current) => applyAthlete(current, next))
    if (next) requestFocus('squat')
  }

  async function handlePropose(event) {
    event.preventDefault()
    if (!canWrite || saving) return
    const payloads = proposalPayloads(draft)
    if (!String(draft.athleteName ?? '').trim() || payloads.length === 0) {
      notifyError(t('admin.records.incomplete'))
      requestFocus(athleteLookupForbidden || !athlete ? 'athlete' : 'squat')
      return
    }
    setSaving(true)
    try {
      const results = await Promise.all(
        payloads.map(async (payload) => {
          try {
            const body = await apiPost('/api/records', payload)
            return { ok: true, lift: payload.lift, record: body?.record ?? null }
          } catch (saveError) {
            return { ok: false, lift: payload.lift, message: saveError?.message }
          }
        }),
      )
      const saved = results.filter((result) => result.ok)
      const failed = results.filter((result) => !result.ok)
      if (saved.length) mergeRecords(saved.map((result) => result.record))
      if (saved.length && failed.length) {
        setDraft((current) => clearMarks(current, saved.map((result) => result.lift)))
      }
      if (!failed.length) {
        notifySuccess(
          saved.length === 1
            ? t('admin.records.proposed')
            : t('admin.records.proposedMany', { count: saved.length }),
        )
        setDraft((current) => clearProposalFields(current))
        setAthlete(null)
        requestFocus('athlete')
      } else if (!saved.length) {
        notifyError(failed[0]?.message || t('admin.records.saveError'))
        requestFocus(failed[0].lift)
      } else {
        notifyError(
          t('admin.records.partial', {
            lifts: failed.map((item) => t(`pages.records.lifts.${item.lift}`)).join(', '),
          }),
        )
        requestFocus(failed[0].lift)
      }
      if (saved.length) void load({ silent: true })
    } finally {
      setSaving(false)
    }
  }

  async function handleReview(recordId, decision, notes) {
    if (!canWrite || busyRef.current) return
    busyRef.current = recordId
    setBusyId(recordId)
    try {
      const body = await apiPost(`/api/records/admin/${recordId}/review`, {
        decision,
        notes: notes?.trim() ? notes.trim() : null,
      })
      if (body?.record) mergeRecords([body.record])
      notifySuccess(t(`admin.records.${decision}`))
      setReviewDraft(null)
      void load({ silent: true })
    } catch (reviewError) {
      notifyError(reviewError?.message || t('admin.records.saveError'))
    } finally {
      busyRef.current = null
      setBusyId(null)
    }
  }

  function requestReview(recordId, decision) {
    if (decision === 'homologate') {
      void handleReview(recordId, decision)
      return
    }
    setReviewDraft({ id: recordId, decision, notes: '' })
  }

  async function handlePublish(recordId) {
    if (!canWrite || busyRef.current) return
    busyRef.current = recordId
    setBusyId(recordId)
    try {
      const body = await apiPost(`/api/records/admin/${recordId}/publish`, {})
      if (body?.record) mergeRecords([body.record])
      notifySuccess(t('admin.records.published'))
      void load({ silent: true })
    } catch (publishError) {
      notifyError(publishError?.message || t('admin.records.saveError'))
    } finally {
      busyRef.current = null
      setBusyId(null)
    }
  }

  async function handleScan() {
    const eventSlug = draft.eventSlug.trim()
    if (!canWrite || !eventSlug) return
    setScanning(true)
    try {
      const summary = await apiPost('/api/records/admin/from-sheet', { eventSlug })
      if (Array.isArray(summary?.records)) mergeRecords(summary.records)
      notifySuccess(
        t('admin.records.scanDone', {
          proposed: summary?.proposed ?? 0,
          duplicates: summary?.duplicates ?? 0,
          skipped: summary?.skipped ?? 0,
        }),
      )
      void load({ silent: true })
    } catch (scanError) {
      notifyError(scanError?.message || t('admin.records.saveError'))
    } finally {
      setScanning(false)
    }
  }

  async function handleHistory(recordId) {
    if (openHistoryId === recordId) {
      setOpenHistoryId(null)
      setRevisions([])
      return
    }
    setOpenHistoryId(recordId)
    setRevisionsPhase('loading')
    try {
      const payload = await apiGet(`/api/records/admin/${recordId}/revisions`)
      setRevisions(Array.isArray(payload?.revisions) ? payload.revisions : [])
      setRevisionsPhase('ready')
    } catch (historyError) {
      setRevisions([])
      setRevisionsPhase('error')
      notifyError(historyError?.message || t('admin.records.historyError'))
    }
  }

  function historyLabel(action) {
    const key = `admin.records.historyAction.${action}`
    const label = t(key)
    return label === key ? action : label
  }

  function sexLabel(sex) {
    if (sex === 'Female') return t('admin.records.female')
    if (sex === 'Male') return t('admin.records.male')
    return sex || '—'
  }

  const weightOptions = weightClassLabelsForSex(draft.sex).map((weightClass) => [
    weightClass,
    `${weightClass} kg`,
  ])

  return (
    <section className="admin-page admin-records">
      <AdminPageHeader
        compact
        eyebrow={t('admin.records.eyebrow')}
        title={t('admin.records.title')}
        subtitle={t('admin.records.lead')}
        actions={
          phase === 'ready' ? (
            <p className="admin-records__pending">
              {t('admin.records.pendingCount', { count: counts.pending })}
            </p>
          ) : null
        }
      />

      <div className="admin-records__queue">
        <h2>{t('admin.records.queueTitle')}</h2>
        <div className="admin-records__filters" role="group" aria-label={t('admin.records.filterAria')}>
          {QUEUE.map((status) => (
            <button
              key={status}
              type="button"
              aria-pressed={filter === status}
              className={filter === status ? 'is-active' : ''}
              onClick={() => setFilter(status)}
            >
              {t('admin.records.statusCount', {
                label: t(`admin.records.status.${status}`),
                count: counts[status] ?? 0,
              })}
            </button>
          ))}
        </div>

        {phase === 'loading' ? <p>{t('admin.records.loading')}</p> : null}
        {phase === 'error' ? (
          <EmptyState title={t('admin.records.loadError')} description={error} />
        ) : null}
        {phase === 'ready' && visible.length === 0 ? (
          <EmptyState title={t('admin.records.emptyTitle')} description={t('admin.records.emptyLead')} />
        ) : null}

        {visible.length > 0 ? (
          <ul key={filter} className="admin-records__rows">
            {visible.map((record) => {
              const compared = queueVerdict(records, record)
              const reviewing = reviewDraft?.id === record.id
              const rowBusy = busyId === record.id
              return (
                <li
                  key={record.id}
                  className={rowBusy ? 'admin-records__row is-busy' : 'admin-records__row'}
                  aria-busy={rowBusy || undefined}
                >
                  <div className="admin-records__row-who">
                    <strong>{record.athleteName}</strong>
                    <span>{record.eventTitle || '—'}</span>
                    <span>
                      {sexLabel(record.sex)} · {record.division} · {record.weightClass} kg ·{' '}
                      {record.equipment}
                    </span>
                    <span>
                      {t(`pages.records.lifts.${record.lift}`)} · {t(`admin.records.status.${record.status}`)}
                    </span>
                  </div>
                  <div className={`admin-records__mark-cell is-${compared.verdict}`}>
                    <strong>{record.markKg} kg</strong>
                    {compared.verdict === 'open' ? <span>{t('admin.records.noCurrent')}</span> : null}
                    {compared.verdict === 'beats' || compared.verdict === 'short' ? (
                      <span>
                        {t('admin.records.currentMark', {
                          mark: compared.published?.markKg,
                          athlete: compared.published?.athleteName,
                        })}
                        {compared.verdict === 'short'
                          ? ` ${t('admin.records.queueShort', { margin: marginLabel })}`
                          : ''}
                        {compared.verdict === 'beats' ? ` ${t('admin.records.beatsMark')}` : ''}
                      </span>
                    ) : null}
                  </div>
                  <div className="admin-records__row-actions">
                    {canWrite && ['pending', 'observed'].includes(record.status) ? (
                      <>
                        <button
                          type="button"
                          className="is-primary"
                          disabled={rowBusy}
                          onClick={() => requestReview(record.id, 'homologate')}
                        >
                          {t('admin.records.homologate')}
                        </button>
                        <button
                          type="button"
                          disabled={rowBusy}
                          onClick={() => requestReview(record.id, 'observe')}
                        >
                          {t('admin.records.observe')}
                        </button>
                        <button
                          type="button"
                          disabled={rowBusy}
                          onClick={() => requestReview(record.id, 'reject')}
                        >
                          {t('admin.records.reject')}
                        </button>
                      </>
                    ) : null}
                    {canWrite && record.status === 'homologated' ? (
                      <button
                        type="button"
                        className="is-primary"
                        disabled={rowBusy}
                        onClick={() => handlePublish(record.id)}
                      >
                        {t('admin.records.publish')}
                      </button>
                    ) : null}
                    <button type="button" onClick={() => handleHistory(record.id)}>
                      {t('admin.records.history')}
                    </button>
                  </div>
                  {reviewing ? (
                    <div className="admin-records__review-note">
                      <label>
                        <span>{t('admin.records.reviewNote')}</span>
                        <textarea
                          aria-label={t('admin.records.reviewNote')}
                          rows={2}
                          maxLength={800}
                          value={reviewDraft.notes}
                          onChange={(event) =>
                            setReviewDraft((current) =>
                              current ? { ...current, notes: event.target.value } : current,
                            )
                          }
                        />
                      </label>
                      <div className="admin-records__row-actions">
                        <button type="button" onClick={() => setReviewDraft(null)}>
                          {t('admin.records.reviewCancel')}
                        </button>
                        <button
                          type="button"
                          className="is-primary"
                          disabled={rowBusy}
                          onClick={() =>
                            handleReview(reviewDraft.id, reviewDraft.decision, reviewDraft.notes)
                          }
                        >
                          {t('admin.records.reviewConfirm')}
                        </button>
                      </div>
                    </div>
                  ) : null}
                  {openHistoryId === record.id ? (
                    <div className="admin-records__history">
                      {revisionsPhase === 'loading' ? <p>{t('admin.records.historyLoading')}</p> : null}
                      {revisionsPhase === 'ready' && revisions.length === 0 ? (
                        <p>{t('admin.records.historyEmpty')}</p>
                      ) : null}
                      {revisionsPhase === 'ready'
                        ? revisions.map((revision) => (
                            <p key={revision.id}>
                              {historyLabel(revision.action)}
                              {revision.actor ? ` · ${revision.actor}` : ''}
                              {revision.created_at
                                ? ` · ${new Date(revision.created_at).toLocaleString(
                                    locale === 'en' ? 'en' : 'es-AR',
                                  )}`
                                : ''}
                            </p>
                          ))
                        : null}
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        ) : null}
      </div>


      {canWrite ? (
        <form className="admin-records__form" onSubmit={handlePropose}>
          <h2>{t('admin.records.proposeTitle')}</h2>
          <fieldset className="admin-records__group">
            <legend>{t('admin.records.groupMeet')}</legend>
            <div className="admin-records__grid">
              {meets.length > 0 ? (
                <Select
                  className="admin-records__meet"
                  label={t('admin.records.meet')}
                  name="eventSlug"
                  value={draft.eventSlug}
                  onChange={changeMeet}
                  options={[
                    ['', t('admin.records.meetPlaceholder')],
                    ...meets.map((event) => [event.slug, event.title || event.slug]),
                  ]}
                />
              ) : (
                <Field
                  className="admin-records__meet"
                  label={t('admin.records.scanSlug')}
                  name="eventSlug"
                  value={draft.eventSlug}
                  onChange={changeDraft}
                  placeholder={t('admin.records.meetMissing')}
                />
              )}
              <DateField
                className="admin-records__date"
                label={t('admin.records.date')}
                name="achievedOn"
                value={draft.achievedOn}
                onChange={changeDraft}
              />
            </div>
          </fieldset>
          <fieldset className="admin-records__group">
            <legend>{t('admin.records.groupClass')}</legend>
            <div className="admin-records__grid">
              <Select
                label={t('admin.records.sex')}
                name="sex"
                value={draft.sex}
                onChange={changeDraft}
                options={[
                  ['Male', t('admin.records.male')],
                  ['Female', t('admin.records.female')],
                ]}
              />
              <Select
                label={t('admin.records.division')}
                name="division"
                value={draft.division}
                onChange={changeDraft}
                options={COMPETITION_DIVISIONS}
              />
              <Select
                label={t('admin.records.weightClass')}
                name="weightClass"
                value={draft.weightClass}
                onChange={changeDraft}
                options={weightOptions}
              />
              <Select
                label={t('admin.records.equipment')}
                name="equipment"
                value={draft.equipment}
                onChange={changeDraft}
                options={EQUIPMENT_TYPES}
              />
            </div>
          </fieldset>
          <fieldset className="admin-records__group">
            <legend>{t('admin.records.groupAthlete')}</legend>
            {athleteLookupForbidden ? (
              <Field
                ref={athleteRef}
                className="admin-records__athlete"
                label={t('admin.records.athlete')}
                name="athleteName"
                value={draft.athleteName}
                onChange={changeDraft}
                autoComplete="name"
              />
            ) : (
              <AdminAthletePicker
                ref={athleteRef}
                allowUnlisted
                value={athlete}
                onChange={chooseAthlete}
                onStatus={handleLookupStatus}
                disabled={saving}
              />
            )}
            <details className="admin-records__notes">
              <summary>{t('admin.records.notesToggle')}</summary>
              <textarea
                name="notes"
                rows={2}
                maxLength={800}
                value={draft.notes}
                aria-label={t('admin.records.notes')}
                onChange={changeDraft}
              />
            </details>
          </fieldset>
          <fieldset className="admin-records__group">
            <legend>{t('admin.records.groupMark')}</legend>
            <div className="admin-records__marks">
              {RECORD_LIFTS.map((lift) => {
                const published = publishedByLift[lift] ?? null
                const verdict = markVersusPublished(draft.marks?.[lift], published?.markKg)
                return (
                  <div key={lift} className={`admin-records__mark-card is-${verdict}`}>
                    <Field
                      ref={(node) => {
                        markRefs.current[lift] = node
                      }}
                      label={t(`pages.records.lifts.${lift}`)}
                      name={lift}
                      type="number"
                      inputMode="decimal"
                      min="0.5"
                      step="0.5"
                      value={draft.marks?.[lift] ?? ''}
                      onChange={changeDraft}
                    />
                    {phase === 'ready' ? (
                      <p className="admin-records__mark-note">
                        {published
                          ? t('admin.records.currentMark', {
                              mark: published.markKg,
                              athlete: published.athleteName,
                            })
                          : t('admin.records.noCurrent')}
                        {verdict === 'short'
                          ? ` ${t('admin.records.queueShort', { margin: marginLabel })}`
                          : ''}
                        {verdict === 'beats' ? ` ${t('admin.records.beatsMark')}` : ''}
                      </p>
                    ) : null}
                  </div>
                )
              })}
            </div>
            {repeatedLifts.length > 0 ? (
              <p className="admin-records__duplicate" role="status">
                {t('admin.records.duplicate', {
                  lifts: repeatedLifts.map((lift) => t(`pages.records.lifts.${lift}`)).join(', '),
                })}
              </p>
            ) : null}
          </fieldset>
          <div className="admin-records__actions">
            <Button type="submit" disabled={saving}>
              {saving ? t('admin.records.saving') : t('admin.records.propose')}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={scanning || !draft.eventSlug.trim()}
              onClick={handleScan}
            >
              {scanning ? t('admin.records.scanning') : t('admin.records.scan')}
            </Button>
          </div>
          <p className="admin-records__scan-note">{t('admin.records.scanLead')}</p>
        </form>
      ) : (
        <p>{t('admin.records.readOnly')}</p>
      )}

    </section>
  )
}
