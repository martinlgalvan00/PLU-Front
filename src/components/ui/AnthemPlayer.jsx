import '../../styles/components/anthem-player.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Pause, Play, RotateCcw, Volume2, VolumeX, X } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'

const DEFAULT_VOLUME = 0.8
const SKIP_SECONDS = 10
// El halo es el Sol de Mayo de la bandera: 32 rayos que alternan rectos y
// flamígeros. Espejado izquierda/derecha, así que lo mueven 17 bandas: la 0
// (graves) es el rayo de arriba y la última, el de abajo.
const SUN_RAYS = 32
const BANDS = SUN_RAYS / 2 + 1
// Hasta ~12 kHz: arriba de eso la música casi no tiene energía y los rayos quedarían quietos.
const SPECTRUM_BINS = 70
// Las primeras bandas son los graves (timbales, bronces bajos): marcan el pulso.
const BASS_BANDS = 4
// Distancia del sol al borde del medallón, largo de reposo y recorrido de cada
// rayo (px CSS). HALO_PAD es lo que el canvas desborda al botón: el mismo
// valor vive en --anthem-halo-pad (anthem-player.css).
const HALO_GAP = 3
const HALO_REST = 3
const HALO_REACH = 18
const HALO_PAD = HALO_GAP + HALO_REACH + 2
// Ondas de un rayo flamígero y su amplitud (px CSS).
const FLAME_WAVES = 1.5
const FLAME_AMPLITUDE = 1.6
// El himno entra con un fundido y, al pausar, se va con otro más corto: nunca
// arranca ni se corta de golpe.
const FADE_IN_SECONDS = 0.9
const FADE_OUT_SECONDS = 0.35
// Ecualizador del mini reproductor: cuatro barras, cada una el promedio de un
// grupo de bandas del mismo espectro que mueve el sol (graves a la izquierda).
const EQ_GROUPS = [
  [0, 2],
  [2, 5],
  [5, 9],
  [9, BANDS],
]
// Altura mínima de una barra (fracción): en silencio se ve el ecualizador, no un hueco.
const EQ_REST = 0.18
// Lo que tarda el mini reproductor en irse (coincide con anthem-dock-out en el CSS).
const DOCK_EXIT_MS = 200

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

/**
 * Mantiene montado algo un rato después de cerrarlo, para que salga con su
 * animación en vez de desaparecer de golpe. `leaving` marca ese tramo.
 */
