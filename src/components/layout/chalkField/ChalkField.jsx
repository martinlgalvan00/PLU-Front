import { useEffect, useRef } from 'react'
import '../../../styles/components/chalk-field.css'

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

function supportsChalkField() {
  if (prefersReducedMotion()) return false
  if (document.documentElement.dataset.motionTier === 'low') return false
  if (typeof IntersectionObserver === 'undefined' || typeof ResizeObserver === 'undefined') {
    return false
  }
  try {
    const canvas = document.createElement('canvas')
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'))
  } catch {
    return false
  }
}

/**
 * Avisa cuando el elemento queda en pantalla (o a `margin` px) de forma
 * estable, 300ms, y apenas sale. Mientras una ruta monta sus secciones
 * diferidas la página es corta y el footer pasa un instante por la pantalla
 * (en Nacional, incluso antes de ocultarse): eso no cuenta como "lo vio".
 */
function observeSettled(element, onChange, { threshold = 0, margin = 0 } = {}) {
  let timer = 0
  const observer = new IntersectionObserver(
    ([entry]) => {
      clearTimeout(timer)
      if (!entry.isIntersecting) {
        onChange(false)
        return
      }
      timer = setTimeout(() => {
        if (element.getClientRects().length === 0) return
        const rect = element.getBoundingClientRect()
        if (rect.top < window.innerHeight + margin && rect.bottom > -margin) onChange(true)
      }, 300)
    },
    { threshold, rootMargin: `${margin}px 0px` },
  )
  observer.observe(element)
  return () => {
    clearTimeout(timer)
    observer.disconnect()
  }
}

/**
 * Llama a `run` la primera vez que la persona scrollea (o ya está
 * scrolleada). Al cargar una ruta, sus secciones diferidas dejan la página
 * corta un rato y el footer queda "cerca" sin que nadie haya bajado: eso no
 * alcanza para pedir 140 KB de Three.js en medio del primer render.
 */
function afterFirstScroll(run) {
  if (window.scrollY > 0) {
    run()
    return () => {}
  }
  const onScroll = () => {
    window.removeEventListener('scroll', onScroll)
    run()
  }
  window.addEventListener('scroll', onScroll, { passive: true })
  return () => window.removeEventListener('scroll', onScroll)
}

/** Después del `load` de la página y de un respiro: lo diferible no compite con el primer render. */
function afterPageSettles(run, delay = 1500) {
  let timer = 0
  const schedule = () => {
    timer = window.setTimeout(run, delay)
  }
  if (document.readyState === 'complete') schedule()
  else window.addEventListener('load', schedule, { once: true })
  return () => {
    window.clearTimeout(timer)
    window.removeEventListener('load', schedule)
  }
}

function cssVar(element, name, fallback) {
  const value = getComputedStyle(element).getPropertyValue(name).trim()
  return value || fallback
}

/**
 * Capa animada del cierre del footer: entrada del texto y magnesio en Three.js.
 *
 * Va como primer hijo del cierre (`.institutional-footer__cta`) y trabaja
 * sobre él con dos atributos:
 * - `data-reveal="pending" | "in"`: la entrada del texto, una vez, al entrar en
 *   pantalla. Sin "reducir movimiento" el texto nunca se oculta.
 * - `data-scene="live"`: el canvas está listo; el CSS apaga la foto estática
 *   del magnesio, que queda como fallback (sin WebGL, gama baja o reducir
 *   movimiento).
 *
 * Three.js se pide recién cuando la persona scrolleó y el cierre está a 400px
 * de la pantalla, en su propio chunk, y el loop corre solo mientras se ve y la
 * pestaña está visible.
 */
export default function ChalkField() {
  const layerRef = useRef(null)

  // La foto del magnesio (fallback de la escena) arranca diferida
  // (data-photo="deferred" en Footer.jsx): se pide cuando el cierre está cerca
  // y la página ya asentó, o apenas la persona scrollea hacia él.
  useEffect(() => {
    const host = layerRef.current?.parentElement
    if (!host || host.dataset.photo !== 'deferred') return undefined
    if (typeof IntersectionObserver === 'undefined') {
      host.dataset.photo = 'ready'
      return undefined
    }
    let near = false
    let settled = false
    let scrolled = false
    const show = () => {
      if (near && (settled || scrolled)) {
        host.dataset.photo = 'ready'
        cleanup()
      }
    }
    const stopNear = observeSettled(
      host,
      (isNear) => {
        near = isNear
        show()
      },
      { margin: 600 },
    )
    const stopSettled = afterPageSettles(() => {
      settled = true
      show()
    })
    const stopScroll = afterFirstScroll(() => {
      scrolled = true
      show()
    })
    function cleanup() {
      stopNear()
      stopSettled()
      stopScroll()
    }
    return cleanup
  }, [])

  useEffect(() => {
    const host = layerRef.current?.parentElement
    if (!host || prefersReducedMotion() || typeof IntersectionObserver === 'undefined') {
      return undefined
    }
    host.dataset.reveal = 'pending'
    const stop = observeSettled(
      host,
      (inView) => {
        if (!inView) return
        host.dataset.reveal = 'in'
        stop()
      },
      { threshold: 0.2 },
    )
    return () => {
      stop()
      delete host.dataset.reveal
    }
  }, [])

  useEffect(() => {
    const layer = layerRef.current
    const host = layer?.parentElement
    if (!layer || !host || !supportsChalkField()) return undefined

    let cancelled = false
    let scene = null
    let visible = false

    function sync() {
      if (!scene) return
      if (visible && !document.hidden) scene.play()
      else scene.pause()
    }

    function load() {
      import('./chalkFieldScene.js')
        .then(({ createChalkFieldScene }) => {
          if (cancelled) return
          scene = createChalkFieldScene(layer, {
            colors: {
              cool: cssVar(host, '--plu-argentina-sky', '#75bfea'),
              light: cssVar(host, '--plu-ice-white', '#f5faff'),
              gold: cssVar(host, '--plu-gold-400', '#ffd23f'),
            },
          })
          host.dataset.scene = 'live'
          sync()
        })
        .catch(() => {
          // Sin escena queda la foto: es la misma composición.
        })
    }

    let near = false
    let scrolled = false
    let requested = false
    const maybeLoad = () => {
      if (requested || !near || !scrolled) return
      requested = true
      stopNear()
      load()
    }
    const stopNear = observeSettled(
      host,
      (isNear) => {
        near = isNear
        maybeLoad()
      },
      { margin: 400 },
    )
    const stopScroll = afterFirstScroll(() => {
      scrolled = true
      maybeLoad()
    })
    const stopVisible = observeSettled(host, (inView) => {
      visible = inView
      sync()
    })
    document.addEventListener('visibilitychange', sync)

    return () => {
      cancelled = true
      stopNear()
      stopScroll()
      stopVisible()
      document.removeEventListener('visibilitychange', sync)
      scene?.dispose()
      delete host.dataset.scene
    }
  }, [])

  return <div ref={layerRef} className="chalk-field" aria-hidden="true" />
}
