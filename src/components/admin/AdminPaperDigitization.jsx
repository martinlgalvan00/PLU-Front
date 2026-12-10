import { useId, useState } from 'react'
import Button from '../ui/Button.jsx'
import { Field } from '../ui/FormFields.jsx'
import Pill from '../ui/Pill.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { parsePaperLines } from '../../lib/paperSheetLines.js'
import { digitizePaperSheet } from '../../services/ticketApi.js'
import '../../styles/pages/admin-event-security.css'

const MAX_ROWS = 50
const OUTCOME_TONE = {
  checked_in: 'success',
  already_used: 'warning',
  other_day: 'warning',
  ambiguous: 'warning',
  not_ready: 'danger',
  not_yet_valid: 'danger',
  expired: 'danger',
  wrong_zone: 'danger',
  not_found: 'danger',
  invalid_ref: 'danger',
  invalid_time: 'danger',
  invalid: 'danger',
}

/**
 * Carga de una planilla de contingencia marcada a mano. Cada fila pasa por la
 * misma regla de ingreso que el QR; los choques se muestran, no se pisan.
 */
export default function AdminPaperDigitization({ eventSlug, onSubmit = digitizePaperSheet }) {
  const { t, locale } = useI18n()
  const linesId = useId()
  const hintId = useId()
  const [listReference, setListReference] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [response, setResponse] = useState(null)
  const { entries, invalid } = parsePaperLines(text)
  const timeFormatter = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Argentina/Buenos_Aires',
  })

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    if (listReference.trim().length < 3) {
      setError(t('admin.eventEditor.security.paper.errorList'))
      return
    }
    if (!entries.length || invalid.length) {
      setError(
        invalid.length
          ? t('admin.eventEditor.security.paper.errorLines', { lines: invalid.join(', ') })
          : t('admin.eventEditor.security.paper.errorEmpty'),
      )
      return
    }
    if (entries.length > MAX_ROWS) {
      setError(t('admin.eventEditor.security.paper.errorTooMany', { max: MAX_ROWS }))
      return
    }
    setBusy(true)
    try {
      const result = await onSubmit({ eventSlug, listReference: listReference.trim(), entries })
      setResponse(result)
      // Las filas que entraron se sacan del cuadro; las demás quedan para revisar.
      const pending = new Set(
        (result?.results ?? []).filter((row) => row.outcome !== 'checked_in').map((row) => row.ref),
      )
      setText(
        text
          .split(/\r?\n/)
          .filter((line) => line.trim() && pending.has(line.trim().split(/\s+/)[0].toUpperCase()))
          .join('\n'),
      )
    } catch (submitError) {
      setError(submitError?.message || t('admin.eventEditor.security.paper.errorSubmit'))
    } finally {
      setBusy(false)
    }
  }

  const results = response?.results ?? []
  const admitted = results.filter((row) => row.outcome === 'checked_in').length

  return (
    <section
      className="admin-event-security admin-paper-digitization"
      aria-labelledby="admin-paper-digitization-title"
    >
      <header className="admin-event-security__head">
        <div className="admin-event-security__head-copy">
          <h3 id="admin-paper-digitization-title">
            {t('admin.eventEditor.security.paper.title')}
          </h3>
          <p className="admin-event-security__lead">{t('admin.eventEditor.security.paper.lead')}</p>
        </div>
      </header>

      <form className="admin-paper-digitization__form" onSubmit={handleSubmit}>
        <Field
          name="listReference"
          label={t('admin.eventEditor.security.paper.listLabel')}
          placeholder="LST-PITBULL-CLASSIC-AM-v1"
          value={listReference}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setListReference(event.target.value)}
        />
        <div className="admin-paper-digitization__lines">
          <label htmlFor={linesId}>{t('admin.eventEditor.security.paper.linesLabel')}</label>
          <textarea
            id={linesId}
            rows={8}
            value={text}
            disabled={busy}
            spellCheck={false}
            aria-describedby={hintId}
            placeholder={'TCK-00012 14:05 JP\nINS-1A2B3C4D 14:07 JP sin pulsera'}
            onChange={(event) => setText(event.target.value)}
          />
          <small id={hintId}>
            {t('admin.eventEditor.security.paper.linesHint', { count: entries.length, max: MAX_ROWS })}
          </small>
        </div>
        {error ? (
          <p role="alert" className="admin-users__form-error">
            {error}
          </p>
        ) : null}
        <Button type="submit" className="btn--small" disabled={busy || !entries.length}>
          {busy
            ? t('admin.eventEditor.security.paper.submitting')
            : t('admin.eventEditor.security.paper.submit', { count: entries.length })}
        </Button>
      </form>

      {response ? (
        <div className="admin-paper-digitization__result" role="status">
          <p>
            {t('admin.eventEditor.security.paper.summary', { admitted, total: results.length })}
            {response.listStatus === 'superseded' || response.listStatus === 'unregistered' ? (
              <>
                {' '}
                <Pill tone="warning">
                  {t(`admin.eventEditor.security.paper.listStatus.${response.listStatus}`)}
                </Pill>
              </>
            ) : null}
          </p>
          <ul>
            {results.map((row) => (
              <li key={row.ref}>
                <code>{row.ref}</code>
                <Pill tone={OUTCOME_TONE[row.outcome] ?? 'neutral'}>
                  {t(`admin.eventEditor.security.paper.outcome.${row.outcome}`)}
                </Pill>
                {row.previous ? (
                  <span>
                    {row.previous.sameList
                      ? t('admin.eventEditor.security.paper.previousSame')
                      : t('admin.eventEditor.security.paper.previous', {
                          time: row.previous.at ? timeFormatter.format(new Date(row.previous.at)) : '—',
                          gate: row.previous.gate || '—',
                        })}
                  </span>
                ) : null}
                {row.dayLocked ? <span>{t('admin.eventEditor.security.paper.dayLocked')}</span> : null}
                {row.dayConflict ? (
                  <Pill tone="danger">
                    {t('admin.eventEditor.security.paper.dayConflict', { day: row.lockedDay ?? '' })}
                  </Pill>
                ) : null}
                {row.dayLockFailed ? (
                  <Pill tone="warning">{t('admin.eventEditor.security.paper.dayLockFailed')}</Pill>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}
