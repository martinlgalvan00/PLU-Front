import { useEffect, useId, useRef, useState } from 'react'
import { MoreHorizontal } from 'lucide-react'

/**
 * Herramientas del encabezado del puesto: manual, idioma, tema y salir.
 *
 * En un teléfono ocupaban un renglón entero entre la puerta asignada y
 * «Entrada / Aprobar QRs», y empujaban el escáner a mitad de pantalla. Ahí se
 * guardan detrás de «Más»; con lugar (tablet y escritorio) el panel no arma
 * caja propia y las herramientas siguen en la barra, como antes. El corte lo
 * decide el CSS (`.station-tools`), así que el marcado es uno solo.
 */
export default function StationToolsMenu({ label, children }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef(null)
  const triggerRef = useRef(null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return undefined
    function handlePointerDown(event) {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    function handleKeyDown(event) {
      if (event.key !== 'Escape') return
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  // Manual y Salir abren otra cosa: el menú se cierra con ellos. Idioma y tema
  // se cambian en el lugar, así que el menú queda abierto para ver el cambio.
  function handlePanelClick(event) {
    if (event.target.closest?.('[data-station-tools-close]')) setOpen(false)
  }

  return (
    <div className={`station-tools${open ? ' is-open' : ''}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="checkin-app__exit station-tools__trigger"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={label}
        title={label}
        onClick={() => setOpen((value) => !value)}
      >
        <MoreHorizontal size={18} aria-hidden />
      </button>
      {/* Click delegado: los botones de adentro son los que reciben el teclado. */}
      {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div id={panelId} className="station-tools__panel" onClick={handlePanelClick}>
        {children}
      </div>
    </div>
  )
}
