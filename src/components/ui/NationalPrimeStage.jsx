import { useEffect, useRef } from 'react'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'

/**
 * Escena 3D de Prime Time, fija detrás de la escalera mientras se lee.
 *
 * `trackRef` es el bloque que se recorre con el scroll: su avance (0..1)
 * mueve la historia. No secuestra el scroll: solo lo lee. La escena (three)
 * se importa recién cuando el bloque se acerca a la pantalla, corre solo
 * mientras está visible y con la pestaña activa, y libera la GPU al salir.
 * `onLive(bool)` avisa si la escena está dibujando, para que la escalera
 * cambie a su modo relato; si algo falla, la escalera queda como siempre.
 */
export default function NationalPrimeStage({ trackRef, onLive }) {
  const stageRef = useRef(null)
  const { tier } = useMotionConfig()

  useEffect(() => {
    const stage = stageRef.current
    const track = trackRef.current
    if (!stage || !track) return undefined

    const finePointer = window.matchMedia('(pointer: fine)').matches
    let cancelled = false
    let handle = null
    let loading = false
    let visible = false
    let scrollFrame = 0

    function progress() {
      const rect = track.getBoundingClientRect()
      const span = rect.height - window.innerHeight
      return span > 0 ? -rect.top / span : 0
    }

    function sync() {
      if (!handle) return
      if (visible && !document.hidden) handle.play()
      else handle.pause()
    }

    // Acto en curso (1 temporada, 2 nacional, 3 Prime Time): la escalera
    // resalta el nivel que la escena está contando. Solo se escribe al cambiar.
    function act(value) {
      const next = value < 0.4 ? '1' : value < 0.72 ? '2' : '3'
      if (track.dataset.act !== next) track.dataset.act = next
    }

    function report() {
      scrollFrame = 0
      const value = progress()
      handle?.setProgress(value)
      if (handle) act(value)
    }

    function onScroll() {
      if (!scrollFrame) scrollFrame = requestAnimationFrame(report)
    }

    async function start() {
      loading = true
      try {
        const { createNationalPrimeScene } = await import('./nationalPrimeScene.js')
        if (cancelled) return
        handle = createNationalPrimeScene({
          stage,
          tier: tier === 'high' ? 'high' : 'mid',
          pointer: finePointer,
          onLost: () => onLive?.(false),
        })
        handle.setProgress(progress())
        act(progress())
        sync()
        onLive?.(true)
      } catch {
        onLive?.(false)
      }
    }

    // Se carga un poco antes de llegar (rootMargin), así el relato ya está
    // armado cuando la escalera entra en pantalla.
    const near = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !handle && !loading) start()
      },
      { rootMargin: '100% 0px' },
    )
    const seen = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    })
    const resizer = new ResizeObserver(() => handle?.resize())

    near.observe(track)
    seen.observe(track)
    resizer.observe(stage)
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('scroll', onScroll, { passive: true })

    return () => {
      cancelled = true
      cancelAnimationFrame(scrollFrame)
      near.disconnect()
      seen.disconnect()
      resizer.disconnect()
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('scroll', onScroll)
      handle?.dispose()
      handle = null
      delete track.dataset.act
      onLive?.(false)
    }
  }, [trackRef, tier, onLive])

  return (
    <div className="national-prime-stage" aria-hidden="true">
      <div ref={stageRef} className="national-prime-stage__frame" />
    </div>
  )
}