function usePresence(open, exitMs) {
  const [shown, setShown] = useState(open)
  // Ajuste en render (no en efecto): al abrir se monta en este mismo cuadro.
  if (open && !shown) setShown(true)
  useEffect(() => {
    if (open || !shown) return undefined
    const id = window.setTimeout(() => setShown(false), exitMs)
    return () => window.clearTimeout(id)
  }, [open, shown, exitMs])
  return { mounted: open || shown, leaving: !open && shown }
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
 * Sol de Mayo alrededor del medallón, movido por el espectro real del audio.
 *
 * - En reposo se dibuja quieto y tenue: es el sol de la bandera, no una onda.
 * - Sonando, cada rayo crece con su banda (graves arriba, agudos abajo,
 *   espejado como el sol). Sube rápido y baja lento: se lee como pulso.
 * - Al pausar, salir de pantalla o terminar, los rayos se retraen hasta el
 *   reposo y el loop se detiene. Nunca dibuja movimiento que no suena.
 * - Con "reducir movimiento" el sol queda quieto; sonando, más presente.
 *
 * Devuelve el nivel general y el de graves (0..1) por `onLevel` y deja el
 * pulso de graves en `--anthem-pulse`, sin estado de React (no re-renderiza
 * por cuadro).
 *
 * El análisis sigue mientras suena aunque el reproductor quede fuera de la
 * pantalla: alimenta el ecualizador del mini reproductor (`eqRef`, escritura
 * directa de transform). El sol, que no se ve, deja de dibujarse (`visible`).
 */
function useSunHalo({ canvasRef, rootRef, graphRef, eqRef, active, visible, onLevelRef }) {
  // Persisten entre efectos: al pausar, la retracción arranca de donde estaba.
  const valuesRef = useRef(null)
  if (!valuesRef.current) valuesRef.current = new Float32Array(BANDS)

  useEffect(() => {
    const canvas = canvasRef.current
    const root = rootRef.current
    // Sin Canvas 2D (entornos sin render) no hay sol: el reproductor funciona igual.
    if (!canvas || typeof window.CanvasRenderingContext2D === 'undefined') return undefined
    const context = canvas.getContext('2d')
    if (!context) return undefined

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const values = valuesRef.current
    // Solo se escribe cuando el valor se movió de verdad: cada escritura de
    // una variable CSS recalcula estilos del bloque que la usa.
    const written = { level: -1, bass: -1 }
    const notify = (nextLevel, nextBass) => {
      if (Math.abs(nextLevel - written.level) < 0.004 && Math.abs(nextBass - written.bass) < 0.004) return
      written.level = nextLevel
      written.bass = nextBass
      onLevelRef.current?.(nextLevel, nextBass)
      root?.style.setProperty('--anthem-pulse', nextBass.toFixed(3))
      eqRef.current?.closest('.anthem-dock')?.style.setProperty('--anthem-dock-pulse', nextBass.toFixed(3))
    }

    // Lo que no cambia por cuadro se calcula una vez: color, tamaño (lo
    // actualiza un ResizeObserver, no una lectura de layout por cuadro) y la
    // geometría de cada rayo.
    const color = getComputedStyle(canvas).color
    const size = { width: 0, height: 0, ratio: 1 }
    const rays = Array.from({ length: SUN_RAYS }, (_, index) => {
      const angle = -Math.PI / 2 + (index / SUN_RAYS) * Math.PI * 2
      return {
        band: index <= SUN_RAYS / 2 ? index : SUN_RAYS - index,
        // Como en la bandera: rayo recto en el eje, flamígero entre dos rectos.
        flame: index % 2 === 1,
        cos: Math.cos(angle),
        sin: Math.sin(angle),
      }
    })
    const ranges = Array.from({ length: BANDS }, (_, index) => {
      // Escala logarítmica: los graves ocupan más rayos, como se escuchan.
      const from = Math.floor(Math.pow(index / BANDS, 1.7) * SPECTRUM_BINS)
      const to = Math.max(from + 1, Math.floor(Math.pow((index + 1) / BANDS, 1.7) * SPECTRUM_BINS))
      return [from, to]
    })
    const graph = graphRef.current
    const sounding = active && Boolean(graph)

    // Ecualizador del mini reproductor: si está montado, sigue a las bandas.
    function paintEq() {
      const bars = eqRef.current?.children
      if (!bars) return
      for (let index = 0; index < bars.length && index < EQ_GROUPS.length; index += 1) {
        const [from, to] = EQ_GROUPS[index]
        let sum = 0
        for (let band = from; band < to; band += 1) sum += values[band]
        const amount = reduced ? (sounding ? 0.5 : 0) : Math.min(1, (sum / (to - from)) * 1.1)
        bars[index].style.transform = `scaleY(${(EQ_REST + amount * (1 - EQ_REST)).toFixed(3)})`
      }
    }

    function paint() {
      paintEq()
      if (!visible) return
      const { width, height, ratio } = size
      if (!width || !height) return
      context.clearRect(0, 0, width, height)
      const cx = width / 2
      const cy = height / 2
      const inner = cx - (HALO_PAD - HALO_GAP) * ratio
      const rest = HALO_REST * ratio
      const reach = HALO_REACH * ratio
      const amplitude = FLAME_AMPLITUDE * ratio
      context.strokeStyle = color
      context.lineCap = 'round'
      context.lineJoin = 'round'
      for (const ray of rays) {
        // Quieto: sol tenue. Con "reducir movimiento" sonando: sol pleno, sin moverse.
        const amount = reduced ? (sounding ? 0.35 : 0) : values[ray.band]
        // Los flamígeros son un poco más cortos, como en el sol de la bandera.
        const length = (rest + amount * reach) * (ray.flame ? 0.86 : 1)
        context.globalAlpha = Math.min(1, 0.3 + amount * 1.1)
        context.lineWidth = (ray.flame ? 1.25 : 1.75) * ratio
        const startX = cx + ray.cos * inner
        const startY = cy + ray.sin * inner
        context.beginPath()
        context.moveTo(startX, startY)
        if (!ray.flame) {
          context.lineTo(startX + ray.cos * length, startY + ray.sin * length)
        } else {
          // Onda perpendicular al rayo, que se afina hacia la punta.
          const steps = 10
          for (let step = 1; step <= steps; step += 1) {
            const t = step / steps
            const along = t * length
            const swing = Math.sin(t * Math.PI * 2 * FLAME_WAVES) * amplitude * (1 - t * 0.5)
            context.lineTo(
              startX + ray.cos * along - ray.sin * swing,
              startY + ray.sin * along + ray.cos * swing,
            )
          }
        }
        context.stroke()
      }
      context.globalAlpha = 1
    }

    function measure() {
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      size.ratio = ratio
      size.width = Math.round(canvas.clientWidth * ratio)
      size.height = Math.round(canvas.clientHeight * ratio)
      if (canvas.width !== size.width || canvas.height !== size.height) {
        canvas.width = size.width
        canvas.height = size.height
      }
      paint()
    }
    measure()
    const resizer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    resizer?.observe(canvas)

    let frame = 0
    let level = 0
    let bass = 0

    // Sonando: el espectro manda.
    function listen() {
      frame = requestAnimationFrame(listen)
      graph.analyser.getByteFrequencyData(graph.data)
      let energy = 0
      let low = 0
      for (let index = 0; index < BANDS; index += 1) {
        const [from, to] = ranges[index]
        let sum = 0
        for (let bin = from; bin < to; bin += 1) sum += graph.data[bin]
        const target = Math.pow(sum / (to - from) / 255, 1.2)
        const rate = target > values[index] ? 0.55 : 0.18
        values[index] += (target - values[index]) * rate
        energy += values[index]
        if (index < BASS_BANDS) low += values[index]
      }
      paint()
      level += (Math.min(1, (energy / BANDS) * 1.6) - level) * 0.15
      bass += (Math.min(1, (low / BASS_BANDS) * 1.15) - bass) * 0.3
      notify(level, bass)
    }

    // En pausa: los rayos vuelven al reposo y el loop se apaga solo.
    function settle() {
      let moving = false
      for (let index = 0; index < BANDS; index += 1) {
        values[index] *= 0.82
        if (values[index] < 0.004) values[index] = 0
        else moving = true
      }
      paint()
      if (moving) frame = requestAnimationFrame(settle)
    }

    if (sounding && !reduced) {
      listen()
    } else {
      notify(0, 0)
      if (reduced) values.fill(0)
      settle()
    }

    return () => {
      cancelAnimationFrame(frame)
      resizer?.disconnect()
      notify(0, 0)
    }
  }, [active, visible, canvasRef, rootRef, graphRef, eqRef, onLevelRef])
}

/**
 * La forma real del himno como pista: `peaks` (0..100 por tramo, ver
 * scripts/generate-anthem-peaks.mjs) dibujados como barras. Lo escuchado se
 * pinta encima con un recorte, sin redibujar. Sin `peaks`, la línea simple.
 */
function Waveform({ peaks, progress }) {
  const path = useMemo(() => {
    if (!peaks?.length) return ''
    return peaks
      .map((peak, index) => {
        const height = Math.max(6, Math.min(100, peak))
        return `M${index + 0.2} ${(100 - height) / 2}h0.6v${height}h-0.6z`
      })
      .join('')
  }, [peaks])
  const viewBox = `0 0 ${peaks.length} 100`
  return (
    <span className="anthem-player__wave" aria-hidden>
      <svg className="anthem-player__wave-base" viewBox={viewBox} preserveAspectRatio="none" focusable="false">
        <path d={path} />
      </svg>
      <svg
        className="anthem-player__wave-played"
        viewBox={viewBox}
        preserveAspectRatio="none"
        focusable="false"
        style={{ clipPath: `inset(0 ${((1 - progress) * 100).toFixed(2)}% 0 0)` }}
      >
        <path d={path} />
      </svg>
    </span>
  )
}

/**
 * Reproductor de una sola pista, integrado a la portada.
 *
 * - Nunca suena solo: la reproducción empieza con una acción de la persona.
 * - Se detiene al desmontar, así no sigue sonando al cambiar de página, y
 *   libera el contexto de audio.
 * - Una vez que la persona le dio play, si el reproductor queda fuera de la
 *   pantalla aparece un mini reproductor fijo con pausa/play (WCAG 1.4.2),
 *   un ecualizador vivo, el tiempo y el atajo para volver. Sigue ahí aunque
 *   se pause desde él (si no, no habría cómo retomar); se va al volver al
 *   reproductor, al cerrarlo o cuando el himno termina.
 * - Seek y volumen son controles nativos (range) con teclado y nombre accesible.
 *
 * `quiet`: el medallón no compite con la acción principal del bloque.
 * `peaks`: forma de onda precalculada de la pista (opcional) para dibujarla.
 * `onLevel(level, bass)`: nivel real del audio y de sus graves (0..1), para
 * que la portada module su luz y la bandera.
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
  peaks,
  onLevel,
}) {
  const rootRef = useRef(null)
  const audioRef = useRef(null)
  const canvasRef = useRef(null)
  const toggleRef = useRef(null)
  const eqRef = useRef(null)
  const graphRef = useRef(null)
  // Pausa en curso: el volumen está bajando y el <audio> todavía suena.
  const fadeOutRef = useRef(0)
  const onLevelRef = useRef(onLevel)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [time, setTime] = useState({ current: 0, duration: 0 })
  const [volume, setVolume] = useState({ level: DEFAULT_VOLUME, muted: false })
  // La persona empezó el himno en esta visita: habilita el mini reproductor.
  const [engaged, setEngaged] = useState(false)
  const outOfView = useOutOfView(rootRef)
  const { t } = useI18n()

  useEffect(() => {
    onLevelRef.current = onLevel
  }, [onLevel])

  // El volumen vive en la ganancia del grafo si existe; si no, en el <audio>.
  const applyVolume = useCallback((next) => {
    const audio = audioRef.current
    const graph = graphRef.current
    if (graph) {
      const { gain } = graph.gain
      gain.cancelScheduledValues(graph.ctx.currentTime)
      gain.value = next.muted ? 0 : next.level
    }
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
      window.clearTimeout(fadeOutRef.current)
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
    const graph = graphRef.current
    const fadingOut = Boolean(fadeOutRef.current)
    window.clearTimeout(fadeOutRef.current)
    fadeOutRef.current = 0
    if (graph && (audio.paused || fadingOut)) {
      // Entrada con fundido: el himno aparece, no irrumpe. Si se estaba
      // yendo, vuelve desde donde quedó el volumen.
      const { gain } = graph.gain
      const now = graph.ctx.currentTime
      gain.cancelScheduledValues(now)
      gain.setValueAtTime(fadingOut ? gain.value : 0, now)
      gain.linearRampToValueAtTime(volume.muted ? 0 : volume.level, now + FADE_IN_SECONDS)
    }
    // Retomado a mitad del fundido de salida: el <audio> nunca paró, así que
    // no llega un evento play.
    if (fadingOut && !audio.paused) setPlaying(true)
    graph?.ctx.resume().catch(() => {})
    setEngaged(true)
    setFailed(false)
    if (audio.paused && audio.readyState < 3) setLoading(true)
    if (audio.error) audio.load()
    tryPlay(audio)
  }, [applyVolume, volume])

  const pause = useCallback(() => {
    const audio = audioRef.current
    if (!audio || audio.paused || fadeOutRef.current) return
    const graph = graphRef.current
    if (!graph) {
      audio.pause()
      return
    }
    // Salida con fundido corto. La interfaz pasa a pausa ya (el sol se
    // retrae mientras el sonido se apaga); el <audio> para al final.
    const { gain } = graph.gain
    const now = graph.ctx.currentTime
    gain.cancelScheduledValues(now)
    gain.setValueAtTime(gain.value, now)
    gain.linearRampToValueAtTime(0, now + FADE_OUT_SECONDS)
    setPlaying(false)
    fadeOutRef.current = window.setTimeout(() => {
      fadeOutRef.current = 0
      audio.pause()
    }, FADE_OUT_SECONDS * 1000)
  }, [])

  useMediaSession({ audioRef, title, credit, onPlay: play, onPause: pause })
  useSunHalo({
    canvasRef,
    rootRef,
    graphRef,
    eqRef,
    active: playing,
    visible: !outOfView,
    onLevelRef,
  })

  function toggle() {
    const audio = audioRef.current
    if (!audio) return
    if (failed || audio.paused || fadeOutRef.current) play()
    else pause()
  }

  // Cerrar el mini reproductor: el himno se va con su fundido y el foco vuelve
  // al botón principal (sin scrollear: la persona sigue donde estaba).
  function dismissDock() {
    pause()
    setEngaged(false)
    toggleRef.current?.focus({ preventScroll: true })
  }

  // Volver al reproductor: lo trae al centro de la pantalla y le pasa el foco.
  function returnToPlayer() {
    const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    rootRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'center' })
    toggleRef.current?.focus({ preventScroll: true })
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
  const dock = usePresence(engaged && outOfView && !failed, DOCK_EXIT_MS)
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
        onEnded={() => {
          setPlaying(false)
          setEngaged(false)
        }}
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
        ref={toggleRef}
        type="button"
        className="anthem-player__toggle"
        onClick={toggle}
        aria-busy={loading || undefined}
      >
        <canvas ref={canvasRef} className="anthem-player__halo" aria-hidden />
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
        </div>

        <div className="anthem-player__scrub">
          <span className="anthem-player__time" aria-hidden>
            {elapsed}
          </span>
          <span className={`anthem-player__bar${peaks?.length ? ' anthem-player__bar--wave' : ''}`}>
            {peaks?.length ? (
              <Waveform peaks={peaks} progress={progress} />
            ) : (
              <span className="anthem-player__track" aria-hidden>
                <span className="anthem-player__fill" style={fillStyle} />
              </span>
            )}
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

      {dock.mounted
        ? createPortal(
            <div
              className="anthem-dock surface-dark-island"
              role="region"
              aria-label={title}
              data-playing={playing || undefined}
              data-leaving={dock.leaving || undefined}
            >
              <button
                type="button"
                className="anthem-dock__toggle"
                onClick={toggle}
                aria-label={`${playing ? pauseLabel : playLabel}: ${title}`}
              >
                {playing ? (
                  <Pause size={16} aria-hidden className="anthem-dock__icon" />
                ) : (
                  <Play size={16} aria-hidden className="anthem-dock__icon anthem-dock__icon--play" />
                )}
              </button>
              <button type="button" className="anthem-dock__return" onClick={returnToPlayer}>
                <span className="anthem-dock__eq" ref={eqRef} aria-hidden>
                  <span />
                  <span />
                  <span />
                  <span />
                </span>
                <span className="anthem-dock__title">
                  <span className="anthem-dock__name">{title}</span>
                  <span className="anthem-dock__hint">{t('anthemDock.back')}</span>
                </span>
                <span className="anthem-dock__time" aria-hidden>
                  {elapsed}
                </span>
              </button>
              <button
                type="button"
                className="anthem-dock__close"
                onClick={dismissDock}
                aria-label={t('anthemDock.close')}
              >
                <X size={16} aria-hidden />
              </button>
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
