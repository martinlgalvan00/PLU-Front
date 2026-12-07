import { useEffect, useRef, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Clock,
  HelpCircle,
  Play,
  RotateCcw,
  ScanLine,
  Volume2,
  XCircle,
} from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { playCheckinFeedback } from '../../lib/checkinFeedback.js'
import Pill from '../ui/Pill.jsx'

/**
 * Capítulos del tutorial de la puerta. Los videos los graba
 * `scripts/record-door-tutorial.mjs` sobre la pantalla real con datos
 * ficticios y ya traen los pasos subtitulados; viven en /public y no entran
 * al precache del service worker (solo se piden cuando alguien abre el
 * tutorial).
 */
const DOOR_TUTORIAL_CHAPTERS = Object.freeze(['scan', 'manual', 'list', 'offline'])
const VIDEO_BASE = '/tutorials/puerta'
/** Capítulos vistos en este teléfono: el avance sobrevive al cambio de turno. */
const WATCHED_KEY = 'plu:door-tutorial:watched'

/** Los mismos tonos que la columna de estado de la lista (CheckInAppPage). */
const LIST_STATE_TONES = Object.freeze({
  ready: 'success',
  done: 'info',
  unpaid: 'warning',
  blocked: 'neutral',
})

/** Cada resultado con el ícono y el tono de la tarjeta real del escaneo
 *  (`SCAN_VERDICTS` en useCheckInWorkspace) y el sonido que dispara. */
const SCAN_RESULTS = Object.freeze([
  { outcome: 'ready', Icon: ScanLine, tone: 'action' },
  { outcome: 'checkin_ok', Icon: CheckCircle2, tone: 'success' },
  { outcome: 'queued_offline', Icon: Clock, tone: 'warning' },
  { outcome: 'not_ready', Icon: HelpCircle, tone: 'warning' },
  { outcome: 'not_found', Icon: XCircle, tone: 'danger' },
])

function readWatched() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(WATCHED_KEY) ?? '[]')
    return new Set(Array.isArray(saved) ? saved.filter((id) => DOOR_TUTORIAL_CHAPTERS.includes(id)) : [])
  } catch {
    return new Set()
  }
}

/**
 * Un reproductor, no un manual: el video manda y al costado van el capítulo
 * en curso, el avance y la lista de los cuatro. Al terminar un video, el
 * siguiente queda a un toque. Los pasos en texto quedan plegados: son la
 * alternativa al video (sin señal, sin sonido o con lector de pantalla), no
 * un segundo relato al lado del que ya está subtitulado. Abajo, lo que se ve
 * en la pantalla real: las pastillas de la lista y las tarjetas del escaneo,
 * cada una con su sonido.
 */
