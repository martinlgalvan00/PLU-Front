import { useEffect, useState } from 'react'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'

function canUseWebGL() {
  if (typeof window.WebGLRenderingContext === 'undefined') return false
  try {
    const probe = document.createElement('canvas')
    return Boolean(probe.getContext('webgl2') || probe.getContext('webgl'))
  } catch {
    return false
  }
}

// La escena va al costado de la escalera: necesita una pantalla ancha. En
// teléfonos (que además suelen estar en tier low) la escalera queda sola.
const WIDE_QUERY = '(min-width: 1024px)'

/** true si el equipo puede contar la escalera en 3D. */
export function usePrimeStageEnabled() {
  const { reducedMotion, tier } = useMotionConfig()
  const [supported, setSupported] = useState(false)
  const [wide, setWide] = useState(false)
  useEffect(() => {
    setSupported(
      typeof IntersectionObserver !== 'undefined' &&
        typeof ResizeObserver !== 'undefined' &&
        !(typeof navigator !== 'undefined' && navigator.connection?.saveData) &&
        canUseWebGL(),
    )
    const media = window.matchMedia?.(WIDE_QUERY)
    if (!media) return undefined
    const update = () => setWide(media.matches)
    update()
    media.addEventListener?.('change', update)
    return () => media.removeEventListener?.('change', update)
  }, [])
  return supported && wide && !reducedMotion && tier !== 'low'
}
