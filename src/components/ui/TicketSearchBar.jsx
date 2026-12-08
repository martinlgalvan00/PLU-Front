import '../../styles/components/ticket-search.css'
import { useRef } from 'react'
import { Search, X } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'

function plural(t, key, count, vars = {}) {
  return t(`${key}_${count === 1 ? 'one' : 'other'}`, { count, ...vars })
}

/**
 * Buscador de "Mis entradas": una sola línea, con el resultado contado al lado
 * (y anunciado). Escape o la cruz lo vacían y devuelven el foco al campo.
 * La búsqueda en sí es de `ticketSearch.js`: acá sólo la pantalla.
 */
export default function TicketSearchBar({ value, onChange, matched, total, events }) {
  const { t } = useI18n()
  const inputRef = useRef(null)
  const searching = value.trim().length > 0

  function clear() {
    onChange('')
    inputRef.current?.focus()
  }

  const summary = !searching
    ? plural(t, 'account.tickets.search.total', total)
    : matched === 0
      ? t('account.tickets.search.none', { query: value.trim() })
      : events > 1
        ? plural(t, 'account.tickets.search.foundIn', matched, { events })
        : plural(t, 'account.tickets.search.found', matched)

  return (
    <div className="ticket-search" role="search">
      <label className="ticket-search__field">
        <Search className="ticket-search__icon" size={17} aria-hidden />
        <span className="visually-hidden">{t('account.tickets.search.label')}</span>
        <input
          ref={inputRef}
          type="search"
          value={value}
          placeholder={t('account.tickets.search.placeholder')}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && value) {
              event.preventDefault()
              clear()
            }
          }}
        />
        {value ? (
          <button
            type="button"
            className="ticket-search__clear"
            aria-label={t('account.tickets.search.clear')}
            onClick={clear}
          >
            <X size={16} aria-hidden />
          </button>
        ) : null}
      </label>
      <p
        className={`ticket-search__summary${searching && matched === 0 ? ' is-empty' : ''}`}
        aria-live="polite"
      >
        {summary}
      </p>
    </div>
  )
}
