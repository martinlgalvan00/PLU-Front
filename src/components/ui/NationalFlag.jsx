import { useEffect, useRef, useState } from 'react'
import flagUrl from '../../assets/atmosphere/flag-of-argentina.svg?url'
import landscapeAvif from '../../assets/atmosphere/national-flag-landscape.avif'
import landscapeWebp from '../../assets/atmosphere/national-flag-landscape.webp'
import portraitAvif from '../../assets/atmosphere/national-flag-portrait.avif'
import portraitWebp from '../../assets/atmosphere/national-flag-portrait.webp'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'

// Hasta cuadrado la bandera va arriba (9:16); más ancho, a la derecha (16:9).
const PORTRAIT_QUERY = '(max-aspect-ratio: 1/1)'

function canUseWebGL() {
  if (typeof window.WebGLRenderingContext === 'undefined') return false
  try {
    const probe = document.createElement('canvas')
    return Boolean(probe.getContext('webgl2') || probe.getContext('webgl'))
  } catch {
    return false
  }
}

function whenIdle(callback) {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(callback, { timeout: 1500 })
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(callback, 400)
  return () => window.clearTimeout(id)
}

/**
 * La bandera argentina en seda detrás de la portada del Nacional.
 *
 * Primero se pinta el cuadro quieto (misma composición, mismo primer frame):
 * es el contenido y el LCP. Cuando el navegador queda libre se carga three y la
 * escena en vivo lo reemplaza con un fundido corto. Queda el cuadro quieto si:
 * "reducir movimiento", ahorro de datos, equipo de gama baja, sin WebGL, o si
 * la escena falla o pierde el contexto. La escena corre solo mientras la
 * sección está en pantalla y la pestaña visible, y libera su GPU al salir.
 *
 * `audioRef.current = { level, bass }`: el himno, si suena, hace flamear la
 * tela con más viento y brillar el Sol de Mayo. Se lee por frame, sin estado.
 */
export default function NationalFlag({ audioRef }) {
  const layerRef = useRef(null)
  const stageRef = useRef(null)
  const { reducedMotion, tier } = useMotionConfig()
  const [live, setLive] = useState(false)
  // La escena se crea con el nivel del momento y después solo ajusta su
  // resolución (setTier): el nivel se mide en vivo los primeros segundos y
  // rehacerla por un 'high' → 'mid' volvía a mostrar el cuadro quieto.
  const tierRef = useRef(tier)
  const handleRef = useRef(null)

  const enabled =
    !reducedMotion &&
    tier !== 'low' &&
    !(typeof navigator !== 'undefined' && navigator.connection?.saveData)

  useEffect(() => {
    if (!enabled || !canUseWebGL() || typeof IntersectionObserver === 'undefined') return undefined

    const layer = layerRef.current
    const stage = stageRef.current
    const orientation = window.matchMedia(PORTRAIT_QUERY)
    const finePointer = window.matchMedia('(pointer: fine)').matches
    let cancelled = false
    let generation = 0
    let handle = null
    let visible = false
    let scrollFrame = 0
    let stopIdle = () => {}

    function sync() {
      if (!handle) return
      if (visible && !document.hidden) handle.play()
      else handle.pause()
    }

    function reportScroll() {
      scrollFrame = 0
      if (!handle) return
      const rect = layer.getBoundingClientRect()
      handle.setScroll(rect.height ? -rect.top / rect.height : 0)
    }

    function onScroll() {
      if (!scrollFrame) scrollFrame = requestAnimationFrame(reportScroll)
    }

    async function start() {
      const mine = ++generation
      setLive(false)
      try {
        const { createNationalFlagScene } = await import('./nationalFlagScene.js')
        const next = await createNationalFlagScene({
          stage,
          flagUrl,
          layout: orientation.matches ? 'portrait' : 'landscape',
          tier: tierRef.current,
          pointer: finePointer,
          // Nivel del himno (0..1) mientras suena; la escena lo suaviza.
          getAudio: () => audioRef?.current,
          onLost: () => setLive(false),
        })
        if (cancelled || mine !== generation) {
          next.dispose()
          return
        }
        handle = next
        handleRef.current = next
        next.setTier(tierRef.current)
        sync()
        // Un frame después, así el canvas ya tiene su primera imagen al revelarse.
        requestAnimationFrame(() => !cancelled && setLive(true))
      } catch {
        // Sin escena queda el cuadro quieto, que ya es la portada completa.
        setLive(false)
      }
    }

    function restart() {
      generation += 1
      handle?.dispose()
      handle = null
      handleRef.current = null
      stopIdle()
      stopIdle = whenIdle(start)
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    })
    const resizer = new ResizeObserver(() => handle?.resize())

    observer.observe(layer)
    resizer.observe(stage)
    orientation.addEventListener('change', restart)
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('scroll', onScroll, { passive: true })
    stopIdle = whenIdle(start)

    return () => {
      cancelled = true
      stopIdle()
      cancelAnimationFrame(scrollFrame)
      observer.disconnect()
      resizer.disconnect()
      orientation.removeEventListener('change', restart)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('scroll', onScroll)
      handle?.dispose()
      handle = null
      handleRef.current = null
      // Sin escena vuelve el cuadro quieto: si el efecto no arranca de nuevo
      // (bajó el nivel del equipo, "reducir movimiento"), no queda la capa vacía.
      setLive(false)
    }
    // `enabled` ya cubre el paso a 'low' (sin escena); el resto del nivel va
    // por setTier, sin rehacer nada.
  }, [enabled, audioRef])

  useEffect(() => {
    tierRef.current = tier
    handleRef.current?.setTier(tier)
  }, [tier])

  return (
    <div ref={layerRef} className="national-flag" data-live={live || undefined} aria-hidden="true">
      <div ref={stageRef} className="national-flag__stage">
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
      </div>
    </div>
  )
}
