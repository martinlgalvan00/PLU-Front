import '../../styles/components/anthem-player.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react'

const DEFAULT_VOLUME = 0.8
const SKIP_SECONDS = 10
const BARS = 48
// Hasta ~12 kHz: arriba de eso la música casi no tiene energía y las barras quedarían vacías.
const SPECTRUM_BINS = 70

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return '0:00'
  const total = Math.max(0, Math.floor(seconds))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/** play() rechaza si el navegador lo bloquea o el archivo no carga: el estado lo informan los eventos. */
function tryPlay(audio) {
  try {
    return Promise.resolve(audio.play()).catch(() => {})
  } catch {
    return Promise.resolve()
  }
}

/**
 * Grafo de Web Audio: fuente → ganancia → analizador → salida. El analizador
 * lee el audio que realmente suena (después de la ganancia), así el
 * visualizador nunca muestra algo que no se escucha. Sin Web Audio devuelve
 * null y el reproductor funciona igual, sin visualizador.
 */
function createAudioGraph(audio) {
  const Context = window.AudioContext || window.webkitAudioContext
  if (typeof Context !== 'function') return null
  let ctx = null
  try {
    ctx = new Context()
    const source = ctx.createMediaElementSource(audio)
    const gain = ctx.createGain()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 256
    analyser.smoothingTimeConstant = 0.8
    source.connect(gain)
    gain.connect(analyser)
    analyser.connect(ctx.destination)
    return { ctx, source, gain, analyser, data: new Uint8Array(analyser.frequencyBinCount) }
  } catch {
    ctx?.close().catch(() => {})
    return null
  }
}

function closeAudioGraph(graph) {
  if (!graph) return
  try {
    graph.source.disconnect()
    graph.gain.disconnect()
    graph.analyser.disconnect()
  } catch {
    // Ya desconectado.
  }
  graph.ctx.close().catch(() => {})
}

/**
 * Título y controles del sistema (pantalla bloqueada, auriculares). Sin
 * Media Session el teléfono muestra el nombre del archivo.
 */
function useMediaSession({ audioRef, title, credit, onPlay, onPause }) {
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaSession) return undefined
    const session = navigator.mediaSession
    const seekBy = (delta) => {
      const audio = audioRef.current
      if (audio) audio.currentTime = Math.max(0, audio.currentTime + delta)
    }
    try {
      if (typeof window.MediaMetadata === 'function') {
        session.metadata = new window.MediaMetadata({ title, artist: credit })
      }
      session.setActionHandler('play', onPlay)
      session.setActionHandler('pause', onPause)
      session.setActionHandler('seekbackward', () => seekBy(-SKIP_SECONDS))
      session.setActionHandler('seekforward', () => seekBy(SKIP_SECONDS))
      session.setActionHandler('seekto', (details) => {
        if (audioRef.current && Number.isFinite(details?.seekTime)) {
          audioRef.current.currentTime = details.seekTime
        }
      })
    } catch {
      // Media Session parcial: los controles del sistema son opcionales.
    }
    return () => {
      try {
        for (const action of ['play', 'pause', 'seekbackward', 'seekforward', 'seekto']) {
          session.setActionHandler(action, null)
        }
        session.metadata = null
      } catch {
        // idem
      }
    }
  }, [audioRef, title, credit, onPlay, onPause])
}

/** true mientras el nodo está fuera de la pantalla (la persona scrolleó). */
function useOutOfView(ref) {
  const [outOfView, setOutOfView] = useState(false)
  useEffect(() => {
    const node = ref.current
    if (!node || typeof IntersectionObserver !== 'function') return undefined
    const observer = new IntersectionObserver(([entry]) => setOutOfView(!entry.isIntersecting))
    observer.observe(node)
    return () => observer.disconnect()
  }, [ref])
  return outOfView
}

/**
 * Dibuja el espectro real del audio. Parado, en pausa o sin Web Audio queda
 * una línea base quieta: nunca una onda inventada. Devuelve el nivel (0..1)
 * por `onLevel` para que la portada module su luz ambiental.
 */
