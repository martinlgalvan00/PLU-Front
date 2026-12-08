import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CircleHelp } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'

/**
 * Botón de ayuda persistente de las pantallas públicas y de la cuenta.
 *
 * Rectángulo sólo con ícono: la palabra "Ayuda" queda como texto para lector
 * de pantalla y el nombre accesible dice qué abre, así que el control no
 * depende de reconocer el ícono. El target es de 48×44, holgado para un dedo.
 *
 * El punto de estado aparece sólo cuando el trámite tiene un paso pendiente
 * accionable — es un indicador de "te falta algo", no un contador de
 * notificaciones. Se acompaña de texto en el nombre accesible para que no
 * dependa del color.
 *
 * Presentacional: el estado y los datos los resuelve `HelpLayer`. En modo
 * asistido este botón no se monta — la ayuda pasa a vivir en `AssistNavBar`.
 *
 * Posición: portal a `document.body` + `position: fixed` + safe-area. No
 * puede vivir dentro de `.app-shell` (ni de PageTransition): `overflow-x:
 * clip` / `isolation` del shell forman un containing block y el botón
 * scrolleaba con la página en vez de quedarse en la esquina del viewport.
 *
 * En pantallas angostas se guarda mientras la persona scrollea hacia abajo
 * (está leyendo: el botón tapaba contenido del primer pantallazo) y vuelve
 * en cuanto sube, o al llegar arriba o al final de la página. Nunca se
 * guarda abierto ni con el foco puesto en él.
 */
// Hasta este ancho el botón se guarda al scrollear (coincide con help-dock.css).
const TUCK_QUERY = '(max-width: 900px)'
// Recorrido mínimo para cambiar de estado: evita parpadeos con el temblor del dedo.
const TUCK_DELTA = 12
// Cerca del principio y del final de la página el botón siempre está.
const EDGE_PX = 96

function useTuckOnScroll(enabled, buttonRef) {
  const [tucked, setTucked] = useState(false)

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !window.matchMedia) return undefined
    const narrow = window.matchMedia(TUCK_QUERY)
    let lastY = window.scrollY
    let frame = 0

    function evaluate() {
      frame = 0
      const y = window.scrollY
      const delta = y - lastY
      if (Math.abs(delta) < TUCK_DELTA) return
      lastY = y
      const atEdge =
        y < EDGE_PX || y + window.innerHeight > document.documentElement.scrollHeight - EDGE_PX
      const focused = buttonRef.current && document.activeElement === buttonRef.current
      setTucked(narrow.matches && delta > 0 && !atEdge && !focused)
    }

    function onScroll() {
      if (!frame) frame = window.requestAnimationFrame(evaluate)
    }

    function onResize() {
      if (!narrow.matches) setTucked(false)
    }

    window.addEventListener('scroll', onScroll, { passive: true })
    narrow.addEventListener?.('change', onResize)
    return () => {
      window.removeEventListener('scroll', onScroll)
      narrow.removeEventListener?.('change', onResize)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [enabled, buttonRef])

  // Abierto o deshabilitado, nunca guardado (sin depender del último scroll).
  return enabled && tucked
}

export default function HelpDock({ open = false, pending = false, onToggle }) {
  const { t } = useI18n()
  const buttonRef = useRef(null)
  const tucked = useTuckOnScroll(!open, buttonRef)

  if (typeof document === 'undefined') return null

  return createPortal(
    <div
      className={`help-dock${open ? ' is-open' : ''}`}
      data-tour="help-dock"
      data-tucked={tucked || undefined}
    >
      {/* Botón de divulgación: un solo nombre accesible y el estado contado
          por `aria-expanded`. Con un "Cerrar la ayuda" acá quedaban dos
          controles distintos con el mismo nombre que la X del panel. */}
      <button
        ref={buttonRef}
        type="button"
        className={`help-dock__button${open ? ' is-open' : ''}${pending ? ' has-pending' : ''}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={t(pending ? 'help.triggerPendingAria' : 'help.triggerAria')}
        onClick={onToggle}
      >
        <CircleHelp size={20} strokeWidth={1.9} className="help-dock__icon" aria-hidden />
        <span className="help-dock__label">{t('help.trigger')}</span>
        {pending && !open ? <span className="help-dock__pending" aria-hidden /> : null}
      </button>
    </div>,
    document.body,
  )
}
