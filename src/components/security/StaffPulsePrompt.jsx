import { useEffect, useId, useRef, useState } from 'react'
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ListChecks,
  MoreHorizontal,
  ShieldCheck,
  UserX,
  Users,
  WifiOff,
} from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useStaffPulse } from '../../hooks/useStaffPulse.js'
import { PULSE_TOPICS } from '../../lib/staffPulse.js'
import '../../styles/components/staff-pulse.css'

const MIN_NOTE = 3
/** Sin contestar, la barra se achica a una pastilla para no quedar encima. */
const PULSE_COLLAPSE_MS = 90_000

const TOPIC_ICONS = {
  camera: Camera,
  signal: WifiOff,
  list: ListChecks,
  crowd: Users,
  people: UserX,
  other: MoreHorizontal,
}

/**
 * "¿Todo OK?" para quien opera la puerta, pensado para contestarse al pasar:
 *
 * - Una barra de un renglón abajo: "Todo OK" es un toque. Nunca tapa un
 *   ingreso en pantalla (`hidden` / puerta ocupada) y, si nadie la contesta en
 *   90 s, se achica a una pastilla que se abre al tocarla.
 * - "Problema": temas grandes para tocar; con uno alcanza. El detalle escrito
 *   es opcional (no abre el teclado solo). Sin detalle, el aviso lleva el
 *   nombre de los temas elegidos.
 */
