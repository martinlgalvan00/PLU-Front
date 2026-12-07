import { useI18n } from '../../i18n/I18nProvider.jsx'
import { money } from '../../lib/format.js'

function monthLabel(month, locale) {
  const date = new Date(`${month}-15T12:00:00`)
  if (Number.isNaN(date.getTime())) return month
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    month: 'long',
    year: 'numeric',
  }).format(date)
}

function ResultCell({ value, locale }) {
  return (
    <td className={`ledger-breakdown__num${value < 0 ? ' is-negative' : ''}`}>
      {money(value, locale)}
    </td>
  )
}

/**
 * Resultado del período en pesos: por mes y por evento. Es la vista de
 * "haberes y pérdidas": cuánto entró, cuánto salió y qué quedó, sin tener que
 * filtrar el libro fila por fila. Cada evento abre su cierre.
 */
export default function LedgerBreakdown({ byMonth = [], byEvent = [], onOpenEvent }) {
  const { locale, t } = useI18n()
  if (byMonth.length === 0 && byEvent.length === 0) return null

  return (
    <section className="ledger-breakdown" aria-label={t('admin.ledger.breakdownAria')}>
      {byMonth.length > 1 ? (
        <div className="ledger-breakdown__panel">
          <h3 className="ledger-breakdown__title">{t('admin.ledger.byMonthTitle')}</h3>
          <table className="ledger-breakdown__table">
            <thead>
              <tr>
                <th scope="col">{t('admin.ledger.byMonthColumn')}</th>
                <th scope="col" className="ledger-breakdown__num">
                  {t('admin.ledger.income')}
                </th>
                <th scope="col" className="ledger-breakdown__num">
                  {t('admin.ledger.expense')}
                </th>
                <th scope="col" className="ledger-breakdown__num">
                  {t('admin.ledger.result')}
                </th>
              </tr>
            </thead>
            <tbody>
              {byMonth.map((row) => (
                <tr key={row.month}>
                  <th scope="row">{monthLabel(row.month, locale)}</th>
                  <td className="ledger-breakdown__num">{money(row.income, locale)}</td>
                  <td className="ledger-breakdown__num">{money(row.expense, locale)}</td>
                  <ResultCell value={row.balance} locale={locale} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {byEvent.length > 0 ? (
        <div className="ledger-breakdown__panel">
          <h3 className="ledger-breakdown__title">{t('admin.ledger.byEventTitle')}</h3>
          <table className="ledger-breakdown__table">
            <thead>
              <tr>
                <th scope="col">{t('admin.ledger.byEventColumn')}</th>
                <th scope="col" className="ledger-breakdown__num">
                  {t('admin.ledger.income')}
                </th>
                <th scope="col" className="ledger-breakdown__num">
                  {t('admin.ledger.expense')}
                </th>
                <th scope="col" className="ledger-breakdown__num">
                  {t('admin.ledger.result')}
                </th>
              </tr>
            </thead>
            <tbody>
              {byEvent.map((row) => (
                <tr key={row.eventId ?? 'none'}>
                  <th scope="row">
                    {row.eventId && onOpenEvent ? (
                      <button
                        type="button"
                        className="ledger-breakdown__link"
                        onClick={() => onOpenEvent(row)}
                      >
                        {row.title || t('admin.ledger.eventUntitled')}
                      </button>
                    ) : row.eventId ? (
                      row.title || t('admin.ledger.eventUntitled')
                    ) : (
                      <span className="ledger-breakdown__muted">{t('admin.ledger.noEvent')}</span>
                    )}
                  </th>
                  <td className="ledger-breakdown__num">{money(row.income, locale)}</td>
                  <td className="ledger-breakdown__num">{money(row.expense, locale)}</td>
                  <ResultCell value={row.balance} locale={locale} />
                </tr>
              ))}
            </tbody>
          </table>
          <p className="ledger-breakdown__note">{t('admin.ledger.byEventNote')}</p>
        </div>
      ) : null}
    </section>
  )
}
