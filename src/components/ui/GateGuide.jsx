import '../../styles/components/ticket-guide.css'
import { useEffect, useId, useRef, useState } from 'react'
import { ArrowRight, Check, Play, RotateCcw } from 'lucide-react'
import { useGateGuideCopy } from './useGateGuideCopy.js'

function readWatched(key, ids) {
  try {
    const saved = JSON.parse(window.localStorage.getItem(key) ?? '[]')
    return new Set(Array.isArray(saved) ? saved.filter((id) => ids.includes(id)) : [])
  } catch {
    return new Set()
  }
}

/**
 * Reproductor de tutoriales para quien va a entrar con un QR (entradas y
 * credencial del atleta). Los videos son 9:16, como el teléfono en la puerta,
 * graban pantallas reales con personas ficticias y ya traen los pasos
 * subtitulados (sin audio, H.264: los reproduce cualquier teléfono). Viven en
 * /public y no entran al precache: solo se piden cuando alguien da play.
 * Antes del primer play ni siquiera hay `<video>`: el póster es una imagen
 * diferida, que tampoco baja si la guía nunca entra en pantalla.
 *
 * Nada arranca solo: el primer play lo da la persona; después, "Siguiente"
 * encadena. Los pasos en texto quedan plegados como alternativa (sin datos,
 * lector de pantalla) y se abren solos si el video no carga.
 *
 * - `chapters`: `{ id, file }` en orden; `file` es el nombre en `videoBase`.
 * - `copyKey`: la rama de mensajes con eyebrow, title, lead, chaptersAria,
 *   allDone y `chapters[id]` (`title`, `summary`, `steps`).
 * - `watchedKey`: dónde recuerda este dispositivo qué videos ya vio.
 * - `renderExtra(id)`: algo más bajo los pasos del capítulo activo.
 */
export default function GateGuide({ chapters, videoBase, copyKey, watchedKey, renderExtra = null }) {
  const { t, messages } = useGateGuideCopy()
  const headingId = useId()
  const videoRef = useRef(null)
  const ids = chapters.map((chapter) => chapter.id)
  const [active, setActive] = useState(chapters[0].id)
  const [started, setStarted] = useState(false)
  const [ended, setEnded] = useState(false)
  const [failed, setFailed] = useState(() => new Set())
  const [watched, setWatched] = useState(() => readWatched(watchedKey, ids))

  const total = chapters.length
  // Si la lista cambia y el activo ya no está, vuelve al primero.
  const index = Math.max(0, ids.indexOf(active))
  const chapter = chapters[index]
  const next = chapters[index + 1] ?? null
  const guide = messages[copyKey] ?? {}
  const copy = guide.chapters?.[chapter.id] ?? {}
  const steps = Array.isArray(copy.steps) ? copy.steps : []
  const src = `${videoBase}/${chapter.file}`
  const seenCount = ids.filter((id) => watched.has(id)).length

  useEffect(() => {
    try {
      window.localStorage.setItem(watchedKey, JSON.stringify([...watched]))
    } catch {
      // Sin almacenamiento: el avance vale solo en esta visita.
    }
  }, [watched, watchedKey])

  // Cambiar de capítulo con un toque ya es la intención de verlo.
  useEffect(() => {
    if (!started) return
    videoRef.current?.play()?.catch(() => {})
  }, [active, started])

  function select(id) {
    setActive(id)
    setEnded(false)
    setStarted(true)
  }

  function handleEnded() {
    setEnded(true)
    setWatched((current) => (current.has(chapter.id) ? current : new Set(current).add(chapter.id)))
  }

  function replay() {
    setEnded(false)
    const video = videoRef.current
    if (!video) return
    video.currentTime = 0
    video.play()?.catch(() => {})
  }

  const videoFailed = failed.has(chapter.id)

  return (
    <section className="ticket-guide" aria-labelledby={headingId}>
      <header className="ticket-guide__head">
        <span className="ticket-guide__eyebrow">{guide.eyebrow}</span>
        <h3 id={headingId}>{guide.title}</h3>
        <p>{guide.lead}</p>
      </header>

      <div className="ticket-guide__body">
        <div className="ticket-guide__player">
          {videoFailed ? (
            <p className="ticket-guide__unavailable" role="status">
              {t('gateGuide.unavailable')}
            </p>
          ) : !started ? (
            <img
              className="ticket-guide__video"
              src={`${src}.webp`}
              alt=""
              width={540}
              height={960}
              loading="lazy"
              decoding="async"
            />
          ) : (
            <video
              key={chapter.file}
              ref={videoRef}
              className="ticket-guide__video"
              controls
              playsInline
              muted
              autoPlay
              poster={`${src}.webp`}
              aria-label={copy.title}
              onEnded={handleEnded}
              src={`${src}.mp4`}
              onError={() => setFailed((current) => new Set(current).add(chapter.id))}
            />
          )}
          {!started && !videoFailed ? (
            <button type="button" className="ticket-guide__cover" onClick={() => select(chapter.id)}>
              <span className="ticket-guide__cover-play" aria-hidden>
                <Play size={20} fill="currentColor" />
              </span>
              <span className="ticket-guide__cover-label">{t('gateGuide.play')}</span>
            </button>
          ) : null}
          {ended && !videoFailed ? (
            <div className="ticket-guide__ended">
              {next ? (
                <button type="button" className="ticket-guide__next" onClick={() => select(next.id)}>
                  <small>{t('gateGuide.next')}</small>
                  <span>{guide.chapters?.[next.id]?.title}</span>
                  <ArrowRight size={18} aria-hidden />
                </button>
              ) : (
                <p className="ticket-guide__done">{guide.allDone}</p>
              )}
              <button type="button" className="ticket-guide__replay" onClick={replay}>
                <RotateCcw size={16} aria-hidden />
                {t('gateGuide.replay')}
              </button>
            </div>
          ) : null}
        </div>

        <div className="ticket-guide__side">
          <p className="ticket-guide__progress">
            {t('gateGuide.watchedCount', { count: seenCount, total })}
          </p>
          <ol className="ticket-guide__chapters" aria-label={guide.chaptersAria}>
            {chapters.map((item, position) => {
              const itemCopy = guide.chapters?.[item.id] ?? {}
              const seen = watched.has(item.id)
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className="ticket-guide__chapter"
                    aria-current={item.id === chapter.id ? 'step' : undefined}
                    onClick={() => select(item.id)}
                  >
                    <span className="ticket-guide__chapter-mark" aria-hidden>
                      {seen ? <Check size={14} strokeWidth={2.5} /> : position + 1}
                    </span>
                    <span className="ticket-guide__chapter-text">
                      <span className="ticket-guide__chapter-title">
                        {itemCopy.title}
                        {seen ? (
                          <span className="visually-hidden"> ({t('gateGuide.watched')})</span>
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
              {t('gateGuide.stepsToggle')}
              <span className="ticket-guide__steps-of">
                {t('gateGuide.chapterOf', { current: index + 1, total })}
              </span>
            </summary>
            <ol>
              {steps.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ol>
          </details>

          {renderExtra ? renderExtra(chapter.id) : null}
        </div>
      </div>
    </section>
  )
}
