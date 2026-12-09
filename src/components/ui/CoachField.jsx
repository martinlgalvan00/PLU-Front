import { useEffect, useId, useRef, useState } from 'react'
import { Info } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { foldText as fold, splitMatch } from '../../lib/matchHighlight.js'
import { Field } from './FormFields.jsx'
import CoachPerson from './CoachPerson.jsx'

const MIN_QUERY = 3
const DEBOUNCE_MS = 220
// Búsquedas ya respondidas, por término normalizado: borrar y volver a tipear
// (o volver al campo) pinta al instante y no repite el pedido.
const CACHE_LIMIT = 40

/**
 * "¿Quién es tu entrenador/a?": sugiere personas de la base mientras se
 * escribe y acepta texto libre si no aparece. Elegir una sugerencia la vincula
 * (`athleteId`); volver a tipear deja el vínculo y queda como texto. "Me
 * entreno solo/a" también es una respuesta.
 *
 * `onSearch(query)` devuelve `[{ id, fullName, gym, city, coachedCount }]`. La
 * búsqueda arranca con 3 letras y espera a que se deje de tipear.
 *
 * La lista cuelga del input (no de todo el bloque) y muestra lo que pasa:
 * "Buscando…", las coincidencias con la parte tipeada resaltada, o que no
 * está en PLU y se guarda tal cual: el texto libre es una respuesta válida.
 *
 * `value` = `{ athleteId, name, selfCoached }`; `onChange` recibe el mismo formato.
 * `verifyNote` es la línea con el ícono de información ("lo validamos en el
 * pesaje"): siempre visible, no escondida en un tooltip.
 *
 * Elegida una persona, el input deja lugar a su tarjeta (la misma pieza que en
 * la lista) con "Cambiar": se lee como una persona, no como texto tipeado.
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
  const { t } = useI18n()
  const listId = useId()
  const noteId = useId()
  const rootRef = useRef(null)
  const listRef = useRef(null)
  const requestRef = useRef(0)
  const cacheRef = useRef(new Map())
  const inputRef = useRef(null)
  const refocusRef = useRef(false)
  // Equipo · ciudad de quien se eligió en esta visita (la ficha guardada solo
  // trae el nombre).
  const [picked, setPicked] = useState(null)
  const [open, setOpen] = useState(false)
  // `term` dice a qué búsqueda corresponden `results`: si el texto cambió y la
  // nueva respuesta no llegó, se está buscando (no "sin resultados").
  const [search, setSearch] = useState({ term: '', results: [] })
  const [active, setActive] = useState(-1)
  const selfCoached = Boolean(value?.selfCoached)
  const query = selfCoached ? '' : String(value?.name ?? '')
  const linked = !selfCoached && Boolean(value?.athleteId)
  const term = query.trim()
  const key = fold(term)
  const searchable =
    open && !linked && !selfCoached && term.length >= MIN_QUERY && Boolean(onSearch)

  // Lo cacheado no espera ni re-renderiza dos veces: se lee directo.
  const cached = searchable ? cacheRef.current.get(key) : undefined
  const settled = cached ? { term: key, results: cached } : search
  const results = searchable && settled.term === key ? settled.results : []
  const searching = searchable && settled.term !== key

  useEffect(() => {
    if (!searchable || cacheRef.current.has(key)) {
      // Invalida la búsqueda en vuelo: borrado el texto, una respuesta lenta
      // no vuelve a pintar resultados.
      requestRef.current += 1
      return undefined
    }
    const request = ++requestRef.current
    const timer = setTimeout(async () => {
      let found = []
      try {
        const response = await onSearch(term)
        found = Array.isArray(response) ? response : []
      } catch {
        found = []
      }
      // Sólo la última búsqueda pinta: una respuesta lenta no pisa a la nueva.
      if (request !== requestRef.current) return
      const cache = cacheRef.current
      cache.set(key, found)
      if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value)
      setSearch({ term: key, results: found })
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [searchable, key, term, onSearch])

  // Resultados nuevos: ninguno marcado (Enter no elige algo que no se miró).
  const resultsKey = results.map((person) => person.id).join('|')
  useEffect(() => {
    setActive(-1)
  }, [resultsKey])

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  // La opción marcada con flechas siempre queda a la vista dentro de la lista.
  useEffect(() => {
    if (active < 0) return
    listRef.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView?.({ block: 'nearest' })
  }, [active])

  const showResults = results.length > 0
  const showEmpty = searchable && !searching && !showResults
  const showPanel = searchable && (searching || showResults || showEmpty)

  // "Cambiar": vuelve al buscador vacío y con el foco puesto.
  useEffect(() => {
    if (linked || !refocusRef.current) return
    refocusRef.current = false
    inputRef.current?.focus()
  }, [linked])

  function pick(person) {
    setPicked({ id: person.id, meta: [person.gym, person.city].filter(Boolean).join(' · ') })
    onChange?.({ athleteId: person.id, name: person.fullName, selfCoached: false })
    setOpen(false)
  }

  function unlink() {
    refocusRef.current = true
    onChange?.({ athleteId: null, name: '', selfCoached: false })
  }

  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      if (showPanel) event.preventDefault()
      setOpen(false)
      return
    }
    if (event.key === 'Tab') {
      setOpen(false)
      return
    }
    if (!showResults) {
      if (event.key === 'ArrowDown') setOpen(true)
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((index) => (index + 1) % results.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => (index <= 0 ? results.length - 1 : index - 1))
    } else if (event.key === 'Home' && active >= 0) {
      event.preventDefault()
      setActive(0)
    } else if (event.key === 'End' && active >= 0) {
      event.preventDefault()
      setActive(results.length - 1)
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

  // Para lector de pantalla: cuántas hay y cómo recorrerlas, o que no está.
  let announcement = ''
  if (showResults) {
    announcement =
      results.length === 1
        ? t('account.personalData.coachResultsOne')
        : t('account.personalData.coachResultsMany', { count: results.length })
  } else if (showEmpty) {
    announcement = t('account.personalData.coachNoMatch')
  }

  return (
    <div className="field-autocomplete coach-field" ref={rootRef}>
      {linked ? (
        <div className="field coach-field__picked" role="group" aria-label={label}>
          {!hideLabel ? (
            <span className="field__label" aria-hidden>
              {label}
            </span>
          ) : null}
          <div className="coach-field__picked-card">
            <CoachPerson
              size="lg"
              fullName={query}
              meta={(picked?.id === value?.athleteId && picked.meta) || linkedNote}
            />
            <button
              type="button"
              className="coach-field__change"
              aria-label={t('account.personalData.coachChangeAria', { name: query })}
              onClick={unlink}
            >
              {t('account.personalData.coachChange')}
            </button>
          </div>
        </div>
      ) : (
        <div className={`coach-field__combo${showPanel ? ' is-open' : ''}`}>
          <Field
            label={label}
            hideLabel={hideLabel}
            name={name}
            value={query}
            maxLength={120}
            autoComplete="off"
            spellCheck={false}
            placeholder={placeholder}
            disabled={selfCoached}
            error={error}
            role="combobox"
            aria-expanded={showResults}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-busy={searching || undefined}
            aria-describedby={verifyNote ? noteId : undefined}
            aria-activedescendant={showResults && active >= 0 ? `${listId}-${active}` : undefined}
            ref={inputRef}
            onChange={(event) => {
              setOpen(true)
              onChange?.({ athleteId: null, name: event.target.value, selfCoached: false })
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={handleKeyDown}
          />
          {showPanel ? (
            <div className="coach-field__panel">
              {showResults ? (
                <ul className="coach-field__list" id={listId} role="listbox" ref={listRef}>
                  {results.map((person, index) => {
                    const meta = personMeta(person)
                    const parts = splitMatch(person.fullName, term)
                    return (
                      <li key={person.id} role="presentation">
                        <button
                          type="button"
                          role="option"
                          id={`${listId}-${index}`}
                          data-index={index}
                          tabIndex={-1}
                          className={`coach-field__option${index === active ? ' is-active' : ''}`}
                          aria-selected={index === active}
                          onPointerMove={() => {
                            if (index !== active) setActive(index)
                          }}
                          onMouseDown={(event) => {
                            event.preventDefault()
                            pick(person)
                          }}
                        >
                          <CoachPerson
                            fullName={person.fullName}
                            meta={meta}
                            name={
                              parts ? (
                                <>
                                  {parts[0]}
                                  <mark className="coach-field__match">{parts[1]}</mark>
                                  {parts[2]}
                                </>
                              ) : null
                            }
                          />
                        </button>
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <p className="coach-field__status" aria-hidden>
                  {searching ? (
                    <>
                      <span className="coach-field__pulse" />
                      {t('account.personalData.coachSearching')}
                    </>
                  ) : (
                    t('account.personalData.coachNoMatch')
                  )}
                </p>
              )}
            </div>
          ) : null}
        </div>
      )}
      <span className="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </span>
      {selfCoachedLabel ? (
        <label className="coach-field__self">
          <input
            type="checkbox"
            className="check-input"
            checked={selfCoached}
            onChange={(event) => {
              setOpen(false)
              onChange?.(
                event.target.checked
                  ? { athleteId: null, name: '', selfCoached: true }
                  : { athleteId: null, name: '', selfCoached: false },
              )
            }}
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
