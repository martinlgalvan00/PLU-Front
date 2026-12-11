import { useEffect, useRef, useState } from 'react'
import flagUrl from '../../assets/atmosphere/flag-of-argentina.svg?url'
import landscapeAvif from '../../assets/atmosphere/national-flag-landscape.avif'
import landscapeWebp from '../../assets/atmosphere/national-flag-landscape.webp'
import portraitAvif from '../../assets/atmosphere/national-flag-portrait.avif'
import portraitWebp from '../../assets/atmosphere/national-flag-portrait.webp'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import { getDeviceTier } from '../../motion/deviceTier.ts'
import { useMotionPreference } from '../../hooks/useMotionPreference.js'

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
 * escena en vivo lo reemplaza con un fundido corto. La escena corre solo
 * mientras la sección está en pantalla y la pestaña visible, y libera su GPU
 * al salir.
 *
 * Según la preferencia de animaciones (lib/motionPreference.js):
 * - Rendimiento: siempre el cuadro quieto.
 * - Automático: quieto con "reducir movimiento" del sistema, ahorro de datos,
 *   equipo de gama baja, sin WebGL o si la escena falla o pierde el contexto.
 * - Estética: flamea siempre. La calidad arranca según el equipo y baja sola
 *   si los cuadros no llegan (nunca se apaga); sin WebGL, o si la GPU pierde
 *   el contexto, sigue flameando en canvas 2D (nationalFlagCanvas.js).
 *
 * `audioRef.current = { level, bass }`: el himno, si suena, hace flamear la
 * tela con más viento y brillar el Sol de Mayo. Se lee por frame, sin estado.
 */
export default function NationalFlag({ audioRef }) {
  const layerRef = useRef(null)
  const stageRef = useRef(null)
  const imageRef = useRef(null)
  const { reducedMotion, tier } = useMotionConfig()
  const [preference] = useMotionPreference()
  // "Estética": la persona eligió ver la bandera en movimiento, ande como ande el equipo.
  const forced = preference === 'aesthetic'
  /** 'still' (cuadro quieto) | 'webgl' (three) | 'canvas' (2D, red de seguridad). */
  const [mode, setMode] = useState('still')
  // La escena se crea con el nivel del momento y después solo ajusta su
  // resolución (setTier): el nivel se mide en vivo los primeros segundos y
  // rehacerla por un 'high' → 'mid' volvía a mostrar el cuadro quieto.
  const tierRef = useRef(tier)
  const handleRef = useRef(null)

  const saveData = typeof navigator !== 'undefined' && Boolean(navigator.connection?.saveData)
  const enabled = !reducedMotion && (forced || (tier !== 'low' && !saveData))

  useEffect(() => {
    if (!enabled || typeof IntersectionObserver === 'undefined' || typeof ResizeObserver === 'undefined') {
      return undefined
    }
    let webgl = canUseWebGL()
    // jsdom y navegadores muy viejos no tienen canvas 2D: se chequea antes de
    // pedir el contexto, que en jsdom ensucia la salida con "Not implemented".
    const canvas2d = typeof window.CanvasRenderingContext2D !== 'undefined'
    if (!webgl && !(forced && canvas2d)) return undefined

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

    // En "Estética" la calidad inicial sale del equipo (núcleos y memoria),
    // no del nivel global, que en ese modo siempre dice 'high'.
    const quality = () => (forced ? getDeviceTier() : tierRef.current)
    // Nivel del himno (0..1) mientras suena; la escena lo suaviza.
    const getAudio = () => audioRef?.current

    function onLost() {
      if (!forced) {
        setMode('still')
        return
      }
      // La GPU se cayó: sigue flameando en 2D.
      webgl = false
      restart()
    }

    async function createWebGL(layout) {
      const { createNationalFlagScene } = await import('./nationalFlagScene.js')
      return createNationalFlagScene({
        stage,
        flagUrl,
        layout,
        tier: quality(),
        pointer: finePointer,
        getAudio,
        onLost,
        adaptive: true,
      })
    }

    async function createCanvas(layout) {
      const { createNationalFlagCanvas } = await import('./nationalFlagCanvas.js')
      return createNationalFlagCanvas({ stage, image: imageRef.current, layout, tier: quality(), getAudio })
    }

    async function start() {
      const mine = ++generation
      setMode('still')
      const layout = orientation.matches ? 'portrait' : 'landscape'
      let next = null
      let kind = 'still'
      if (webgl) {
        try {
          next = await createWebGL(layout)
          kind = 'webgl'
        } catch {
          next = null
        }
      }
      if (!next && forced && canvas2d && !cancelled && mine === generation) {
        try {
          next = await createCanvas(layout)
          kind = 'canvas'
        } catch {
          next = null
        }
      }
      // Sin escena queda el cuadro quieto, que ya es la portada completa.
      if (!next) return
      if (cancelled || mine !== generation) {
        next.dispose()
        return
      }
      handle = next
      handleRef.current = next
      next.setTier(tierRef.current)
      sync()
      // Un frame después, así el canvas ya tiene su primera imagen al revelarse.
      requestAnimationFrame(() => !cancelled && mine === generation && setMode(kind))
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
      setMode('still')
    }
    // `enabled` ya cubre el paso a 'low' (sin escena); el resto del nivel va
    // por setTier, sin rehacer nada.
  }, [enabled, forced, audioRef])

  useEffect(() => {
    tierRef.current = tier
    handleRef.current?.setTier(tier)
  }, [tier])

  return (
    <div
      ref={layerRef}
      className="national-flag"
      data-live={mode !== 'still' || undefined}
      data-mode={mode}
      aria-hidden="true"
    >
      <div ref={stageRef} className="national-flag__stage">
        <picture>
          <source media={PORTRAIT_QUERY} type="image/avif" srcSet={portraitAvif} />
          <source media={PORTRAIT_QUERY} type="image/webp" srcSet={portraitWebp} />
          <source type="image/avif" srcSet={landscapeAvif} />
          <img
            ref={imageRef}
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
