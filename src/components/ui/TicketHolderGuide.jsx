import '../../styles/components/ticket-guide.css'
import { useEffect, useId, useRef, useState } from 'react'
import { ArrowRight, Check, Play, RotateCcw } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'

/**
 * "Cómo usar tu entrada": tres videos cortos para quien ya tiene su QR. Los
 * graba `scripts/record-ticket-tutorial.mjs` sobre las pantallas reales con
 * personas ficticias y ya traen los pasos subtitulados (sin audio, H.264: los
 * reproduce cualquier teléfono). Viven en /public y no entran al precache: solo se piden cuando alguien da play.
 */
export const TICKET_GUIDE_CHAPTERS = Object.freeze([
  { id: 'entrar', file: 'entrar' },
  { id: 'cronograma', file: 'cronograma' },
  { id: 'sinSenal', file: 'sin-senal' },
])
const VIDEO_BASE = '/tutorials/entradas'
/** Videos vistos en este dispositivo. */
const WATCHED_KEY = 'plu:ticket-guide:watched'

function readWatched() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(WATCHED_KEY) ?? '[]')
    const ids = TICKET_GUIDE_CHAPTERS.map((chapter) => chapter.id)
    return new Set(Array.isArray(saved) ? saved.filter((id) => ids.includes(id)) : [])
  } catch {
    return new Set()
  }
}

/**
 * Un reproductor vertical (los videos son 9:16, como el teléfono en la
 * puerta) y al costado los tres capítulos. Nada arranca solo: el primer play
 * lo da la persona; después, "Siguiente" encadena. Los pasos en texto quedan
 * plegados como alternativa (sin datos, lector de pantalla).
 *
 * `events`: los torneos de las entradas de la cuenta, para ir a su cronograma.
 */
