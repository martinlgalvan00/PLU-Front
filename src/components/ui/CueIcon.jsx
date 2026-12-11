import '../../styles/components/cue-icon.css'
import { ArrowRight } from 'lucide-react'

/**
 * Medallón de la flecha de una ficha accionable. Dos flechas apiladas: al
 * hover/foco de la ficha la primera sale por la derecha y la segunda entra por
 * la izquierda mientras el aro se llena con el color de acción. Decorativo:
 * la acción la nombra el texto de al lado.
 */
export default function CueIcon({ size = 13 }) {
  return (
    <span className="cue-icon" aria-hidden>
      <ArrowRight size={size} strokeWidth={1.75} className="cue-icon__arrow" />
      <ArrowRight size={size} strokeWidth={1.75} className="cue-icon__arrow cue-icon__arrow--next" />
    </span>
  )
}
