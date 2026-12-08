import { X } from 'lucide-react'
import '../../styles/components/admin-toolbar.css'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { filterValueText, isFilterActive, neutralValue } from '../../lib/adminFilterValue.js'

/**
 * Criterios aplicados a una lista, como etiquetas que se quitan de a una
 * («Canal Mercado Pago ✕») y «Limpiar todo». Es la tercera fila de
 * `AdminFilterToolbar` (Personas) sin el resto de la barra: las colas de Cobros
 * siguen con sus selectores a la vista pero muestran, igual que Personas, qué
 * está recortando la lista. Reusa las clases y los helpers de esa barra para
 * que las dos pantallas se vean y se comporten igual.
 *
 * `filters` usa la misma forma que la barra: `{ id, label, value, onChange,
 * options, variant?, defaultValue? }`. El estado de la cola (pestañas) no va
 * acá: ya está a la vista. Sin criterios activos no dibuja nada.
 */
export default function AdminAppliedFilters({ filters = [], query = '', onQueryChange }) {
  const { t } = useI18n()
  const active = filters.filter(isFilterActive)
  if (active.length === 0) return null

  const hasQuery = Boolean(query && String(query).trim())

  function clearAll() {
    active.forEach((filter) => filter.onChange(neutralValue(filter)))
    if (hasQuery) onQueryChange?.('')
  }

  return (
    <div className="admin-toolbar__tags" role="group" aria-label={t('admin.filters.applied')}>
      {active.map((filter) => (
        <span key={filter.id} className="admin-toolbar__tag">
          <span className="admin-toolbar__tag-label">{filter.label}</span>
          <span className="admin-toolbar__tag-value">{filterValueText(filter, t)}</span>
          <button
            type="button"
            aria-label={`${t('admin.filters.clearFilter')}: ${filter.label}`}
            onClick={() => filter.onChange(neutralValue(filter))}
          >
            <X size={11} aria-hidden />
          </button>
        </span>
      ))}
      {active.length + (hasQuery ? 1 : 0) > 1 ? (
        <button type="button" className="admin-toolbar__clear" onClick={clearAll}>
          {t('admin.filters.clearAll')}
        </button>
      ) : null}
    </div>
  )
}