export default function TicketHolderGuide({ events = [], onNavigate = null }) {
  const { t, messages } = useI18n()
  const headingId = useId()
  const videoRef = useRef(null)
  const [active, setActive] = useState(TICKET_GUIDE_CHAPTERS[0].id)
  const [started, setStarted] = useState(false)
  const [ended, setEnded] = useState(false)
  const [failed, setFailed] = useState(() => new Set())
  const [watched, setWatched] = useState(readWatched)

  const total = TICKET_GUIDE_CHAPTERS.length
  const index = TICKET_GUIDE_CHAPTERS.findIndex((chapter) => chapter.id === active)
  const chapter = TICKET_GUIDE_CHAPTERS[index]
  const next = TICKET_GUIDE_CHAPTERS[index + 1] ?? null
  const copy = messages.ticketGuide?.chapters?.[active] ?? {}
  const steps = Array.isArray(copy.steps) ? copy.steps : []
  const src = `${VIDEO_BASE}/${chapter.file}`

  useEffect(() => {
    try {
      window.localStorage.setItem(WATCHED_KEY, JSON.stringify([...watched]))
    } catch {
      // Sin almacenamiento: el avance vale solo en esta visita.
    }
  }, [watched])

  // Cambiar de capítulo con un toque ya es la intención de verlo.
  useEffect(() => {
    if (!started) return
    videoRef.current?.play()?.catch(() => {})
  }, [active, started])

  function select(id, { play = true } = {}) {
    setActive(id)
    setEnded(false)
    if (play) setStarted(true)
  }

  function handleEnded() {
    setEnded(true)
    setWatched((current) => (current.has(active) ? current : new Set(current).add(active)))
  }

  function replay() {
    setEnded(false)
    const video = videoRef.current
    if (!video) return
    video.currentTime = 0
    video.play()?.catch(() => {})
  }

  const videoFailed = failed.has(active)
  const scheduleEvents =
    active === 'cronograma' && onNavigate ? events.filter((event) => event?.slug) : []

  return (
    <section className="ticket-guide" aria-labelledby={headingId}>
      <header className="ticket-guide__head">
        <span className="ticket-guide__eyebrow">{t('ticketGuide.eyebrow')}</span>
        <h3 id={headingId}>{t('ticketGuide.title')}</h3>
        <p>{t('ticketGuide.lead')}</p>
      </header>

      <div className="ticket-guide__body">
        <div className="ticket-guide__player">
          {videoFailed ? (
            <p className="ticket-guide__unavailable" role="status">
              {t('ticketGuide.unavailable')}
            </p>
          ) : (
            <video
              key={chapter.file}
              ref={videoRef}
              className="ticket-guide__video"
              controls={started}
              playsInline
              muted
              preload="none"
              poster={`${src}.jpg`}
              aria-label={copy.title}
              onEnded={handleEnded}
              src={`${src}.mp4`}
              onError={() => setFailed((current) => new Set(current).add(active))}
            />
          )}
          {!started && !videoFailed ? (
            <button type="button" className="ticket-guide__cover" onClick={() => select(active)}>
              <span className="ticket-guide__cover-play" aria-hidden>
                <Play size={20} fill="currentColor" />
              </span>
              <span className="ticket-guide__cover-label">{t('ticketGuide.play')}</span>
            </button>
          ) : null}
          {ended && !videoFailed ? (
            <div className="ticket-guide__ended">
              {next ? (
                <button
                  type="button"
                  className="ticket-guide__next"
                  onClick={() => select(next.id)}
                >
                  <small>{t('ticketGuide.next')}</small>
                  <span>{messages.ticketGuide?.chapters?.[next.id]?.title}</span>
                  <ArrowRight size={18} aria-hidden />
                </button>
              ) : (
                <p className="ticket-guide__done">{t('ticketGuide.allDone')}</p>
              )}
              <button type="button" className="ticket-guide__replay" onClick={replay}>
                <RotateCcw size={16} aria-hidden />
                {t('ticketGuide.replay')}
              </button>
            </div>
          ) : null}
        </div>

        <div className="ticket-guide__side">
          <p className="ticket-guide__progress">
            {t('ticketGuide.watchedCount', { count: watched.size, total })}
          </p>
          <ol className="ticket-guide__chapters" aria-label={t('ticketGuide.chaptersAria')}>
            {TICKET_GUIDE_CHAPTERS.map((item, position) => {
              const itemCopy = messages.ticketGuide?.chapters?.[item.id] ?? {}
              const isActive = item.id === active
              const seen = watched.has(item.id)
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className="ticket-guide__chapter"
                    aria-current={isActive ? 'step' : undefined}
                    onClick={() => select(item.id)}
                  >
                    <span className="ticket-guide__chapter-mark" aria-hidden>
                      {seen ? <Check size={14} strokeWidth={2.5} /> : position + 1}
                    </span>
                    <span className="ticket-guide__chapter-text">
                      <span className="ticket-guide__chapter-title">
                        {itemCopy.title}
                        {seen ? (
                          <span className="visually-hidden"> ({t('ticketGuide.watched')})</span>
                        ) : null}
                      </span>
                      <span className="ticket-guide__chapter-summary">{itemCopy.summary}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>

          <details className="ticket-guide__steps" open={videoFailed || undefined}>
            <summary>
              {t('ticketGuide.stepsToggle')}
              <span className="ticket-guide__steps-of">
                {t('ticketGuide.chapterOf', { current: index + 1, total })}
              </span>
            </summary>
            <ol>
              {steps.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ol>
          </details>

          {scheduleEvents.length ? (
            <div className="ticket-guide__links">
              {scheduleEvents.map((event) => (
                <button
                  key={event.slug}
                  type="button"
                  className="ticket-guide__link"
                  onClick={() => onNavigate('events', { eventSlug: event.slug })}
                >
                  {t('ticketGuide.viewEvent', { event: event.title })}
                  <ArrowRight size={16} aria-hidden />
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}
