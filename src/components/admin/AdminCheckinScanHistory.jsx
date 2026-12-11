import { useEffect, useState } from 'react'
import { ChevronDown, History, Trash2 } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatDocumentWithKind } from '../../lib/format.js'
import { SCAN_HISTORY_LIMIT, checkinTypeLabel } from '../../services/checkinScanService.js'

/* En la puerta se escanea con una mano y mirando a la persona: el historial es
   de consulta, no de lectura. Muestra los últimos escaneos en dos líneas cada
   uno, sin scroll anidado (los demás quedan detrás de «Ver todos») y «Limpiar»
   pide confirmación para que un toque al pasar no borre el registro. */
const COLLAPSED_COUNT = 5
const CONFIRM_WINDOW_MS = 3500

const timeFormatter = new Intl.DateTimeFormat('es-AR', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

/**
 * @param {object} props
 * @param {number} [props.collapsedCount] Cuántos se ven antes de «Ver más».
 *   `Infinity` los muestra todos: en una vista propia (la pestaña Escaneos de
 *   la puerta) el historial es lo único en pantalla y el botón sobra.
 */
export default function AdminCheckinScanHistory({
  items = [],
  onClear,
  onSelect,
  collapsedCount = COLLAPSED_COUNT,
}) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const [confirmingClear, setConfirmingClear] = useState(false)

  useEffect(() => {
    if (!confirmingClear) return undefined
    const timer = window.setTimeout(() => setConfirmingClear(false), CONFIRM_WINDOW_MS)
    return () => window.clearTimeout(timer)
  }, [confirmingClear])

  if (!items.length) {
    return (
      <section
        className="admin-checkin-history admin-checkin-history--empty"
        aria-label={t('admin.checkin.history.title')}
      >
        <span className="admin-checkin-history__empty-icon" aria-hidden>
          <History size={20} strokeWidth={1.5} />
        </span>
        <div className="admin-checkin-history__empty-copy">
          <h3 className="admin-checkin-history__title">{t('admin.checkin.history.title')}</h3>
          <p className="admin-checkin-history__empty">{t('admin.checkin.history.empty')}</p>
          <p className="admin-checkin-history__hint">{t('admin.checkin.history.emptyHint')}</p>
        </div>
      </section>
    )
  }

  const hiddenCount = Math.max(0, items.length - collapsedCount)
  const visibleItems = expanded || hiddenCount === 0 ? items : items.slice(0, collapsedCount)

  function handleClear() {
    if (!confirmingClear) {
      setConfirmingClear(true)
      return
    }
    setConfirmingClear(false)
    setExpanded(false)
    onClear?.()
  }

  return (
    <section className="admin-checkin-history" aria-label={t('admin.checkin.history.title')}>
      <header className="admin-checkin-history__header">
        <div className="admin-checkin-history__heading">
          <h3 className="admin-checkin-history__title">
            {t('admin.checkin.history.title')}
            <span className="admin-checkin-history__count">{items.length}</span>
          </h3>
          <p className="admin-checkin-history__hint">
            {t('admin.checkin.history.hint', { max: SCAN_HISTORY_LIMIT })}
          </p>
        </div>
        <button
          type="button"
          className={[
            'admin-checkin-history__clear',
            confirmingClear ? 'admin-checkin-history__clear--confirm' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          onClick={handleClear}
          aria-live="polite"
        >
          <Trash2 size={14} aria-hidden />
          {confirmingClear
            ? t('admin.checkin.history.clearConfirm')
            : t('admin.checkin.history.clear')}
        </button>
      </header>

      <ol className="admin-checkin-history__list">
        {visibleItems.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className={[
                'admin-checkin-history__item',
                `admin-checkin-history__item--${item.tone}`,
                item.active ? 'admin-checkin-history__item--active' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              aria-current={item.active ? 'true' : undefined}
              onClick={() => onSelect?.(item)}
            >
              <span className="admin-checkin-history__outcome">
                {item.checkedIn
                  ? t('admin.checkin.history.checkedIn')
                  : t(`admin.checkin.scanner.outcome.${item.outcome}`)}
              </span>
              <time className="admin-checkin-history__time" dateTime={new Date(item.scannedAt).toISOString()}>
                {timeFormatter.format(new Date(item.scannedAt))}
              </time>
              <span className="admin-checkin-history__person">
                {item.name || t('admin.checkin.history.unknown')}
                {item.document ? ` · ${formatDocumentWithKind(item.document)}` : ''}
              </span>
              {item.type && (
                <span className="admin-checkin-history__type">
                  {checkinTypeLabel(
                    { type: item.type, credentialLabel: item.credentialLabel },
                    t,
                  )}
                </span>
              )}
            </button>
          </li>
        ))}
      </ol>

      {hiddenCount > 0 && (
        <button
          type="button"
          className="admin-checkin-history__more"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded
            ? t('admin.checkin.history.showLess')
            : t('admin.checkin.history.showAll', { count: hiddenCount })}
          <ChevronDown size={14} aria-hidden />
        </button>
      )}
    </section>
  )
}
