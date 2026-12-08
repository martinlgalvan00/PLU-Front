import { useId, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { FileSpreadsheet } from 'lucide-react'
import Button from '../../ui/Button.jsx'
import { useAdminModal } from '../useAdminModal.js'
import {
  MATCH_STATUS,
  buildScheduleImportPlan,
  matchScheduleAthletes,
  readScheduleSheetFile,
  registrationsMissingFromSchedule,
} from '../../../services/scheduleSheetImport.js'

/** Todos los inscriptos del tablero, estén donde estén. */
function boardRegistrations(board) {
  const rows = [...(board?.unassigned ?? [])]
  for (const day of board?.days ?? []) {
    rows.push(...(day.withoutSession ?? []))
    for (const session of day.sessions ?? []) rows.push(...(session.athletes ?? []))
  }
  return rows.sort((a, b) => a.fullName.localeCompare(b.fullName, 'es'))
}

function athleteDetail(athlete) {
  return [
    athlete.ageGroup,
    athlete.modality,
    athlete.weightClass ? `${athlete.weightClass} kg` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

function registrationLabel(registration) {
  const detail = [registration.category, registration.division].filter(Boolean).join(' · ')
  return detail ? `${registration.fullName} — ${detail}` : registration.fullName
}

/**
 * ScheduleImportDialog — PLU ARG
 *
 * Carga a la grilla el cronograma que la organización arma en Excel. Lee el
 * archivo en el navegador (no se sube), cruza cada nombre con los inscriptos y
 * muestra el resultado antes de tocar nada: lo exacto se aplica, lo dudoso lo
 * elige una persona. Al aplicar crea los tablados y las rondas que falten y
 * ubica a cada atleta; es lo que después lee seguridad al escanear el QR.
 */
export default function ScheduleImportDialog({ board, busy, onApply, onClose, t }) {
  const titleId = useId()
  const leadId = useId()
  const fileId = useId()
  const [reading, setReading] = useState(false)
  const [readError, setReadError] = useState('')
  const [parsed, setParsed] = useState(null)
  const [fileName, setFileName] = useState('')
  // Clave de fila del Excel → registrationId elegido ('' = no ubicar).
  const [choices, setChoices] = useState(() => new Map())

  const panelRef = useAdminModal(() => {
    if (!busy) onClose()
  })

  const registrations = useMemo(() => boardRegistrations(board), [board])
  const byId = useMemo(
    () => new Map(registrations.map((registration) => [registration.registrationId, registration])),
    [registrations],
  )
  const entries = useMemo(
    () => (parsed ? matchScheduleAthletes(parsed.rounds, registrations) : []),
    [parsed, registrations],
  )

  const assignments = useMemo(() => {
    const map = new Map()
    for (const entry of entries) {
      const chosen = choices.has(entry.key) ? choices.get(entry.key) : entry.registrationId
      if (chosen) map.set(entry.key, chosen)
    }
    return map
  }, [choices, entries])

  const plan = useMemo(
    () => (parsed ? buildScheduleImportPlan({ rounds: parsed.rounds, assignments, board }) : null),
    [assignments, board, parsed],
  )

  const sure = entries.filter((entry) => entry.status === MATCH_STATUS.SURE)
  const toReview = entries.filter((entry) => entry.status !== MATCH_STATUS.SURE)
  const duplicateIds = useMemo(() => {
    const seen = new Map()
    for (const id of assignments.values()) seen.set(id, (seen.get(id) ?? 0) + 1)
    return new Set([...seen].filter(([, count]) => count > 1).map(([id]) => id))
  }, [assignments])
  const missing = registrationsMissingFromSchedule(registrations, [...assignments.values()])
  const canApply =
    Boolean(plan) && plan.placements.length > 0 && duplicateIds.size === 0 && !busy && !reading

  async function handleFile(event) {
    const file = event.target.files?.[0]
    if (!file) return
    setReading(true)
    setReadError('')
    setParsed(null)
    setChoices(new Map())
    setFileName(file.name)
    try {
      const result = await readScheduleSheetFile(file)
      if (!result.ok) {
        setReadError(
          t(
            result.error === 'NO_ROUNDS'
              ? 'admin.board.importNoRounds'
              : 'admin.board.importUnreadable',
          ),
        )
        return
      }
      setParsed(result)
    } finally {
      setReading(false)
    }
  }

  function choose(key, value) {
    setChoices((current) => new Map(current).set(key, value))
  }

  function apply() {
    if (!canApply) return
    const { platformDraft, ...rest } = plan
    onApply(rest, { platformDraft })
  }

  const statusLabel = {
    [MATCH_STATUS.REVIEW]: t('admin.board.importStatusReview'),
    [MATCH_STATUS.AMBIGUOUS]: t('admin.board.importStatusAmbiguous'),
    [MATCH_STATUS.UNMATCHED]: t('admin.board.importStatusUnmatched'),
  }

  return createPortal(
    <div className="admin-status-dialog admin-board__preview" data-state="open">
      <button
        type="button"
        className="admin-status-dialog__backdrop"
        aria-label={t('admin.board.importClose')}
        onClick={() => !busy && onClose()}
      />
      <section
        ref={panelRef}
        className="admin-status-dialog__panel admin-board__preview-panel admin-board__import"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={leadId}
      >
        <header className="admin-status-dialog__head">
          <span className="admin-status-dialog__icon" aria-hidden>
            <FileSpreadsheet size={18} />
          </span>
          <div>
            <h2 id={titleId}>{t('admin.board.importTitle')}</h2>
            <p id={leadId} className="admin-status-dialog__lead">
              {t('admin.board.importLead')}
            </p>
          </div>
        </header>

        <div className="admin-board__import-file">
          <label htmlFor={fileId}>{t('admin.board.importFileLabel')}</label>
          <input
            id={fileId}
            type="file"
            accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel.sheet.macroEnabled.12"
            onChange={handleFile}
            disabled={busy || reading}
          />
          <p className="admin-board__preview-note" aria-live="polite">
            {reading
              ? t('admin.board.importReading')
              : fileName && parsed
                ? t('admin.board.importRead', { file: fileName, count: parsed.rounds.length })
                : t('admin.board.importFileHint')}
          </p>
          {readError ? (
            <p className="admin-board__alert" role="alert">
              {readError}
            </p>
          ) : null}
        </div>

        {parsed && plan ? (
          <div className="admin-board__preview-body admin-board__import-body">
            <dl className="admin-board__totals admin-board__import-totals">
              <div className="admin-board__total admin-board__total--lead">
                <dt>{t('admin.board.importToPlace')}</dt>
                <dd>{plan.placements.length}</dd>
              </div>
              <div className="admin-board__total">
                <dt>{t('admin.board.importExact')}</dt>
                <dd>{sure.length}</dd>
              </div>
              <div className="admin-board__total">
                <dt>{t('admin.board.importNeedsReview')}</dt>
                <dd>{toReview.length}</dd>
              </div>
              <div className="admin-board__total">
                <dt>{t('admin.board.importNotInSheet')}</dt>
                <dd>{missing.length}</dd>
              </div>
            </dl>

            {plan.missingDays.length > 0 ? (
              <p className="admin-board__alert" role="alert">
                {t('admin.board.importMissingDays', { days: plan.missingDays.join(', ') })}
              </p>
            ) : null}

            <h3 className="admin-board__preview-checks-title">{t('admin.board.importRounds')}</h3>
            <ul className="admin-board__import-rounds">
              {parsed.rounds.map((round) => (
                <li key={round.code}>
                  <strong>{round.name}</strong>
                  <span>
                    {[
                      t('admin.board.importDay', { day: round.dayNumber }),
                      round.platformName,
                      round.start
                        ? round.end
                          ? `${round.start}–${round.end}`
                          : round.start
                        : t('admin.board.importNoTime'),
                      t('admin.board.importAthletes', { count: round.athletes.length }),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </li>
              ))}
            </ul>

            {toReview.length > 0 ? (
              <>
                <h3 className="admin-board__preview-checks-title">
                  {t('admin.board.importReviewTitle', { count: toReview.length })}
                </h3>
                <p className="admin-board__preview-note">{t('admin.board.importReviewHint')}</p>
                <ul className="admin-board__import-review">
                  {toReview.map((entry) => {
                    const value = choices.has(entry.key)
                      ? choices.get(entry.key)
                      : (entry.registrationId ?? '')
                    const candidateSet = new Set(entry.candidates)
                    const selectId = `${fileId}-${entry.key}`
                    return (
                      <li
                        key={entry.key}
                        className={duplicateIds.has(value) ? 'is-duplicate' : undefined}
                      >
                        <label htmlFor={selectId} className="admin-board__import-name">
                          <strong>{entry.athlete.name}</strong>
                          <span>
                            {[
                              entry.roundCode,
                              athleteDetail(entry.athlete),
                              statusLabel[entry.status],
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </label>
                        <select
                          id={selectId}
                          value={value}
                          onChange={(event) => choose(entry.key, event.target.value)}
                          disabled={busy}
                        >
                          <option value="">{t('admin.board.importSkip')}</option>
                          {entry.candidates.length > 0 ? (
                            <optgroup label={t('admin.board.importCandidates')}>
                              {entry.candidates.map((id) => (
                                <option key={id} value={id}>
                                  {registrationLabel(byId.get(id))}
                                </option>
                              ))}
                            </optgroup>
                          ) : null}
                          <optgroup label={t('admin.board.importAllRegistered')}>
                            {registrations
                              .filter(
                                (registration) => !candidateSet.has(registration.registrationId),
                              )
                              .map((registration) => (
                                <option
                                  key={registration.registrationId}
                                  value={registration.registrationId}
                                >
                                  {registrationLabel(registration)}
                                </option>
                              ))}
                          </optgroup>
                        </select>
                      </li>
                    )
                  })}
                </ul>
              </>
            ) : null}

            {duplicateIds.size > 0 ? (
              <p className="admin-board__alert" role="alert">
                {t('admin.board.importDuplicate')}
              </p>
            ) : null}

            {sure.length > 0 ? (
              <details className="admin-board__import-details">
                <summary>{t('admin.board.importExactList', { count: sure.length })}</summary>
                <ul>
                  {sure.map((entry) => (
                    <li key={entry.key}>
                      {entry.athlete.name} <span>→ {byId.get(entry.registrationId)?.fullName}</span>{' '}
                      <span>· {entry.roundCode}</span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}

            {missing.length > 0 ? (
              <details className="admin-board__import-details">
                <summary>{t('admin.board.importMissingList', { count: missing.length })}</summary>
                <p className="admin-board__preview-note">{t('admin.board.importMissingHint')}</p>
                <ul>
                  {missing.map((registration) => (
                    <li key={registration.registrationId}>{registrationLabel(registration)}</li>
                  ))}
                </ul>
              </details>
            ) : null}

            {parsed.note ? <p className="admin-board__preview-note">{parsed.note}</p> : null}
          </div>
        ) : null}

        <div className="admin-status-dialog__actions">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            {t('admin.board.importClose')}
          </Button>
          {parsed ? (
            <Button type="button" variant="primary" onClick={apply} disabled={!canApply}>
              {busy
                ? t('admin.board.importApplying')
                : t('admin.board.importApply', { count: plan?.placements.length ?? 0 })}
            </Button>
          ) : null}
        </div>
      </section>
    </div>,
    document.body,
  )
}
