import { useLayoutEffect, useRef } from 'react'

/**
 * Llegada de una foto diferida: en vez de aparecer de golpe cuando termina de
 * bajar, se funde en 420 ms.
 *
 * - Solo fotos que todavía no cargaron al montarse. Si ya estaba en caché, no
 *   hay espera que disimular y se muestra tal cual.
 * - Nunca la foto principal (`loading="eager"` o `fetchPriority="high"`): el
 *   fundido demoraría el LCP.
 * - Respeta la opacidad que la foto tenga por CSS (un fondo al 60 % termina en
 *   60 %): mientras espera la oculta `img[data-reveal='pending']` con
 *   !important, y al llegar se anima de 0 a su valor propio con WAAPI.
 * - Sin animación con movimiento reducido, modo Rendimiento o equipo lento.
 */
const REVEAL_MS = 420

function motionAllowed() {
  if (typeof window === 'undefined') return false
  const root = document.documentElement
  if (root.getAttribute('data-motion-preference') === 'performance') return false
  if (root.getAttribute('data-motion-tier') === 'low') return false
  return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

export function shouldRevealImage({ loading, fetchPriority } = {}) {
  return loading !== 'eager' && fetchPriority !== 'high'
}

/** @returns ref para el `<img>`. */
export function useImageReveal(enabled = true) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const img = ref.current
    if (!enabled || !img || typeof img.animate !== 'function') return undefined
    if (img.complete || !motionAllowed()) return undefined

    img.dataset.reveal = 'pending'
    const settle = () => {
      if (img.dataset.reveal !== 'pending') return
      delete img.dataset.reveal
      // Una foto oculta a propósito (opacidad 0 por CSS) no se anima.
      const target = getComputedStyle(img).opacity || '1'
      if (target === '0') return
      img.animate([{ opacity: 0 }, { opacity: target }], {
        duration: REVEAL_MS,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      })
    }
    const fail = () => delete img.dataset.reveal
    // decode() espera a que la foto esté lista para pintarse entera: el
    // fundido no arranca sobre una imagen a medio decodificar.
    const onLoad = () => {
      if (typeof img.decode === 'function') img.decode().then(settle, settle)
      else settle()
    }
    img.addEventListener('load', onLoad, { once: true })
    img.addEventListener('error', fail, { once: true })
    return () => {
      img.removeEventListener('load', onLoad)
      img.removeEventListener('error', fail)
      delete img.dataset.reveal
    }
  }, [enabled])
  return ref
}
