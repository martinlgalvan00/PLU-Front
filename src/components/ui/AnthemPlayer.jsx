import '../../styles/components/anthem-player.css'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Pause, Play } from 'lucide-react'

/** Si la persona pausó, no vuelve a sonar solo en la misma sesión. */
const PAUSED_KEY = 'plu-anthem-paused'

function readPaused() {
  try {
    return window.sessionStorage.getItem(PAUSED_KEY) === '1'
  } catch {
    return false
  }
}

function writePaused(paused) {
  try {
    if (paused) window.sessionStorage.setItem(PAUSED_KEY, '1')
    else window.sessionStorage.removeItem(PAUSED_KEY)
  } catch {
    // Sin storage (modo privado estricto): solo se pierde el recuerdo de la pausa.
  }
}

/** play() rechaza si el navegador bloquea el sonido sin interacción previa: queda el botón. */
function tryPlay(audio) {
  try {
    return Promise.resolve(audio.play()).catch(() => {})
  } catch {
    return Promise.resolve()
  }
}

/** Play/pausa a pedido de la persona (botón, pantalla bloqueada, auriculares). */
function playByUser(audio) {
  writePaused(false)
  return tryPlay(audio)
}

function pauseByUser(audio) {
  writePaused(true)
  audio.pause()
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return '0:00'
  const total = Math.max(0, Math.floor(seconds))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/**
 * Título y controles del sistema (pantalla bloqueada, auriculares). Sin
 * Media Session el teléfono muestra el nombre del archivo.
 */
function useMediaSession(audioRef, title, credit) {
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaSession) return undefined
    const session = navigator.mediaSession
    try {
      if (typeof window.MediaMetadata === 'function') {
        session.metadata = new window.MediaMetadata({ title, artist: credit })
      }
      session.setActionHandler('play', () => audioRef.current && playByUser(audioRef.current))
      session.setActionHandler('pause', () => audioRef.current && pauseByUser(audioRef.current))
    } catch {
      // Media Session parcial: los controles del sistema son opcionales.
    }
    return () => {
      try {
        session.setActionHandler('play', null)
        session.setActionHandler('pause', null)
        session.metadata = null
      } catch {
        // idem
      }
    }
  }, [audioRef, title, credit])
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
 * Reproductor de una sola pista con la pausa siempre a mano.
 * Intenta sonar al montar y se detiene al desmontar, así no sigue sonando al
 * cambiar de página. Mientras suena y el reproductor quedó fuera de la
 * pantalla, un mini reproductor fijo mantiene la pausa a la vista
 * (WCAG 1.4.2): la página completa del Nacional es larga.
 *
 * `quiet`: el botón no compite con la acción principal del bloque.
 */
export default function AnthemPlayer({
  src,
  title,
  credit,
  playLabel,
  pauseLabel,
  autoPlay = true,
  quiet = false,
}) {
  const rootRef = useRef(null)
  const audioRef = useRef(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState({ current: 0, duration: 0 })
  const outOfView = useOutOfView(rootRef)
  useMediaSession(audioRef, title, credit)

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return undefined
    audio.volume = 0.8
    if (autoPlay && !readPaused()) tryPlay(audio)
    return () => audio.pause()
  }, [autoPlay])

  function toggle() {
    const audio = audioRef.current
    if (!audio) return
    if (audio.paused) playByUser(audio)
    else pauseByUser(audio)
  }

  function syncTime(event) {
    const { currentTime, duration } = event.currentTarget
    setTime({ current: currentTime, duration: Number.isFinite(duration) ? duration : 0 })
  }

  const progress = time.duration ? Math.min(1, time.current / time.duration) : 0
  const fillStyle = { transform: `scaleX(${progress})` }
  const Icon = playing ? Pause : Play
  const docked = playing && outOfView

  return (
    <div
      ref={rootRef}
      className={`anthem-player${quiet ? ' anthem-player--quiet' : ''}`}
      data-playing={playing || undefined}
    >
      <audio
        ref={audioRef}
        src={src}
        // La pista pesa ~3 MB: se baja al reproducir, no al entrar.
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onLoadedMetadata={syncTime}
        onTimeUpdate={syncTime}
      />
      <button type="button" className="anthem-player__toggle" onClick={toggle}>
        <Icon size={18} aria-hidden className="anthem-player__icon" />
        <span>{playing ? pauseLabel : playLabel}</span>
      </button>
      <div className="anthem-player__body">
        <p className="anthem-player__title">{title}</p>
        <p className="anthem-player__meta">
          <span>{credit}</span>
          {time.duration ? (
            <span className="anthem-player__time">
              {formatTime(time.current)} / {formatTime(time.duration)}
            </span>
          ) : null}
        </p>
        <span className="anthem-player__track" aria-hidden>
          <span className="anthem-player__fill" style={fillStyle} />
        </span>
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
                <Pause size={16} aria-hidden className="anthem-player__icon" />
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
