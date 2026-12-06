import { useI18n } from '../../i18n/I18nProvider.jsx'
import { OPEN_STATUSES, formatAmounts, sumStatusAmounts } from '../../lib/orderTotals.js'

/**
 * Totales del filtro entero de una bandeja de órdenes (la base los suma, no
 * las filas listadas): cuántas, cuánta plata y, si el filtro mezcla estados,
 * cuánto quedó acreditado y cuánto falta. Nunca suma monedas distintas.
 */
export default function AdminOrderTotals({ totals }) {
  const { locale, t } = useI18n()
  if (!totals) return null
  // El desglose aporta solo si el filtro mezcla lo acreditado con lo demás.
  const statuses = Object.keys(totals.byStatus ?? {})
  const mixed = statuses.includes('aprobado') && statuses.length > 1
  const total = formatAmounts(totals.amounts, locale)
  const approved = mixed ? formatAmounts(sumStatusAmounts(totals.byStatus, ['aprobado']), locale) : ''
  const open = mixed ? formatAmounts(sumStatusAmounts(totals.byStatus, OPEN_STATUSES), locale) : ''

  return (
    <p
      className="admin-orders-block__totals"
      aria-label={t('admin.orderTotals.aria')}
      title={t('admin.orderTotals.note')}
    >
      <strong>
        {totals.count === 1
          ? t('admin.orderTotals.one')
          : t('admin.orderTotals.many', { count: totals.count })}
      </strong>
      {total ? <span>{total}</span> : null}
      {approved ? <span>{t('admin.orderTotals.approved', { amount: approved })}</span> : null}
      {open ? <span>{t('admin.orderTotals.open', { amount: open })}</span> : null}
    </p>
  )
}
