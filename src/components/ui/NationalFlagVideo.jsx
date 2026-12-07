import { useEffect, useRef, useState } from 'react'
import landscapeAvif from '../../assets/atmosphere/national-flag-landscape.avif'
import landscapeMp4 from '../../assets/atmosphere/national-flag-landscape.mp4'
import landscapeWebm from '../../assets/atmosphere/national-flag-landscape.webm'
import landscapeWebp from '../../assets/atmosphere/national-flag-landscape.webp'
import portraitAvif from '../../assets/atmosphere/national-flag-portrait.avif'
import portraitMp4 from '../../assets/atmosphere/national-flag-portrait.mp4'
import portraitWebm from '../../assets/atmosphere/national-flag-portrait.webm'
import portraitWebp from '../../assets/atmosphere/national-flag-portrait.webp'

// Hasta cuadrado, la bandera va arriba (9:16); más ancho, a la derecha (16:9).
const PORTRAIT_QUERY = '(max-aspect-ratio: 1/1)'

const CUTS = {
  landscape: { webm: landscapeWebm, mp4: landscapeMp4, poster: landscapeWebp },
  portrait: { webm: portraitWebm, mp4: portraitMp4, poster: portraitWebp },
}

function currentCut() {
  return window.matchMedia?.(PORTRAIT_QUERY).matches ? 'portrait' : 'landscape'
}

function canPlayLoop() {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false
  if (navigator.connection?.saveData) return false
  return typeof IntersectionObserver !== 'undefined'
}

/**
 * La bandera argentina flameando sobre negro, detrás de la portada del Nacional.
 *
 * Es un video propio (scripts/national-flag/), no un loop en vivo: decodificarlo
 * cuesta poco y se ve igual en cualquier equipo. Primero se pinta el cuadro
 * quieto; el video lo reemplaza recién cuando ya está corriendo, sin salto.
 * Con "reducir movimiento", ahorro de datos o si el navegador bloquea la
 * reproducción automática, queda el cuadro quieto. Se pausa fuera de pantalla y
 * con la pestaña oculta.
 */
export default function NationalFlagVideo() {
  const layerRef = useRef(null)
  const videoRef = useRef(null)
  const [cut, setCut] = useState(null)
  const [live, setLive] = useState(false)

  useEffect(() => {
    if (!canPlayLoop()) return undefined
    const query = window.matchMedia?.(PORTRAIT_QUERY)
    const update = () => {
      setLive(false)
      setCut(currentCut())
    }
    update()
    query?.addEventListener?.('change', update)
    return () => query?.removeEventListener?.('change', update)
  }, [])

  useEffect(() => {
    const layer = layerRef.current
    const video = videoRef.current
    if (!cut || !layer || !video) return undefined

    let visible = false
    function sync() {
      if (visible && !document.hidden) {
        video.play()?.catch(() => {
          // Reproducción automática bloqueada (ahorro de batería): queda el póster.
        })
      } else {
        video.pause()
      }
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    })
    observer.observe(layer)
    document.addEventListener('visibilitychange', sync)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', sync)
      video.pause()
    }
  }, [cut])

  const sources = cut ? CUTS[cut] : null

  return (
    <div ref={layerRef} className="national-flag" data-live={live || undefined} aria-hidden="true">
      <picture>
        <source media={PORTRAIT_QUERY} type="image/avif" srcSet={portraitAvif} />
        <source media={PORTRAIT_QUERY} type="image/webp" srcSet={portraitWebp} />
        <source type="image/avif" srcSet={landscapeAvif} />
        <img
          className="national-flag__still"
          src={landscapeWebp}
          alt=""
          width="1920"
          height="1080"
          decoding="async"
          fetchPriority="high"
        />
      </picture>
      {sources && (
        <video
          key={cut}
          ref={videoRef}
          className="national-flag__video"
          poster={sources.poster}
          muted
          loop
          playsInline
          preload="auto"
          disablePictureInPicture
          disableRemotePlayback
          tabIndex={-1}
          onPlaying={() => setLive(true)}
        >
          <source src={sources.webm} type="video/webm; codecs=vp9" />
          <source src={sources.mp4} type="video/mp4" />
        </video>
      )}
    </div>
  )
}