function useSpectrum({ canvasRef, graphRef, active, onLevelRef }) {
  useEffect(() => {
    const canvas = canvasRef.current
    // Sin Canvas 2D (entornos sin render) no hay visualizador: el reproductor funciona igual.
    if (!canvas || typeof window.CanvasRenderingContext2D === 'undefined') return undefined
    const context = canvas.getContext('2d')
    if (!context) return undefined

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    let frame = 0
    let level = 0
    const notify = (value) => onLevelRef.current?.(value)

    function fit() {
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      const width = Math.round(canvas.clientWidth * ratio)
      const height = Math.round(canvas.clientHeight * ratio)
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      return { width, height, ratio }
    }

    function paint(values) {
      const { width, height, ratio } = fit()
      if (!width || !height) return
      context.clearRect(0, 0, width, height)
      context.fillStyle = getComputedStyle(canvas).color
      const slot = width / BARS
      const barWidth = Math.max(1, Math.round(1.5 * ratio))
      for (let index = 0; index < BARS; index += 1) {
        const amount = values ? values[index] : 0
        const barHeight = Math.max(Math.round(1.5 * ratio), amount * height)
        const x = Math.round(index * slot + (slot - barWidth) / 2)
        context.globalAlpha = values ? 0.4 + amount * 0.6 : 0.3
        context.fillRect(x, Math.round((height - barHeight) / 2), barWidth, Math.round(barHeight))
      }
      context.globalAlpha = 1
    }

    const graph = graphRef.current
    if (!active || !graph || reduced) {
      paint(null)
      notify(0)
      return undefined
    }

    const values = new Float32Array(BARS)
    function tick() {
      frame = requestAnimationFrame(tick)
      graph.analyser.getByteFrequencyData(graph.data)
      let energy = 0
      for (let index = 0; index < BARS; index += 1) {
        // Escala logarítmica: los graves ocupan más barras, como se escuchan.
        const from = Math.floor(Math.pow(index / BARS, 1.7) * SPECTRUM_BINS)
        const to = Math.max(from + 1, Math.floor(Math.pow((index + 1) / BARS, 1.7) * SPECTRUM_BINS))
        let sum = 0
        for (let bin = from; bin < to; bin += 1) sum += graph.data[bin]
        const target = Math.pow(sum / (to - from) / 255, 1.2)
        values[index] += (target - values[index]) * 0.5
        energy += values[index]
      }
      paint(values)
      level += (Math.min(1, (energy / BARS) * 1.6) - level) * 0.15
      notify(level)
    }
    tick()

    return () => {
      cancelAnimationFrame(frame)
      notify(0)
    }
  }, [active, canvasRef, graphRef, onLevelRef])
}

/**
 * Reproductor de una sola pista, integrado a la portada.
 *
 * - Nunca suena solo: la reproducción empieza con una acción de la persona.
 * - Se detiene al desmontar, así no sigue sonando al cambiar de página, y
 *   libera el contexto de audio.
 * - Mientras suena y el reproductor quedó fuera de la pantalla, un mini
 *   reproductor fijo mantiene la pausa a la vista (WCAG 1.4.2).
 * - Seek y volumen son controles nativos (range) con teclado y nombre accesible.
 *
 * `quiet`: el medallón no compite con la acción principal del bloque.
 * `onLevel(0..1)`: nivel real del audio, para luz ambiental de la portada.
 */
