import '../../styles/components/coach-switch.css'
import { useId } from 'react'
import { Check } from 'lucide-react'

/**
 * "Soy entrenador/a": si la persona aparece cuando otro atleta busca a su
 * entrenador. Toda la fila es el interruptor (blanco táctil amplio); debajo,
 * qué significa el estado actual, porque "sí/no" solo no alcanza.
 */
export default function CoachAvailabilitySwitch({
  checked,
  onChange,
  label,
  onHint,
  offHint,
  disabled = false,
}) {
  const labelId = useId()
  const hintId = useId()

  return (
    <button
      type="button"
      role="switch"
      className="coach-switch"
      aria-checked={checked}
      aria-labelledby={labelId}
      aria-describedby={hintId}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="coach-switch__text">
        <span className="coach-switch__label" id={labelId}>
          {label}
        </span>
        <span className="coach-switch__hint" id={hintId}>
          {checked ? onHint : offHint}
        </span>
      </span>
      <span className="coach-switch__track" aria-hidden>
        <span className="coach-switch__thumb">
          <Check className="coach-switch__check" size={12} strokeWidth={3} />
        </span>
      </span>
    </button>
  )
}
