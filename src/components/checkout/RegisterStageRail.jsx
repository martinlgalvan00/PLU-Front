import { AlertCircle, Check } from 'lucide-react'

/**
 * Las cuatro etapas de la inscripción a un torneo, en una sola página.
 *
 * No es un wizard: todas las secciones quedan a la vista y el botón sigue
 * siendo uno. El riel dice en qué estado está cada una —según los datos
 * cargados, nunca un porcentaje— y lleva a la sección. Si la etapa tiene un
 * error, el foco cae en el primer campo marcado.
 *
 * `stages`: `{ id, label, status }` con status `complete | review | current | pending`.
 */
export default function RegisterStageRail({ ariaLabel, stages = [], statusLabels = {} }) {
  function goTo(id) {
    const section = document.getElementById(id)
    if (!section) return
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    section.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
    const target =
      section.querySelector('[aria-invalid="true"]:not(fieldset)') ||
      section.querySelector('fieldset[aria-invalid="true"] input:not(:disabled)') ||
      section.querySelector('input:not(:disabled), select:not(:disabled), button:not(:disabled)')
    target?.focus({ preventScroll: true })
  }

  return (
    <nav className="register-stages" aria-label={ariaLabel}>
      <ol className="register-stages__list">
        {stages.map((stage, index) => (
          <li key={stage.id} className={`register-stages__item is-${stage.status}`}>
            <button
              type="button"
              className="register-stages__button"
              aria-current={stage.status === 'current' ? 'step' : undefined}
              onClick={() => goTo(stage.id)}
            >
              <span className="register-stages__index" aria-hidden>
                {stage.status === 'complete' ? (
                  <Check size={12} strokeWidth={3} />
                ) : stage.status === 'review' ? (
                  <AlertCircle size={13} strokeWidth={2.4} />
                ) : (
                  String(index + 1).padStart(2, '0')
                )}
              </span>
              <span className="register-stages__label">{stage.label}</span>
              <span className="register-stages__status">{`, ${statusLabels[stage.status] ?? ''}`}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  )
}
