import { useEffect, useRef, useState } from 'react'

function canUseWebGL() {
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '')) return false
  try {
    const canvas = document.createElement('canvas')
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'))
  } catch {
    return false
  }
}

/**
 * Sello del evento en 3D. La imagen queda como nombre accesible y como
 * respaldo si no hay WebGL o el logo no se puede leer como textura.
 */
export default function EmblemMedallion({ src, alt, animate, imgRef, deferred = false }) {
  const stageRef = useRef(null)
  const sceneRef = useRef(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const stage = stageRef.current
    const frame = stage?.closest('.submission-landing__tilt-inner')
    if (deferred || !stage || !src || !canUseWebGL()) return undefined
    let alive = true
    import('./emblemScene.js')
      .then(({ createEmblemScene }) => {
        if (!alive || !stageRef.current) return null
        return createEmblemScene(stageRef.current, { src, animate })
      })
      .then((scene) => {
        if (!scene) return
        if (!alive) {
          scene.dispose()
          return
        }
        sceneRef.current = scene
        setReady(true)
      })
      .catch(() => {
        if (alive) setReady(false)
      })
    function onMove(event) {
      if (!animate || event.pointerType !== 'mouse' || !frame) return
      const box = frame.getBoundingClientRect()
      const x = (event.clientX - box.left) / Math.max(box.width, 1) - 0.5
      const y = (event.clientY - box.top) / Math.max(box.height, 1) - 0.5
      sceneRef.current?.setTilt(x * 0.36, y * -0.22)
      frame.style.transition = 'none'
      frame.style.setProperty('--emblem-tilt-x', `${(-y * 7).toFixed(2)}deg`)
      frame.style.setProperty('--emblem-tilt-y', `${(x * 8).toFixed(2)}deg`)
    }

    function onLeave() {
      sceneRef.current?.setTilt(0, 0)
      if (!frame) return
      frame.style.transition = ''
      frame.style.setProperty('--emblem-tilt-x', '0deg')
      frame.style.setProperty('--emblem-tilt-y', '0deg')
    }

    frame?.addEventListener('pointermove', onMove)
    frame?.addEventListener('pointerleave', onLeave)

    return () => {
      alive = false
      frame?.removeEventListener('pointermove', onMove)
      frame?.removeEventListener('pointerleave', onLeave)
      frame?.style.removeProperty('--emblem-tilt-x')
      frame?.style.removeProperty('--emblem-tilt-y')
      sceneRef.current?.dispose()
      sceneRef.current = null
      setReady(false)
    }
  }, [src, animate, deferred])

  return (
    <div className="submission-landing__medallion" data-ready={ready ? '' : undefined}>
      <img alt={alt} className="submission-landing__emblem-logo" ref={imgRef} src={src} />
      <div aria-hidden className="submission-landing__medallion-stage" ref={stageRef} />
    </div>
  )
}
