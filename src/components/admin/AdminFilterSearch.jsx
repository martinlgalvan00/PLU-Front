import { Search, X } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'

export default function AdminFilterSearch({
  placeholder = 'Buscar…',
  query,
  onQueryChange,
  labelledBy,
  autoFocus = false,
}) {
  const { t } = useI18n()
  return (
    <div className="admin-filters__search" role="search" data-tour="list-search">
      <Search size={16} className="admin-filters__search-icon" aria-hidden />
      <input
        type="search"
        autoFocus={autoFocus}
        className="admin-filters__search-input"
        placeholder={placeholder}
        value={query ?? ''}
        onChange={(event) => onQueryChange(event.target.value)}
        aria-label={labelledBy ? undefined : placeholder}
        aria-labelledby={labelledBy}
      />
      {query ? (
        <button
          type="button"
          className="admin-filters__search-clear"
          aria-label={t('admin.filters.clearSearch')}
          onClick={() => onQueryChange('')}
        >
          <X size={13} aria-hidden />
        </button>
      ) : null}
    </div>
  )
}
