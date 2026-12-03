import { useEffect, useId, useRef, useState } from 'react'
import { Info, UserCheck } from 'lucide-react'
import { Field } from './FormFields.jsx'

const MIN_QUERY = 3
const DEBOUNCE_MS = 250

/**
 * "¿Quién es tu entrenador/a?": sugiere personas de la base mientras se
 * escribe y acepta texto libre si no aparece. Elegir una sugerencia la vincula
 * (`athleteId`); volver a tipear deja el vínculo y queda como texto. "Me
 * entreno solo/a" también es una respuesta.
 *
 * `onSearch(query)` devuelve `[{ id, fullName, gym, city, coachedCount }]`. La
 * búsqueda arranca con 3 letras y espera a que se deje de tipear.
 *
 * `value` = `{ athleteId, name, selfCoached }`; `onChange` recibe el mismo formato.
 * `verifyNote` es la línea con el ícono de información ("lo validamos en el
 * pesaje"): siempre visible, no escondida en un tooltip.
 */
export default function CoachField({
  label,
  hideLabel = false,
  placeholder,
  linkedNote,
  verifyNote,
  selfCoachedLabel,
  coachedLabel,
  error,
  value,
  onChange,
  onSearch,
  name = 'coachName',
}) {
  const listId = useId()
  const noteId = useId()
  const rootRef = useRef(null)
  const requestRef = useRef(0)
  const [open, setOpen] = useState(false)
  const [results, setResults] = useState([])
  const [active, setActive] = useState(-1)
  const selfCoached = Boolean(value?.selfCoached)
  const query = selfCoached ? '' : String(value?.name ?? '')
  const linked = !selfCoached && Boolean(value?.athleteId)

  useEffect(() => {
    const term = query.trim()
    if (!open || linked || selfCoached || term.length < MIN_QUERY || !onSearch) {
      // Invalida la búsqueda en vuelo: borrado el texto, una respuesta lenta
      // no vuelve a pintar resultados.
      requestRef.current += 1
      setResults([])
      return undefined
    }
    const request = ++requestRef.current
    const timer = setTimeout(async () => {
      try {
        const found = await onSearch(term)
        // Sólo la última búsqueda pinta: una respuesta lenta no pisa a la nueva.
        if (request === requestRef.current) {
          setResults(Array.isArray(found) ? found : [])
          setActive(-1)
        }
      } catch {
        if (request === requestRef.current) setResults([])
      }
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [query, open, linked, selfCoached, onSearch])

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  const showList = open && results.length > 0

  function pick(person) {
    onChange?.({ athleteId: person.id, name: person.fullName, selfCoached: false })
    setOpen(false)
    setResults([])
  }

  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      setOpen(false)
      return
    }
    if (!showList) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((index) => (index + 1) % results.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => (index <= 0 ? results.length - 1 : index - 1))
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault()
      pick(results[active])
    }
  }

  function personMeta(person) {
    const parts = [person.gym, person.city].filter(Boolean)
    if (person.coachedCount > 0 && coachedLabel) parts.push(coachedLabel(person.coachedCount))
    return parts.join(' · ')
  }

  return (
    <div className="field-autocomplete coach-field" ref={rootRef}>
      <Field
        label={label}
        hideLabel={hideLabel}
        name={name}
        value={query}
        maxLength={120}
        autoComplete="off"
        placeholder={placeholder}
        disabled={selfCoached}
        error={error}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-describedby={verifyNote ? noteId : undefined}
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        trailing={
          linked ? <UserCheck size={16} className="coach-field__linked-icon" aria-hidden /> : null
        }
        onChange={(event) => {
          setOpen(true)
          onChange?.({ athleteId: null, name: event.target.value, selfCoached: false })
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={handleKeyDown}
      />
      {showList ? (
        <ul className="field-autocomplete__list" id={listId} role="listbox">
          {results.map((person, index) => {
            const meta = personMeta(person)
            return (
              <li key={person.id} role="presentation">
                <button
                  type="button"
                  role="option"
                  id={`${listId}-${index}`}
                  tabIndex={-1}
                  className={`field-autocomplete__option coach-field__option${index === active ? ' is-active' : ''}`}
                  aria-selected={index === active}
                  onMouseDown={(event) => {
                    event.preventDefault()
                    pick(person)
                  }}
                >
                  <span className="coach-field__name">{person.fullName}</span>
                  {meta ? <span className="coach-field__meta">{meta}</span> : null}
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}
      {linked && linkedNote ? <p className="coach-field__hint">{linkedNote}</p> : null}
      {selfCoachedLabel ? (
        <label className="coach-field__self">
          <input
            type="checkbox"
            checked={selfCoached}
            onChange={(event) =>
              onChange?.(
                event.target.checked
                  ? { athleteId: null, name: '', selfCoached: true }
                  : { athleteId: null, name: '', selfCoached: false },
              )
            }
          />
          <span>{selfCoachedLabel}</span>
        </label>
      ) : null}
      {verifyNote ? (
        <p className="coach-field__verify" id={noteId}>
          <Info size={14} aria-hidden />
          <span>{verifyNote}</span>
        </p>
      ) : null}
    </div>
  )
}