export default function DoorTutorial() {
  const { t, messages } = useI18n()
  const guide = messages?.admin?.checkinApp?.guide ?? {}
  const videoRef = useRef(null)
  const [active, setActive] = useState(DOOR_TUTORIAL_CHAPTERS[0])
  const [failed, setFailed] = useState(() => new Set())
  const [watched, setWatched] = useState(readWatched)
  const [ended, setEnded] = useState(false)
  // Solo arranca solo cuando lo pidió un toque (capítulo o "Siguiente"):
  // abrir la pestaña no reproduce nada.
  const [autoplay, setAutoplay] = useState(false)

  const chapter = guide.chapters?.[active] ?? {}
  const videoFailed = failed.has(active)
  const activeIndex = DOOR_TUTORIAL_CHAPTERS.indexOf(active)
  const nextId = DOOR_TUTORIAL_CHAPTERS[activeIndex + 1] ?? null
  const total = DOOR_TUTORIAL_CHAPTERS.length

  useEffect(() => {
    try {
      window.localStorage.setItem(WATCHED_KEY, JSON.stringify([...watched]))
    } catch {
      // Sin almacenamiento (modo privado): el avance vive solo en esta visita.
    }
  }, [watched])

  function selectChapter(id) {
    setActive(id)
    setEnded(false)
    setAutoplay(true)
  }

  function markFailed() {
    setFailed((current) => new Set(current).add(active))
  }

  function handleEnded() {
    setWatched((current) => (current.has(active) ? current : new Set(current).add(active)))
    setEnded(true)
  }

  function replay() {
    setEnded(false)
    const video = videoRef.current
    if (!video) return
    video.currentTime = 0
    video.play()?.catch(() => {})
  }

  return (
    <section className="door-guide" aria-labelledby="door-guide-title">
      <header className="door-guide__head">
        <h1 id="door-guide-title">{t('admin.checkinApp.guide.title')}</h1>
        <p>{t('admin.checkinApp.guide.lead')}</p>
      </header>

      <div className="door-guide__body">
        <div className="door-guide__frame">
          {videoFailed ? (
            <p className="door-guide__unavailable" role="status">
              {t('admin.checkinApp.guide.unavailable')}
            </p>
          ) : (
            <video
              // Un elemento por capítulo: cambiar solo el src dejaba el
              // tiempo y el póster del capítulo anterior.
              key={active}
              ref={videoRef}
              className="door-guide__video"
              controls
              playsInline
              autoPlay={autoplay}
              preload="metadata"
              poster={`${VIDEO_BASE}/${active}.jpg`}
              aria-labelledby="door-guide-chapter"
              onPlay={() => setEnded(false)}
              onEnded={handleEnded}
              onError={markFailed}
            >
              <source src={`${VIDEO_BASE}/${active}.webm`} type="video/webm" onError={markFailed} />
            </video>
          )}

          {ended && !videoFailed ? (
            <div className="door-guide__end">
              <p className="door-guide__end-status" role="status">
                {nextId ? t('admin.checkinApp.guide.ended', { title: chapter.title }) : null}
                {!nextId ? (
                  <>
                    <CheckCircle2 size={28} aria-hidden />
                    {t('admin.checkinApp.guide.allDone')}
                  </>
                ) : null}
              </p>
              {nextId ? (
                <button
                  type="button"
                  className="door-guide__end-next"
                  onClick={() => selectChapter(nextId)}
                >
                  <span className="door-guide__end-play" aria-hidden>
                    <Play size={18} />
                  </span>
                  <span className="door-guide__end-copy">
                    <small>{t('admin.checkinApp.guide.next')}</small>
                    <strong>{guide.chapters?.[nextId]?.title}</strong>
                  </span>
                </button>
              ) : null}
              <button type="button" className="door-guide__end-replay" onClick={replay}>
                <RotateCcw size={15} aria-hidden />
                {t('admin.checkinApp.guide.replay')}
              </button>
            </div>
          ) : null}
        </div>

        <div className="door-guide__side">
          <div className="door-guide__now">
            <div className="door-guide__progress" aria-hidden>
              {DOOR_TUTORIAL_CHAPTERS.map((id) => (
                <span
                  key={id}
                  className={`door-guide__progress-seg${watched.has(id) ? ' is-watched' : ''}${
                    active === id ? ' is-active' : ''
                  }`}
                />
              ))}
            </div>
            <p className="door-guide__kicker">
              {t('admin.checkinApp.guide.chapterOf', { current: activeIndex + 1, total })}
              {watched.size > 0 ? (
                <span className="door-guide__watched">
                  {t('admin.checkinApp.guide.watched', { count: watched.size, total })}
                </span>
              ) : null}
            </p>
            <h2 id="door-guide-chapter">{chapter.title}</h2>
            <p className="door-guide__summary">{chapter.summary}</p>
          </div>

          <nav className="door-guide__chapters" aria-label={t('admin.checkinApp.guide.title')}>
            <ol>
              {DOOR_TUTORIAL_CHAPTERS.map((id, index) => {
                const isActive = active === id
                const isWatched = watched.has(id)
                return (
                  <li key={id}>
                    <button
                      type="button"
                      className={`door-guide__chapter${isActive ? ' is-active' : ''}${
                        isWatched ? ' is-watched' : ''
                      }`}
                      aria-current={isActive ? 'step' : undefined}
                      onClick={() => selectChapter(id)}
                    >
                      <span className="door-guide__chapter-index" aria-hidden>
                        {isActive ? (
                          <Play size={12} />
                        ) : isWatched ? (
                          <Check size={14} strokeWidth={3} />
                        ) : (
                          String(index + 1).padStart(2, '0')
                        )}
                      </span>
                      <span className="door-guide__chapter-title">
                        {guide.chapters?.[id]?.title}
                        {isWatched ? (
                          <span className="visually-hidden">
                            {' '}
                            ({t('admin.checkinApp.guide.watchedMark')})
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ol>
          </nav>

          <details className="door-guide__steps-toggle" open={videoFailed || undefined}>
            <summary>{t('admin.checkinApp.guide.stepsToggle')}</summary>
            <ol className="door-guide__steps" aria-label={t('admin.checkinApp.guide.stepsLabel')}>
              {(chapter.steps ?? []).map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </details>
        </div>
      </div>

      <div className="door-guide__reference">
        <section className="door-guide__ref-block" aria-labelledby="door-guide-sounds">
          <h2 id="door-guide-sounds">{t('admin.checkinApp.guide.soundsTitle')}</h2>
          <p className="door-guide__ref-lead">{t('admin.checkinApp.guide.soundsLead')}</p>
          <ul className="door-guide__results">
            {SCAN_RESULTS.map(({ outcome, Icon, tone }) => {
              const [label, meaning] = guide.sounds?.[outcome] ?? []
              return (
                <li key={outcome}>
                  <button
                    type="button"
                    className={`door-guide__result door-guide__result--${tone}`}
                    // Siempre suena, aunque el puesto tenga el sonido apagado:
                    // es para aprenderlo.
                    onClick={() =>
                      playCheckinFeedback(outcome, { soundEnabled: true, vibrateEnabled: true })
                    }
                  >
                    <Icon size={22} className="door-guide__result-icon" aria-hidden />
                    <span className="door-guide__result-copy">
                      <span className="visually-hidden">{t('admin.checkinApp.guide.soundPlay')} </span>
                      <strong>{label}</strong>
                      <small>{meaning}</small>
                    </span>
                    <Volume2 size={16} className="door-guide__result-sound" aria-hidden />
                  </button>
                </li>
              )
            })}
          </ul>
        </section>

        <section className="door-guide__ref-block" aria-labelledby="door-guide-states">
          <h2 id="door-guide-states">{t('admin.checkinApp.guide.statesTitle')}</h2>
          <dl className="door-guide__states">
            {Object.entries(LIST_STATE_TONES).map(([key, tone]) => {
              const [label, meaning] = guide.states?.[key] ?? []
              return (
                <div key={key} className="door-guide__state">
                  <dt>
                    <Pill tone={tone}>{label}</Pill>
                  </dt>
                  <dd>{meaning}</dd>
                </div>
              )
            })}
          </dl>
        </section>
      </div>
    </section>
  )
}
