import { SlidersHorizontal } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'

/**
 * Botón "Filtros" de las colas de Cobros. Solo se ve en el teléfono (CSS de
 * `admin-payments.css`): ahí pliega canal, concepto/evento y período detrás de
 * la búsqueda para que la cola aparezca en la primera pantalla. En escritorio
 * los recortes están siempre a la vista y el botón no existe.
 */
export default function AdminRefineToggle({ open, onToggle, activeCount = 0, controls }) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      className="admin-orders-block__refine-toggle"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
    >
      <SlidersHorizontal size={15} aria-hidden />
      {t('admin.filters.toggle')}
      {activeCount > 0 ? (
        <span className="admin-orders-block__refine-toggle-count">· {activeCount}</span>
      ) : null}
    </button>
  )
}
