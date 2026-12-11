import { useEffect, useId, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, ShieldCheck } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useStaffPulse } from '../../hooks/useStaffPulse.js'
import { PULSE_TOPICS } from '../../lib/staffPulse.js'
import '../../styles/components/staff-pulse.css'

const MIN_NOTE = 3

/**
 * "¿Está todo OK?" cada 40 minutos. Una tarjeta abajo, sin bloquear nada: la
 * cámara y la lista siguen andando. Se esconde mientras hay un ingreso en
 * pantalla y vuelve cuando la puerta queda libre. Sí = un toque. No = qué pasa
 * (obligatorio) y, si sirve, un tema rápido.
 */
export default function StaffPulsePrompt({
  eventSlug,
  accountId,
  pendingOffline,
  online,
  /** La pantalla tiene algo que no se puede tapar (una ficha esperando Pasa/No pasa). */
  hidden = false,
  send,
}) {
  const { t } = useI18n()
  const pulse = useStaffPulse({ eventSlug, accountId, pendingOffline, online, send })
  const [mode, setMode] = useState('ask')
  const [note, setNote] = useState('')
  const [topics, setTopics] = useState([])
  const [tried, setTried] = useState(false)
  const titleId = useId()
  const noteId = useId()
  const noteRef = useRef(null)

  useEffect(() => {
    if (!pulse.open) return
    setMode('ask')
    setNote('')
    setTopics([])
    setTried(false)
  }, [pulse.open])

  useEffect(() => {
    if (mode === 'issue') noteRef.current?.focus({ preventScroll: true })
  }, [mode])

  if (!pulse.visible || (hidden && !pulse.thanks)) return null

  if (pulse.thanks) {
    return (
      <aside className="staff-pulse staff-pulse--thanks" role="status">
        <span className={`staff-pulse__icon staff-pulse__icon--${pulse.thanks}`} aria-hidden>
          {pulse.thanks === 'ok' ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
        </span>
        <p className="staff-pulse__thanks">
          {t(pulse.thanks === 'ok' ? 'staffPulse.thanksOk' : 'staffPulse.thanksIssue')}
          {pulse.queued > 0 ? <span>{t('staffPulse.queued')}</span> : null}
        </p>
      </aside>
    )
  }

  const noteValid = note.trim().length >= MIN_NOTE
  const submitIssue = (event) => {
    event.preventDefault()
    setTried(true)
    if (!noteValid) {
      noteRef.current?.focus()
      return
    }
    pulse.answer(false, { note, topics })
  }

  return (
    <aside className="staff-pulse" aria-labelledby={titleId}>
      <div className="staff-pulse__head">
        <span className="staff-pulse__icon" aria-hidden>
          <ShieldCheck size={18} />
        </span>
        <div>
          <p className="staff-pulse__eyebrow">
            {t(pulse.request ? 'staffPulse.requestedEyebrow' : 'staffPulse.eyebrow')}
          </p>
          <h2 id={titleId} className="staff-pulse__title">
            {t(mode === 'issue' ? 'staffPulse.issueTitle' : 'staffPulse.title')}
          </h2>
          {pulse.request?.note && mode === 'ask' ? (
            <p className="staff-pulse__request-note">{pulse.request.note}</p>
          ) : null}
        </div>
      </div>

      {mode === 'ask' ? (
        <div className="staff-pulse__actions">
          <button type="button" className="staff-pulse__yes" onClick={() => pulse.answer(true)}>
            <CheckCircle2 size={18} aria-hidden />
            {t('staffPulse.yes')}
          </button>
          <button type="button" className="staff-pulse__no" onClick={() => setMode('issue')}>
            <AlertTriangle size={18} aria-hidden />
            {t('staffPulse.no')}
          </button>
        </div>
      ) : (
        <form className="staff-pulse__form" onSubmit={submitIssue} noValidate>
          <fieldset className="staff-pulse__topics">
            <legend className="visually-hidden">{t('staffPulse.topicsLabel')}</legend>
            {PULSE_TOPICS.map((topic) => {
              const on = topics.includes(topic)
              return (
                <button
                  key={topic}
                  type="button"
                  className={`staff-pulse__topic${on ? ' is-on' : ''}`}
                  aria-pressed={on}
                  onClick={() =>
                    setTopics((current) =>
                      current.includes(topic) ? current.filter((item) => item !== topic) : [...current, topic],
                    )
                  }
                >
                  {t(`staffPulse.topics.${topic}`)}
                </button>
              )
            })}
          </fieldset>
          <label className="staff-pulse__label" htmlFor={noteId}>
            {t('staffPulse.noteLabel')}
          </label>
          <textarea
            id={noteId}
            ref={noteRef}
            className="staff-pulse__note"
            rows={3}
            maxLength={500}
            value={note}
            placeholder={t('staffPulse.notePlaceholder')}
            aria-invalid={tried && !noteValid ? true : undefined}
            aria-describedby={tried && !noteValid ? `${noteId}-error` : undefined}
            onChange={(event) => setNote(event.target.value)}
          />
          {tried && !noteValid ? (
            <p id={`${noteId}-error`} className="staff-pulse__error" role="alert">
              {t('staffPulse.noteRequired')}
            </p>
          ) : null}
          <div className="staff-pulse__actions">
            <button type="submit" className="staff-pulse__send">
              {t('staffPulse.send')}
            </button>
            <button type="button" className="staff-pulse__back" onClick={() => setMode('ask')}>
              {t('staffPulse.back')}
            </button>
          </div>
        </form>
      )}
    </aside>
  )
}
