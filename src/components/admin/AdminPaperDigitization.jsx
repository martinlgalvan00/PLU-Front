import { useId, useState } from 'react'
import Button from '../ui/Button.jsx'
import { Field } from '../ui/FormFields.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { parsePaperLines } from '../../lib/paperSheetLines.js'
import { digitizePaperSheet } from '../../services/ticketApi.js'
import PaperDigitizationResults from './PaperDigitizationResults.jsx'
import '../../styles/pages/admin-event-security.css'

const MAX_ROWS = 50
/**
 * Carga de una planilla de contingencia marcada a mano. Cada fila pasa por la
 * misma regla de ingreso que el QR; los choques se muestran, no se pisan.
 */
export default function AdminPaperDigitization({ eventSlug, onSubmit = digitizePaperSheet }) {
  const { t } = useI18n()
  const linesId = useId()
  const hintId = useId()
  const [listReference, setListReference] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [response, setResponse] = useState(null)
  const { entries, invalid } = parsePaperLines(text)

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

      {response ? <PaperDigitizationResults response={response} /> : null}
    </section>
  )
}
