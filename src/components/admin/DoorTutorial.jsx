import { useEffect, useRef, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Clock,
  Download,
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
 * ficticios y ya traen los pasos subtitulados. Cada capítulo va en .mp4
 * (H.264, el que lee Safari/iPhone) y .webm; viven en /public y no entran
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

function readWatched(key, chapters) {
  try {
    const saved = JSON.parse(window.localStorage.getItem(key) ?? '[]')
    return new Set(Array.isArray(saved) ? saved.filter((id) => chapters.includes(id)) : [])
  } catch {
    return new Set()
  }
}

/** Lee un objeto anidado de los mensajes por su ruta ('admin.checkinApp.guide'). */
function messagesAt(messages, path) {
  return path.split('.').reduce((node, key) => node?.[key], messages) ?? {}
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
export default function DoorTutorial({
  // El puesto de Seguridad reusa este reproductor con sus propios capítulos,
  // videos, textos y resultados. Sin props es la puerta del panel, como antes.
  chapters = DOOR_TUTORIAL_CHAPTERS,
  videoBase = VIDEO_BASE,
  guidePath = 'admin.checkinApp.guide',
  watchedKey = WATCHED_KEY,
  results = SCAN_RESULTS,
  states = LIST_STATE_TONES,
  onWatchedChange,
  children,
}) {
  const { t, messages } = useI18n()
  const guide = messagesAt(messages, guidePath)
  // Los textos del reproductor (siguiente, repetir, capítulo N de M) son los mismos.
  const g = (key, vars) =>
    guide[key] !== undefined ? t(`${guidePath}.${key}`, vars) : t(`admin.checkinApp.guide.${key}`, vars)
  const videoRef = useRef(null)
  const [active, setActive] = useState(chapters[0])
  const [failed, setFailed] = useState(() => new Set())
  const [watched, setWatched] = useState(() => readWatched(watchedKey, chapters))
  const [ended, setEnded] = useState(false)
  // La portada del capítulo es HTML con los colores del tema (el póster del
  // video era una placa blanca que encandilaba en oscuro) y se va al reproducir.
  const [started, setStarted] = useState(false)
  // Solo arranca solo cuando lo pidió un toque (capítulo o "Siguiente"):
  // abrir la pestaña no reproduce nada.
  const [autoplay, setAutoplay] = useState(false)

  const chapter = guide.chapters?.[active] ?? {}
  const videoFailed = failed.has(active)
  const activeIndex = chapters.indexOf(active)
  const nextId = chapters[activeIndex + 1] ?? null
  const total = chapters.length
  // Se baja con un nombre que se entiende fuera de la app (WhatsApp, galería):
  // "PLU - 01 - Escanear y confirmar.mp4". Sin ":" ni "/", que Windows no acepta.
  const downloadName = `PLU - ${String(activeIndex + 1).padStart(2, '0')} - ${String(chapter.title ?? active)
    .replace(/[:/\\?*"<>|]/g, ' -')
    .replace(/\s+/g, ' ')
    .trim()}.mp4`

  useEffect(() => {
    try {
      window.localStorage.setItem(watchedKey, JSON.stringify([...watched]))
    } catch {
      // Sin almacenamiento (modo privado): el avance vive solo en esta visita.
    }
    onWatchedChange?.(watched.size, total)
  }, [watched, watchedKey, onWatchedChange, total])

  function selectChapter(id) {
    if (id !== active) setStarted(false)
    setActive(id)
    setEnded(false)
    setAutoplay(true)
  }

  function playFromCover() {
    setStarted(true)
    videoRef.current?.play()?.catch(() => {})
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
        <h1 id="door-guide-title">{g('title')}</h1>
        <p>{g('lead')}</p>
      </header>

      <div className="door-guide__body">
        <div className="door-guide__frame">
          {videoFailed ? (
            <p className="door-guide__unavailable" role="status">
              {g('unavailable')}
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
              // Nada se baja hasta el play: con "metadata", abrir el tutorial
              // ya traía ~450 kB del video para mostrar su duración.
              preload="none"
              aria-labelledby="door-guide-chapter"
              onPlay={() => {
                setStarted(true)
                setEnded(false)
              }}
              onEnded={handleEnded}
              onError={markFailed}
            >
              {/* MP4 (H.264) primero: el iPhone no reproduce WebM y era el
                  "no se puede ver en este dispositivo" del puesto. El error
                  va solo en la última fuente: el navegador prueba la que
                  sigue antes de darse por vencido. */}
              <source src={`${videoBase}/${active}.mp4`} type="video/mp4" />
              <source src={`${videoBase}/${active}.webm`} type="video/webm" onError={markFailed} />
            </video>
          )}

          {!started && !videoFailed ? (
            <button type="button" className="door-guide__cover" onClick={playFromCover}>
              <span className="door-guide__cover-kicker">
                {g('chapterOf', { current: activeIndex + 1, total })}
              </span>
              <span className="door-guide__cover-title">{chapter.title}</span>
              <span className="door-guide__cover-summary">{chapter.summary}</span>
              <span className="door-guide__cover-play">
                <Play size={18} aria-hidden />
                {g('play')}
              </span>
            </button>
          ) : null}

          {ended && !videoFailed ? (
            <div className="door-guide__end">
              <p className="door-guide__end-status" role="status">
                {nextId ? g('ended', { title: chapter.title }) : null}
                {!nextId ? (
                  <>
                    <CheckCircle2 size={28} aria-hidden />
                    {g('allDone')}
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
                    <small>{g('next')}</small>
                    <strong>{guide.chapters?.[nextId]?.title}</strong>
                  </span>
                </button>
              ) : null}
              <button type="button" className="door-guide__end-replay" onClick={replay}>
                <RotateCcw size={15} aria-hidden />
                {g('replay')}
              </button>
            </div>
          ) : null}
        </div>

        <div className="door-guide__side">
          <div className="door-guide__now">
            <div className="door-guide__progress" aria-hidden>
              {chapters.map((id) => (
                <span
                  key={id}
                  className={`door-guide__progress-seg${watched.has(id) ? ' is-watched' : ''}${
                    active === id ? ' is-active' : ''
                  }`}
                />
              ))}
            </div>
            <p className="door-guide__kicker">
              {g('chapterOf', { current: activeIndex + 1, total })}
              {watched.size > 0 ? (
                <span className="door-guide__watched">
                  {g('watched', { count: watched.size, total })}
                </span>
              ) : null}
            </p>
            <h2 id="door-guide-chapter">{chapter.title}</h2>
            <p className="door-guide__summary">{chapter.summary}</p>
          </div>

          <nav className="door-guide__chapters" aria-label={g('title')}>
            <ol>
              {chapters.map((id, index) => {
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
                            ({g('watchedMark')})
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ol>
          </nav>

          {/* MP4 (H.264 + AAC): el que WhatsApp manda como video y el iPhone
              guarda en Fotos. */}
          <a
            className="door-guide__download"
            href={`${videoBase}/${active}.mp4`}
            download={downloadName}
          >
            <Download size={16} aria-hidden />
            <span>
              <strong>{g('download')}</strong>
              <small>{g('downloadHint')}</small>
            </span>
          </a>

          <details className="door-guide__steps-toggle" open={videoFailed || undefined}>
            <summary>{g('stepsToggle')}</summary>
            <ol className="door-guide__steps" aria-label={g('stepsLabel')}>
              {(chapter.steps ?? []).map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </details>
        </div>
      </div>

      <div className={`door-guide__reference${states ? '' : ' door-guide__reference--single'}`}>
        <section className="door-guide__ref-block" aria-labelledby="door-guide-sounds">
          <h2 id="door-guide-sounds">{g('soundsTitle')}</h2>
          <p className="door-guide__ref-lead">{g('soundsLead')}</p>
          <ul className="door-guide__results">
            {results.map(({ outcome, sound, Icon, tone }) => {
              // [nombre, cuándo aparece, qué hacés]: el tercero es opcional
              // (la puerta del panel trae dos).
              const [label, meaning, action] = guide.sounds?.[outcome] ?? []
              return (
                <li key={outcome}>
                  <button
                    type="button"
                    className={`door-guide__result door-guide__result--${tone}`}
                    // Siempre suena, aunque el puesto tenga el sonido apagado:
                    // es para aprenderlo.
                    onClick={() =>
                      playCheckinFeedback(sound ?? outcome, { soundEnabled: true, vibrateEnabled: true })
                    }
                  >
                    <Icon size={22} className="door-guide__result-icon" aria-hidden />
                    <span className="door-guide__result-copy">
                      <span className="visually-hidden">{g('soundPlay')} </span>
                      <strong>{label}</strong>
                      <small>{meaning}</small>
                      {action ? <small className="door-guide__result-action">{action}</small> : null}
                    </span>
                    <Volume2 size={16} className="door-guide__result-sound" aria-hidden />
                  </button>
                </li>
              )
            })}
          </ul>
        </section>

        {states ? (
        <section className="door-guide__ref-block" aria-labelledby="door-guide-states">
          <h2 id="door-guide-states">{g('statesTitle')}</h2>
          <dl className="door-guide__states">
            {Object.entries(states).map(([key, tone]) => {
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
        ) : null}
      </div>

      {/* Lo que más se pregunta en la puerta, en una línea cada uno: qué ves
          y qué hacés. Sirve también sin video (sin señal o sin sonido). */}
      {Array.isArray(guide.trouble) && guide.trouble.length > 0 ? (
        <section className="door-guide__trouble" aria-labelledby="door-guide-trouble">
          <h2 id="door-guide-trouble">{guide.troubleTitle}</h2>
          <dl className="door-guide__trouble-list">
            {guide.trouble.map(([when, what]) => (
              <div key={when} className="door-guide__trouble-item">
                <dt>{when}</dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      {children}
    </section>
  )
}
