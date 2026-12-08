import { useEffect, useState } from 'react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { listAthletePaymentOrders } from '../../services/athleteApi.js'
import { OPEN_STATUSES, formatAmounts, sumStatusAmounts } from '../../lib/orderTotals.js'

/**
 * Haberes del atleta en la ficha: cuánto quedó acreditado, cuánto falta
 * acreditar y cuánto se le devolvió, por moneda y de todos los tiempos. Lo
 * suma la base: la tabla de abajo sale del snapshot del panel, que solo trae
 * las órdenes más recientes de toda la organización.
 */
export default function AthleteMoneySummary({ athleteId, listedCount = 0 }) {
  const { locale, t } = useI18n()
  const [totals, setTotals] = useState(null)

  useEffect(() => {
    if (!athleteId) return undefined
    let active = true
    setTotals(null)
    listAthletePaymentOrders({ athleteId, withTotals: true, limit: 1 })
      .then((result) => {
        if (active) setTotals(result.totals ?? null)
      })
      // Sin permiso de finanzas o con la API caída la ficha sigue igual: el
      // resumen es un agregado, no la fuente de los pagos.
      .catch(() => {
        if (active) setTotals(null)
      })
    return () => {
      active = false
    }
  }, [athleteId])

  if (!totals || !totals.count) return null

  const rows = [
    ['approved', formatAmounts(sumStatusAmounts(totals.byStatus, ['aprobado']), locale)],
    ['open', formatAmounts(sumStatusAmounts(totals.byStatus, OPEN_STATUSES), locale)],
    ['refunded', formatAmounts(sumStatusAmounts(totals.byStatus, ['reembolsado']), locale)],
  ].filter(([key, amount]) => key === 'approved' || amount)

  return (
    <section className="athlete-money-summary" aria-label={t('admin.athleteDetail.money.aria')}>
      <dl className="athlete-money-summary__list">
        {rows.map(([key, amount]) => (
          <div key={key} className="athlete-money-summary__item">
            <dt>{t(`admin.athleteDetail.money.${key}`)}</dt>
            <dd>{amount || '—'}</dd>
          </div>
        ))}
      </dl>
      <p className="athlete-money-summary__note">
        {totals.count === 1
          ? t('admin.athleteDetail.money.countOne')
          : t('admin.athleteDetail.money.countMany', { count: totals.count })}
        {totals.count > listedCount
          ? ` ${t('admin.athleteDetail.money.partialList', { count: listedCount })}`
          : ''}
      </p>
    </section>
  )
}