export default function StaffPulsePrompt({
  eventSlug,
  accountId,
  pendingOffline,
  online,
  /** Nombre del puesto o zona, para la pregunta ("¿Todo OK en Puerta 1?"). */
  gate = null,
  /** La pantalla tiene algo que no se puede tapar (una ficha esperando Pasa/No pasa). */
  hidden = false,
  send,
  fetchRequest,
}) {
  const { t } = useI18n()
  const pulse = useStaffPulse({ eventSlug, accountId, pendingOffline, online, send, fetchRequest })
  const [mode, setMode] = useState('ask')
  const [collapsed, setCollapsed] = useState(false)
  const [note, setNote] = useState('')
  const [topics, setTopics] = useState([])
  const [tried, setTried] = useState(false)
  const titleId = useId()
  const noteId = useId()
  const hintId = useId()
  const issueTitleRef = useRef(null)
  const requestId = pulse.request?.id ?? null

  // Pregunta nueva: arranca abierta y limpia. Un pedido de la organización que
  // llega con la pregunta ya abierta solo la despliega: no borra un «Problema»
  // a medio contar.
  const wasOpenRef = useRef(false)
  useEffect(() => {
    const wasOpen = wasOpenRef.current
    wasOpenRef.current = pulse.open
    if (!pulse.open) return
    setCollapsed(false)
    if (wasOpen) return
    setMode('ask')
    setNote('')
    setTopics([])
    setTried(false)
  }, [pulse.open, requestId])

  useEffect(() => {
    if (!pulse.open || mode !== 'ask' || collapsed) return undefined
    const timer = setTimeout(() => setCollapsed(true), PULSE_COLLAPSE_MS)
    return () => clearTimeout(timer)
  }, [collapsed, mode, pulse.open])

  // Al pasar a "Problema" el foco va al título, no a un campo: el teclado no
  // se abre solo y el lector de pantalla anuncia el paso.
  useEffect(() => {
    if (mode === 'issue') issueTitleRef.current?.focus({ preventScroll: true })
  }, [mode])

  if (!pulse.visible || (hidden && !pulse.thanks)) return null

  if (pulse.thanks) {
    return (
      <aside className="staff-pulse staff-pulse--thanks" role="status">
        <span className={`staff-pulse__mark staff-pulse__mark--${pulse.thanks}`} aria-hidden>
          {pulse.thanks === 'ok' ? <Check size={16} strokeWidth={2.4} /> : <AlertTriangle size={16} />}
        </span>
        <p className="staff-pulse__thanks">
          {t(pulse.thanks === 'ok' ? 'staffPulse.thanksOk' : 'staffPulse.thanksIssue')}
          {pulse.queued > 0 ? <span>{t('staffPulse.queued')}</span> : null}
        </p>
      </aside>
    )
  }

  const question = gate ? t('staffPulse.titleAt', { gate }) : t('staffPulse.title')

  if (collapsed && mode === 'ask') {
    return (
      <aside className="staff-pulse staff-pulse--pill" aria-label={question}>
        <button type="button" className="staff-pulse__pill" onClick={() => setCollapsed(false)}>
          <span className="staff-pulse__dot" aria-hidden />
          {t('staffPulse.pill')}
        </button>
      </aside>
    )
  }

  const noteText = note.trim()
  const ready = topics.length > 0 || noteText.length >= MIN_NOTE
  const toggleTopic = (topic) =>
    setTopics((current) =>
      current.includes(topic) ? current.filter((item) => item !== topic) : [...current, topic],
    )
  const submitIssue = (event) => {
    event.preventDefault()
    setTried(true)
    if (!ready) return
    // El servidor pide una explicación: sin detalle escrito, van los temas.
    const text =
      noteText.length >= MIN_NOTE
        ? noteText
        : topics.map((topic) => t(`staffPulse.topics.${topic}`)).join(' · ')
    pulse.answer(false, { note: text, topics })
  }

  if (mode === 'issue') {
    return (
      <aside
        className="staff-pulse staff-pulse--issue"
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setMode('ask')
        }}
      >
        <form className="staff-pulse__form" onSubmit={submitIssue} noValidate>
          <h2 id={titleId} ref={issueTitleRef} tabIndex={-1} className="staff-pulse__title">
            {t('staffPulse.issueTitle')}
          </h2>
          <fieldset className="staff-pulse__topics">
            <legend className="visually-hidden">{t('staffPulse.topicsLabel')}</legend>
            {PULSE_TOPICS.map((topic) => {
              const Icon = TOPIC_ICONS[topic] ?? MoreHorizontal
              return (
                <button
                  key={topic}
                  type="button"
                  className="staff-pulse__topic"
                  aria-pressed={topics.includes(topic)}
                  onClick={() => toggleTopic(topic)}
                >
                  <Icon size={17} aria-hidden />
                  {t(`staffPulse.topics.${topic}`)}
                </button>
              )
            })}
          </fieldset>
          <label className="visually-hidden" htmlFor={noteId}>
            {t('staffPulse.noteLabel')}
          </label>
          <input
            id={noteId}
            className="staff-pulse__note"
            type="text"
            maxLength={500}
            autoComplete="off"
            enterKeyHint="send"
            value={note}
            placeholder={t('staffPulse.notePlaceholder')}
            aria-describedby={tried && !ready ? hintId : undefined}
            onChange={(event) => setNote(event.target.value)}
          />
          {tried && !ready ? (
            <p id={hintId} className="staff-pulse__hint" role="alert">
              {t('staffPulse.noteRequired')}
            </p>
          ) : null}
          <div className="staff-pulse__issue-actions">
            <button type="button" className="staff-pulse__back" onClick={() => setMode('ask')}>
              {t('staffPulse.back')}
            </button>
            <button type="submit" className="staff-pulse__send" aria-disabled={!ready || undefined}>
              {t('staffPulse.send')}
            </button>
          </div>
        </form>
      </aside>
    )
  }

  return (
    <aside className="staff-pulse staff-pulse--ask" aria-labelledby={titleId}>
      <div className="staff-pulse__copy">
        <h2 id={titleId} className="staff-pulse__title">
          <ShieldCheck size={16} aria-hidden className="staff-pulse__title-icon" />
          {question}
        </h2>
        {pulse.request ? (
          <p className="staff-pulse__sub">
            {t('staffPulse.requested')}
            {pulse.request.note ? ` · ${pulse.request.note}` : ''}
          </p>
        ) : null}
      </div>
      <div className="staff-pulse__actions">
        <button type="button" className="staff-pulse__no" onClick={() => setMode('issue')}>
          {t('staffPulse.no')}
        </button>
        <button type="button" className="staff-pulse__yes" onClick={() => pulse.answer(true)}>
          <CheckCircle2 size={17} aria-hidden />
          {t('staffPulse.yes')}
        </button>
      </div>
    </aside>
  )
}
