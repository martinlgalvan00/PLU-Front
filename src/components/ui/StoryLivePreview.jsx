import { useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import {
  STORY_SIZE,
  drawStoryFrame,
  prepareStoryScene,
  storyDuration,
  storyStillTime,
} from '../../services/storyCardService.js'

// Segundos que se queda sobre el último cuadro (la pieza final) antes de repetir.
const HOLD = 1.6
// El video final es de 30 cuadros por segundo: no hace falta dibujar más.
const FRAME_MS = 1000 / 30 - 2

function formatClock(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/**
 * Vista previa en vivo del video de la historia.
 *
 * Recorre la MISMA escena que codifica storyVideoService (prepareStoryScene +
 * drawStoryFrame) directo en un canvas, a tiempo real. No pasa por el códec ni
 * por un <video>: arranca en menos de un segundo, anda igual en iPhone,
 * Android y escritorio (sin autoplay bloqueado ni decodificadores que
 * cambien de un teléfono a otro) y se puede adelantar o repetir al toque.
 * El archivo para compartir se genera aparte; esto es solo para mirar y elegir.
 *
 * Props:
 *   sceneKey  identidad de la pieza (diseño, variante y duración); al cambiar
 *             se prepara la escena nueva.
 *   data      lo que recibe prepareStoryScene.
 *   duration  segundos del video (15 o 20).
 *   poster    PNG de la pieza: se ve mientras se prepara la escena.
 *   autoPlay  arrancar solo (no con movimiento reducido).
 */
export default function StoryLivePreview({ sceneKey, data, duration, poster, autoPlay = true, alt }) {
  const { t } = useI18n()
  const length = storyDuration(duration)
  const end = storyStillTime(length)
  const cycle = end + HOLD

  const canvasRef = useRef(null)
  const dataRef = useRef(data)
  dataRef.current = data
  const paintRef = useRef(null)
  const offsetRef = useRef(0)
  const startedRef = useRef(0)
  const autoPlayRef = useRef(autoPlay)
  autoPlayRef.current = autoPlay

  const [scene, setScene] = useState(null)
  const [failed, setFailed] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [clock, setClock] = useState(0)

  // La escena de esta pieza (tarda menos de un segundo).
  useEffect(() => {
    let cancelled = false
    setScene(null)
    setFailed(false)
    setPlaying(false)
    setClock(0)
    offsetRef.current = 0
    prepareStoryScene(dataRef.current, { duration: length })
      .then((next) => {
        if (!cancelled) setScene(next)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
    // La clave resume diseño, variante y duración; `data` cambia de identidad
    // en cada render del padre.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneKey, length])

  // Con la escena lista: lienzo a la resolución que se ve, primer cuadro y,
  // si corresponde, arranque.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!scene || !canvas) return undefined
    const ctx = canvas.getContext?.('2d', { alpha: false })
    if (!ctx) {
      setFailed(true)
      return undefined
    }
    // La escena dibuja siempre en 1080 × 1920 (reinicia la transformación del
    // contexto, así que no admite escala): el lienzo tiene ese tamaño y el
    // navegador lo reduce al mostrarlo.
    canvas.width = STORY_SIZE.width
    canvas.height = STORY_SIZE.height
    paintRef.current = (time) => drawStoryFrame(ctx, scene, Math.min(time, end), length)
    // Quieto, se ve la pieza final (la misma imagen que se comparte en foto).
    paintRef.current(autoPlayRef.current ? 0 : end)
    if (autoPlayRef.current) {
      offsetRef.current = 0
      setPlaying(true)
    }
    return () => {
      paintRef.current = null
    }
  }, [scene, end, length])

  // El reloj corre solo mientras se reproduce y sigue la hora de pared:
  // si el teléfono no da los cuadros, se saltean y el tiempo no se atrasa.
  useEffect(() => {
    if (!scene || !playing) return undefined
    startedRef.current = performance.now() - offsetRef.current * 1000
    let frame = 0
    let lastDraw = 0
    let lastClock = 0
    const tick = (now) => {
      frame = requestAnimationFrame(tick)
      if (now - lastDraw < FRAME_MS) return
      lastDraw = now
      let time = (now - startedRef.current) / 1000
      if (time >= cycle) {
        const laps = Math.floor(time / cycle)
        startedRef.current += laps * cycle * 1000
        time -= laps * cycle
      }
      offsetRef.current = time
      paintRef.current?.(time)
      if (now - lastClock > 120) {
        lastClock = now
        setClock(Math.min(time, end))
      }
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [scene, playing, cycle, end])

  function toggle() {
    if (!scene) return
    if (playing) {
      setPlaying(false)
      return
    }
    if (offsetRef.current >= end - 0.05) offsetRef.current = 0
    setPlaying(true)
  }

  function seek(value) {
    offsetRef.current = value
    startedRef.current = performance.now() - value * 1000
    paintRef.current?.(value)
    setClock(value)
  }

  const live = Boolean(scene) && !failed

  return (
    <>
      <div className={`share-story__preview${live ? ' is-ready' : ''}`}>
        {poster ? (
          <img src={poster} alt="" className="share-story__image" width={1080} height={1920} />
        ) : (
          <span className="share-story__skeleton" aria-hidden />
        )}
        <canvas
          ref={canvasRef}
          className={`share-story__image share-story__canvas${live ? ' is-live' : ''}`}
          role="img"
          aria-label={alt}
          onClick={toggle}
        />
        {live ? (
          <button
            type="button"
            className={`share-story__play${playing ? ' is-playing' : ''}`}
            onClick={toggle}
            aria-label={playing ? t('shareStory.pause') : undefined}
          >
            {playing ? (
              <Pause size={16} fill="currentColor" aria-hidden />
            ) : (
              <>
                <span className="share-story__play-mark" aria-hidden>
                  <Play size={18} fill="currentColor" />
                </span>
                {t('shareStory.play')}
              </>
            )}
          </button>
        ) : null}
      </div>
      {live ? (
        <div className="share-story__scrub">
          <input
            type="range"
            className="share-story__scrub-range"
            min={0}
            max={end}
            step={0.03}
            value={Math.min(clock, end)}
            aria-label={t('shareStory.scrubAria')}
            aria-valuetext={`${formatClock(clock)} / ${formatClock(length)}`}
            style={{ '--scrub': end ? Math.min(clock, end) / end : 0 }}
            onChange={(event) => seek(Number(event.target.value))}
          />
          <span className="share-story__scrub-time" aria-hidden>
            {formatClock(clock)} / {formatClock(length)}
          </span>
        </div>
      ) : null}
    </>
  )
}
