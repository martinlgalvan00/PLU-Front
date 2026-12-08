import { useId } from 'react'
import { Check } from 'lucide-react'
import '../../styles/components/selectable-card.css'

/**
 * Tarjetas seleccionables sobre un control nativo: radio para una elección,
 * casilla para varias. El `<input>` sigue siendo el que recibe foco, teclado y
 * lectores de pantalla; la tarjeta solo lo viste.
 *
 * El nombre accesible del control es `ariaLabel` o, si falta, el título: la
 * descripción y el precio van como descripción (`aria-describedby`) para que
 * "Open" se siga llamando "Open" aunque la tarjeta diga más.
 *
 * `options`: `{ value, title, description?, meta?, metaTone?, icon?, ariaLabel?, disabled? }`.
 * - Radio: `value` + `onChange(event)`, igual que un input nativo.
 * - Casillas: `values` + `onChange(value, checked)`, igual que `CheckboxGroupField`.
 */
export default function SelectableCardGroup({
  className = '',
  columns = 'auto',
  disabled = false,
  error,
  hint,
  label,
  name,
  onBlur,
  onChange,
  options = [],
  type = 'radio',
  value,
  values = [],
}) {
  const baseId = useId()
  const errorId = `${name}-error`
  const hintId = `${name}-hint`
  const multiple = type === 'checkbox'
  const describedBy = [error ? errorId : '', hint ? hintId : ''].filter(Boolean).join(' ')
  const groupClass = [
    'field',
    'field--choice',
    'sel-group',
    `sel-group--${columns}`,
    className,
    error ? 'is-invalid' : '',
  ]
    .filter(Boolean)
    .join(' ')

  const cards = options.map((option) => {
    const selected = multiple ? values.includes(option.value) : value === option.value
    const optionDisabled = disabled || Boolean(option.disabled)
    const descId = `${baseId}-${option.value}-desc`
    const hasDetail = Boolean(option.description || option.meta)
    return (
      <label
        key={option.value}
        className={[
          'sel-card',
          multiple ? 'sel-card--multiple' : 'sel-card--single',
          selected ? 'is-selected' : '',
          optionDisabled ? 'is-disabled' : '',
          option.icon ? 'has-icon' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <input
          aria-describedby={hasDetail ? descId : undefined}
          aria-label={option.ariaLabel || undefined}
          checked={selected}
          className="sel-card__control"
          disabled={optionDisabled}
          name={name}
          type={multiple ? 'checkbox' : 'radio'}
          value={option.value}
          onBlur={onBlur}
          onChange={(event) => (multiple ? onChange(option.value, !selected) : onChange(event))}
        />
        {option.icon ? (
          <span className="sel-card__icon" aria-hidden>
            {option.icon}
          </span>
        ) : null}
        <span className="sel-card__body">
          <span className="sel-card__title">{option.title}</span>
          {hasDetail ? (
            <span className="sel-card__detail" id={descId}>
              {option.description ? (
                <span className="sel-card__desc">{option.description}</span>
              ) : null}
              {option.meta ? (
                <span
                  className={`sel-card__meta${option.metaTone ? ` sel-card__meta--${option.metaTone}` : ''}`}
                >
                  {option.meta}
                </span>
              ) : null}
            </span>
          ) : null}
        </span>
        <span className="sel-card__mark" aria-hidden>
          <Check size={12} strokeWidth={3} />
        </span>
      </label>
    )
  })

  return (
    <fieldset
      className={groupClass}
      aria-describedby={describedBy || undefined}
      aria-invalid={Boolean(error)}
    >
      <legend className="field__label">{label}</legend>
      {multiple ? (
        <div className="sel-group__list">{cards}</div>
      ) : (
        <div className="sel-group__list" role="radiogroup" aria-label={label}>
          {cards}
        </div>
      )}
      {hint ? (
        <span className="field__hint sel-group__hint" id={hintId}>
          {hint}
        </span>
      ) : null}
      {error ? (
        <span className="field__error" id={errorId} role="alert" title={error}>
          {error}
        </span>
      ) : null}
    </fieldset>
  )
}
