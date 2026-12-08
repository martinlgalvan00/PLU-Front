import '../../styles/components/coach-switch.css'
import { useId } from 'react'
import { Check } from 'lucide-react'

/**
 * "Soy entrenador/a": si la persona aparece cuando otro atleta busca a su
 * entrenador. Toda la fila es el interruptor (blanco táctil amplio); debajo,
 * qué significa el estado actual, porque "sí/no" solo no alcanza.
 *
 * Encendido, `preview` muestra cómo aparece la persona en ese buscador (la
 * misma CoachPerson de la lista): decidir qué se expone viendo lo que se
 * expone. `note` avisa que el cambio todavía no está guardado.
 */
export default function CoachAvailabilitySwitch({
  checked,
  onChange,
  label,
  onHint,
  offHint,
  preview = null,
  previewLabel = '',
  note = '',
  disabled = false,
}) {
  const labelId = useId()
  const hintId = useId()
  const showPreview = checked && Boolean(preview)

  return (
    <div className={`coach-switch-block${checked ? ' is-on' : ''}`}>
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
      {showPreview ? (
        <div className="coach-switch__preview">
          {previewLabel ? <p className="coach-switch__preview-label">{previewLabel}</p> : null}
          {preview}
        </div>
      ) : null}
      {note ? (
        <p className="coach-switch__note" role="status">
          {note}
        </p>
      ) : null}
    </div>
  )
}
