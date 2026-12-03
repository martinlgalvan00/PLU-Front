import '../../styles/components/weighin-coaches.css'
import { useEffect, useId, useRef, useState } from 'react'
import { Check, Plus, X } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'

export const MAX_REGISTRATION_COACHES = 3
const MIN_QUERY = 3
const DEBOUNCE_MS = 250

/**
 * "¿Quién es tu entrenador actual?" en el pesaje. El staff busca en TODA la
 * base (no sólo inscriptos): tolera apodos y tildes, y sube a quien más atletas
 * nombran. Es la validación oficial: si el entrenador está inscripto en este
 * torneo, su credencial abre la entrada en calor los días en que compite este
 * atleta (20271204100000).
 *
 * `value` = `{ coaches: [{ athleteId, name, gym, registrationId }], none }`:
 *   `none` = "Sin entrenador", que también es una respuesta.
 * `suggestion` = lo que declaró el atleta en su perfil:
 *   `{ coachName, coachAthleteId, coachLinked, coachSelfCoached, coachRegistrationId }`.
 * `onSearch(query)` → `[{ id, fullName, gym, city, coachedCount, registrationId }]`.
 */
export default function WeighInCoachesPicker({
  value = { coaches: [], none: false },
  onChange,
  onSearch,
  suggestion = null,
  disabled = false,
  loading = false,
  error = '',
}) {
  const { t } = useI18n()
  const inputId = useId()
  const listId = useId()
  const errorId = useId()
  const requestRef = useRef(0)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [searching, setSearching] = useState(false)
  const coaches = value?.coaches ?? []
  const none = Boolean(value?.none)
  const full = coaches.length >= MAX_REGISTRATION_COACHES
  const term = query.trim()
  const chosenIds = new Set(coaches.map((coach) => coach.athleteId))

  useEffect(() => {
    if (term.length < MIN_QUERY || !onSearch || none) {
      // Invalida la búsqueda en vuelo: borrado el texto, una respuesta lenta
      // no vuelve a pintar resultados.
      requestRef.current += 1
      setResults([])
      setSearching(false)
      return undefined
    }
    const request = ++requestRef.current
    setSearching(true)
    const timer = setTimeout(async () => {
      try {
        const found = await onSearch(term)
        // Sólo la última búsqueda pinta: una respuesta lenta no pisa a la nueva.
        if (request === requestRef.current) setResults(Array.isArray(found) ? found : [])
      } catch {
        if (request === requestRef.current) setResults([])
      } finally {
        if (request === requestRef.current) setSearching(false)
      }
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [term, onSearch, none])

  function emit(next) {
    onChange?.({ coaches: next.coaches ?? coaches, none: next.none ?? false })
  }

  function add(person) {
    if (chosenIds.has(person.athleteId) || full) return
    emit({ coaches: [...coaches, person], none: false })
    setQuery('')
    setResults([])
  }

  function remove(athleteId) {
    emit({ coaches: coaches.filter((coach) => coach.athleteId !== athleteId) })
  }

  const declaredPerson =
    suggestion?.coachAthleteId && suggestion?.coachName
      ? {
          athleteId: suggestion.coachAthleteId,
          name: suggestion.coachName,
          gym: null,
          registrationId: suggestion.coachRegistrationId ?? null,
        }
      : null
  const declaredPending = declaredPerson && !chosenIds.has(declaredPerson.athleteId)

  function declaredLine() {
    if (!suggestion) return null
    if (suggestion.coachSelfCoached) return t('admin.weighInCoaches.declaredSelf')
    if (!suggestion.coachName) return null
    // Escrito a mano y sin una persona con ese nombre: se busca desde acá.
    if (!declaredPerson) return t('admin.weighInCoaches.declaredText', { name: suggestion.coachName })
    return t('admin.weighInCoaches.declared', { name: suggestion.coachName })
  }
  const declared = declaredLine()

  function statusLabel(person) {
    return person.registrationId
      ? t('admin.weighInCoaches.registered')
      : t('admin.weighInCoaches.notRegistered')
  }

  function resultMeta(person) {
    const parts = [person.gym, person.city].filter(Boolean)
    if (person.coachedCount > 0) {
      parts.push(
        person.coachedCount === 1
          ? t('admin.weighInCoaches.coachedOne')
          : t('admin.weighInCoaches.coachedMany', { count: person.coachedCount }),
      )
    }
    return parts.join(' · ')
  }

  return (
    <fieldset
      className="weighin-coaches"
      disabled={disabled}
      aria-describedby={error ? errorId : undefined}
    >
      <legend className="weighin-coaches__legend">{t('admin.weighInCoaches.label')}</legend>

      {declared ? (
        <div className="weighin-coaches__suggestion">
          <span>{declared}</span>
          {declaredPending ? (
            <button
              type="button"
              className="weighin-coaches__suggest-add"
              disabled={full || none}
              onClick={() => add(declaredPerson)}
            >
              <Check size={14} aria-hidden />
              {t('admin.weighInCoaches.confirm')}
            </button>
          ) : null}
          {!declaredPerson && suggestion?.coachName && !suggestion.coachSelfCoached ? (
            <button
              type="button"
              className="weighin-coaches__suggest-add"
              disabled={full || none}
              onClick={() => setQuery(suggestion.coachName)}
            >
              {t('admin.weighInCoaches.searchDeclared')}
            </button>
          ) : null}
        </div>
      ) : null}

      {coaches.length ? (
        <ul className="weighin-coaches__chosen">
          {coaches.map((coach) => (
            <li key={coach.athleteId} className="weighin-coaches__chip">
              <span className="weighin-coaches__chip-copy">
                <span>{coach.name || t('admin.weighInCoaches.unknown')}</span>
                <span
                  className={`weighin-coaches__chip-status${coach.registrationId ? ' is-registered' : ''}`}
                >
                  {statusLabel(coach)}
                </span>
              </span>
              <button
                type="button"
                className="weighin-coaches__remove"
                aria-label={t('admin.weighInCoaches.remove', { name: coach.name ?? '' })}
                onClick={() => remove(coach.athleteId)}
              >
                <X size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {none ? null : full ? (
        <p className="weighin-coaches__help">
          {t('admin.weighInCoaches.max', { count: MAX_REGISTRATION_COACHES })}
        </p>
      ) : (
        <div className="weighin-coaches__search">
          <label className="weighin-coaches__field" htmlFor={inputId}>
            <span>{t('admin.weighInCoaches.search')}</span>
            <input
              id={inputId}
              type="search"
              value={query}
              autoComplete="off"
              aria-controls={listId}
              placeholder={
                loading ? t('admin.weighInCoaches.loading') : t('admin.weighInCoaches.placeholder')
              }
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {term.length >= MIN_QUERY ? (
            <ul className="weighin-coaches__results" id={listId} aria-busy={searching}>
              {results
                .filter((person) => !chosenIds.has(person.id))
                .map((person) => {
                  const meta = resultMeta(person)
                  const candidate = {
                    athleteId: person.id,
                    name: person.fullName,
                    gym: person.gym ?? null,
                    registrationId: person.registrationId ?? null,
                  }
                  return (
                    <li key={person.id}>
                      <button
                        type="button"
                        className="weighin-coaches__result"
                        onClick={() => add(candidate)}
                      >
                        <span className="weighin-coaches__result-copy">
                          <span>{person.fullName}</span>
                          {meta ? <span className="weighin-coaches__gym">{meta}</span> : null}
                        </span>
                        <span
                          className={`weighin-coaches__chip-status${candidate.registrationId ? ' is-registered' : ''}`}
                        >
                          {statusLabel(candidate)}
                        </span>
                        <Plus size={14} aria-hidden className="weighin-coaches__result-add" />
                      </button>
                    </li>
                  )
                })}
              {!searching && results.filter((person) => !chosenIds.has(person.id)).length === 0 ? (
                <li className="weighin-coaches__empty">{t('admin.weighInCoaches.noMatch')}</li>
              ) : null}
            </ul>
          ) : null}
        </div>
      )}

      {coaches.length === 0 ? (
        <label className="weighin-coaches__none">
          <input
            type="checkbox"
            checked={none}
            onChange={(event) => emit({ coaches: [], none: event.target.checked })}
          />
          <span>{t('admin.weighInCoaches.none')}</span>
        </label>
      ) : null}

      {error ? (
        <p className="weighin-coaches__error" id={errorId} role="alert">
          {error}
        </p>
      ) : (
        <p className="weighin-coaches__help">{t('admin.weighInCoaches.help')}</p>
      )}
    </fieldset>
  )
}
