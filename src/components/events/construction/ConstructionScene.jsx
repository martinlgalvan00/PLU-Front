import { useEffect, useRef, useState } from 'react'
import { Minus, Plus, RotateCcw } from 'lucide-react'
import {
  BAR_KG,
  clampPlates,
  initialPlates,
  INTRO_STEP_MS,
  loadedKg,
  MAX_PLATES,
  platesFor,
} from '../../../lib/eventConstruction.js'
import '../../../styles/pages/event-construction-scene.css'

function canUseWebGL() {
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '')) return false
  try {
    const canvas = document.createElement('canvas')
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'))
  } catch {
    return false
  }
}

function readSceneColors(node) {
  const style = getComputedStyle(node)
  const read = (name, fallback) => {
    const probe = document.createElement('span')
    probe.style.color = style.getPropertyValue(name).trim() || fallback
    node.appendChild(probe)
    const value = getComputedStyle(probe).color
    probe.remove()
    return value
  }
  return {
    steel: read('--color-text-secondary', '#d5d8dc'),
    collar: read('--color-text', '#f4f6f8'),
    accent: read('--event-accent', '#7ec8ea'),
    plates: {
      20: read('--event-accent', '#7ec8ea'),
      15: read('--event-action', '#4aa3d8'),
      10: read('--color-text', '#f4f6f8'),
      5: read('--color-text-secondary', '#b7c0c8'),
    },
  }
}

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * Barra olímpica que se carga sola al entrar (como un video corto) y que el
 * visitante puede seguir cargando, sacando o reiniciar. La inclinación con el
 * mouse y la entrada automática se apagan con `motion = none` y con movimiento
 * reducido; los botones andan igual con teclado y táctil.
 */
export default function ConstructionScene({
  motion = 'soft',
  t,
  interactive = true,
  statusLabel = '',
}) {
  const animated = motion !== 'none' && !prefersReducedMotion()
  const [count, setCount] = useState(() => initialPlates({ animated }))
  const [autoplay, setAutoplay] = useState(animated)
  const figureRef = useRef(null)
  const stageRef = useRef(null)
  const sceneRef = useRef(null)
  const platesRef = useRef({ count, animated })
  platesRef.current = { count, animated }
  const label = String(statusLabel ?? '').trim()
  const [captionCycle, setCaptionCycle] = useState(0)
  const captionArmed = useRef(false)

  // Entrada automática: un disco por vez. En la escena de juego se detiene al
  // llenarse o cuando el visitante toca un control. En la de obra vuelve a
  // empezar: la página se sigue armando, no hay un peso que completar.
  useEffect(() => {
    if (!autoplay) return undefined
    if (count >= MAX_PLATES) {
      if (interactive) {
        setAutoplay(false)
        return undefined
      }
      const timer = setTimeout(() => setCount(0), INTRO_STEP_MS * 3)
      return () => clearTimeout(timer)
    }
    const timer = setTimeout(() => setCount((current) => clampPlates(current + 1)), INTRO_STEP_MS)
    return () => clearTimeout(timer)
  }, [autoplay, count, interactive])

  // El rótulo entra con la barra y se repite cuando la escena de obra vuelve
  // a cero. No es un loop aparte: usa el mismo ciclo de los discos.
  useEffect(() => {
    if (interactive || !animated || !label) return
    if (count > 0) {
      captionArmed.current = true
      return
    }
    if (!captionArmed.current) return
    captionArmed.current = false
    setCaptionCycle((cycle) => cycle + 1)
  }, [animated, count, interactive, label])

  function change(next) {
    setAutoplay(false)
    setCount(clampPlates(next))
  }

  function replay() {
    setCount(initialPlates({ animated }))
    setAutoplay(animated)
  }

  useEffect(() => {
    const stage = stageRef.current
    if (!stage || !canUseWebGL()) return undefined
    let alive = true
    import('./barbellScene.js')
      .then(({ createBarbellScene }) => {
        if (!alive || !stageRef.current) return null
        const scene = createBarbellScene(stageRef.current, {
          colors: readSceneColors(stageRef.current),
          animate: platesRef.current.animated,
        })
        sceneRef.current = scene
        scene.setPlates(platesFor(platesRef.current.count), {
          animate: platesRef.current.animated,
        })
        return scene
      })
      .catch(() => null)
    return () => {
      alive = false
      sceneRef.current?.dispose()
      sceneRef.current = null
    }
  }, [])

  useEffect(() => {
    sceneRef.current?.setPlates(platesFor(count), { animate: animated })
  }, [animated, count])

  // La barra se inclina hacia el mouse (hasta ~4°). Sin re-render.
  function tilt(event) {
    if (!interactive || !animated || event.pointerType !== 'mouse') return
    const box = figureRef.current?.getBoundingClientRect()
    if (!box?.width) return
    const ratio = ((event.clientX - box.left) / box.width) * 2 - 1
    sceneRef.current?.setTilt(ratio * 0.07)
  }

  function resetTilt() {
    sceneRef.current?.setTilt(0)
  }

  const kg = loadedKg(count)
  const full = count >= MAX_PLATES

  return (
    <div className="construction-scene" data-motion={motion} data-plates={count}>
      <figure
        ref={figureRef}
        className="construction-scene__figure"
        role="img"
        aria-label={label || t('pages.eventUnderConstruction.sceneLabel', { kg })}
        onPointerMove={tilt}
        onPointerLeave={resetTilt}
      >
        <div ref={stageRef} className="construction-scene__stage" />
        <figcaption
          className={`construction-scene__caption${label ? ' construction-scene__caption--status' : ''}`}
          aria-live={interactive ? 'polite' : undefined}
        >
          {label ? (
            <span key={captionCycle} className="construction-scene__status">
              {label}
            </span>
          ) : (
            <>
              <strong>{kg} kg</strong>
              <span>
                {full
                  ? t('pages.eventUnderConstruction.sceneFull')
                  : t('pages.eventUnderConstruction.sceneHint', { bar: BAR_KG })}
              </span>
            </>
          )}
        </figcaption>
      </figure>

      {interactive ? (
      <div
        className="construction-scene__controls"
        role="group"
        aria-label={t('pages.eventUnderConstruction.sceneControls')}
      >
        <button type="button" disabled={count <= 0} onClick={() => change(count - 1)}>
          <Minus aria-hidden size={16} />
          {t('pages.eventUnderConstruction.sceneRemove')}
        </button>
        <button type="button" disabled={full} onClick={() => change(count + 1)}>
          <Plus aria-hidden size={16} />
          {t('pages.eventUnderConstruction.sceneAdd')}
        </button>
        <button type="button" onClick={replay}>
          <RotateCcw aria-hidden size={16} />
          {t('pages.eventUnderConstruction.sceneReplay')}
        </button>
      </div>
      ) : null}
    </div>
  )
}