export default function AnthemPlayer({
  src,
  title,
  credit,
  playLabel,
  pauseLabel,
  seekLabel,
  volumeLabel,
  muteLabel,
  unmuteLabel,
  errorLabel,
  retryLabel,
  quiet = false,
  onLevel,
}) {
  const rootRef = useRef(null)
  const audioRef = useRef(null)
  const canvasRef = useRef(null)
  const graphRef = useRef(null)
  const onLevelRef = useRef(onLevel)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [time, setTime] = useState({ current: 0, duration: 0 })
  const [volume, setVolume] = useState({ level: DEFAULT_VOLUME, muted: false })
  const outOfView = useOutOfView(rootRef)

  useEffect(() => {
    onLevelRef.current = onLevel
  }, [onLevel])

  // El volumen vive en la ganancia del grafo si existe; si no, en el <audio>.
  const applyVolume = useCallback((next) => {
    const audio = audioRef.current
    const graph = graphRef.current
    if (graph) graph.gain.gain.value = next.muted ? 0 : next.level
    if (audio) {
      audio.volume = graph ? 1 : next.level
      audio.muted = graph ? false : next.muted
    }
  }, [])

  useEffect(() => {
    applyVolume(volume)
  }, [applyVolume, volume])

  // El grafo se crea al primer play: hay que cerrar el último, no el de este render.
  const closeGraph = useCallback(() => {
    closeAudioGraph(graphRef.current)
    graphRef.current = null
  }, [])

  useEffect(() => {
    const audio = audioRef.current
    return () => {
      audio?.pause()
      closeGraph()
    }
  }, [closeGraph])

  const play = useCallback(() => {
    const audio = audioRef.current
    if (!audio) return
    if (!graphRef.current) {
      graphRef.current = createAudioGraph(audio)
      applyVolume(volume)
    }
    graphRef.current?.ctx.resume().catch(() => {})
    setFailed(false)
    if (audio.paused && audio.readyState < 3) setLoading(true)
    if (audio.error) audio.load()
    tryPlay(audio)
  }, [applyVolume, volume])

  const pause = useCallback(() => {
    audioRef.current?.pause()
  }, [])

  useMediaSession({ audioRef, title, credit, onPlay: play, onPause: pause })
  useSpectrum({ canvasRef, graphRef, active: playing && !outOfView, onLevelRef })

  function toggle() {
    const audio = audioRef.current
    if (!audio) return
    if (failed || audio.paused) play()
    else pause()
  }

  function syncTime(event) {
    const { currentTime, duration } = event.currentTarget
    setTime({ current: currentTime, duration: Number.isFinite(duration) ? duration : 0 })
  }

  function seek(event) {
    const audio = audioRef.current
    if (audio) audio.currentTime = Number(event.target.value)
  }

  const progress = time.duration ? Math.min(1, time.current / time.duration) : 0
  const fillStyle = { transform: `scaleX(${progress})` }
  const docked = playing && outOfView
  const state = failed ? 'error' : loading ? 'loading' : playing ? 'playing' : 'idle'
  const mainLabel = failed ? retryLabel : playing ? pauseLabel : playLabel
  const volumeShown = volume.muted ? 0 : volume.level
  const elapsed = formatTime(time.current)
  const total = formatTime(time.duration)

  return (
    <div
      ref={rootRef}
      className={`anthem-player${quiet ? ' anthem-player--quiet' : ''}`}
      data-playing={playing || undefined}
      data-state={state}
    >
      <audio
        ref={audioRef}
        src={src}
        // La pista pesa ~3 MB: se baja al reproducir, no al entrar.
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPlaying={() => setLoading(false)}
        onCanPlay={() => setLoading(false)}
        onWaiting={() => setLoading(true)}
        onPause={() => {
          setPlaying(false)
          setLoading(false)
        }}
        onEnded={() => setPlaying(false)}
        onError={() => {
          setFailed(true)
          setPlaying(false)
          setLoading(false)
        }}
        onLoadedMetadata={syncTime}
        onDurationChange={syncTime}
        onTimeUpdate={syncTime}
      />
      <button
        type="button"
        className="anthem-player__toggle"
        onClick={toggle}
        aria-busy={loading || undefined}
      >
        <svg className="anthem-player__ring" viewBox="0 0 56 56" aria-hidden focusable="false">
          <circle className="anthem-player__ring-track" cx="28" cy="28" r="26" />
          <circle
            className="anthem-player__ring-fill"
            cx="28"
            cy="28"
            r="26"
            pathLength="1"
            style={{ strokeDashoffset: 1 - progress }}
          />
        </svg>
        <span className="anthem-player__disc" aria-hidden>
          <Play size={18} className="anthem-player__icon anthem-player__icon--play" />
          <Pause size={18} className="anthem-player__icon anthem-player__icon--pause" />
          <RotateCcw size={18} className="anthem-player__icon anthem-player__icon--retry" />
        </span>
        <span className="anthem-player__label">{mainLabel}</span>
      </button>

      <div className="anthem-player__body">
        <div className="anthem-player__head">
          <div className="anthem-player__text">
            <p className="anthem-player__title">{title}</p>
            {failed ? (
              <p className="anthem-player__credit anthem-player__credit--error" role="alert">
                {errorLabel}
              </p>
            ) : (
              <p className="anthem-player__credit">{credit}</p>
            )}
          </div>
          <canvas ref={canvasRef} className="anthem-player__viz" aria-hidden />
        </div>

        <div className="anthem-player__scrub">
          <span className="anthem-player__time" aria-hidden>
            {elapsed}
          </span>
          <span className="anthem-player__bar">
            <span className="anthem-player__track" aria-hidden>
              <span className="anthem-player__fill" style={fillStyle} />
            </span>
            <input
              type="range"
              className="anthem-player__seek"
              min={0}
              max={time.duration || 0}
              step={1}
              value={Math.min(time.current, time.duration || 0)}
              onChange={seek}
              disabled={!time.duration}
              aria-label={seekLabel}
              aria-valuetext={`${elapsed} / ${total}`}
            />
          </span>
          <span className="anthem-player__time" aria-hidden>
            {total}
          </span>

          <span className="anthem-player__volume">
            <button
              type="button"
              className="anthem-player__mute"
              onClick={() => setVolume((current) => ({ ...current, muted: !current.muted }))}
              aria-label={volume.muted ? unmuteLabel : muteLabel}
              aria-pressed={volume.muted}
            >
              {volumeShown === 0 ? <VolumeX size={16} aria-hidden /> : <Volume2 size={16} aria-hidden />}
            </button>
            <input
              type="range"
              className="anthem-player__level"
              min={0}
              max={1}
              step={0.05}
              value={volumeShown}
              style={{ '--level': `${Math.round(volumeShown * 100)}%` }}
              onChange={(event) =>
                setVolume({ level: Number(event.target.value), muted: Number(event.target.value) === 0 })
              }
              aria-label={volumeLabel}
              aria-valuetext={`${Math.round(volumeShown * 100)}%`}
            />
          </span>
        </div>
      </div>

      {docked
        ? createPortal(
            <div className="anthem-dock surface-dark-island" role="region" aria-label={title}>
              <button
                type="button"
                className="anthem-dock__toggle"
                onClick={toggle}
                aria-label={`${pauseLabel}: ${title}`}
              >
                <Pause size={16} aria-hidden className="anthem-dock__icon" />
              </button>
              <span className="anthem-dock__title" aria-hidden>
                {title}
              </span>
              <span className="anthem-dock__track" aria-hidden>
                <span className="anthem-player__fill" style={fillStyle} />
              </span>
            </div>,
            document.body,
          )
        : null}
    </div>
  )
}
