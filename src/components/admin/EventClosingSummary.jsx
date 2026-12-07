import { useEffect, useState } from 'react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { money } from '../../lib/format.js'
import { fetchEventClosing } from '../../services/financeService.js'

const BASE_CURRENCY = 'ARS'

function statusLabel(t, status) {
  const key = `status.${status}`
  const label = t(key)
  return label && label !== key ? label : status
}

function sortedEntries(counts = {}) {
  return Object.entries(counts).sort((a, b) => b[1] - a[1])
}

function orderedCurrencies(money = {}) {
  return Object.keys(money).sort((a, b) =>
    a === BASE_CURRENCY ? -1 : b === BASE_CURRENCY ? 1 : a.localeCompare(b),
  )
}

/**
 * Cierre de un evento en una sola lectura: participación (inscripciones y
 * entradas por estado), lo que entró, lo que salió y el resultado, separado
 * por moneda. Lo usan el libro de caja y la consola del evento.
 */
export default function EventClosingSummary({ eventId, headingLevel = 3 }) {
  const { locale, t } = useI18n()
  const [state, setState] = useState({ status: 'loading' })
  const Heading = `h${headingLevel}`

  useEffect(() => {
    if (!eventId) return undefined
    let cancelled = false
    setState({ status: 'loading' })
    fetchEventClosing(eventId)
      .then((data) => {
        if (!cancelled) setState({ status: 'ready', data })
      })
      .catch((error) => {
        if (!cancelled) setState({ status: 'error', error: error?.message ?? '' })
      })
    return () => {
      cancelled = true
    }
  }, [eventId])

  if (state.status === 'loading') {
    return (
      <p className="event-closing__status" role="status">
        <span className="plu-spinner plu-spinner--sm" aria-hidden="true" />
        {t('admin.eventClosing.loading')}
      </p>
    )
  }
  if (state.status === 'error') {
    return (
      <p className="form-submit-error" role="alert">
        {state.error || t('admin.eventClosing.loadError')}
      </p>
    )
  }

  const { registrations, tickets, money: byCurrency = {}, expensesByCategory = [], combos } = state.data
  const currencies = orderedCurrencies(byCurrency)

  return (
    <div className="event-closing">
      <section className="event-closing__block" aria-labelledby={`${eventId}-closing-people`}>
        <Heading id={`${eventId}-closing-people`} className="event-closing__heading">
          {t('admin.eventClosing.participation')}
        </Heading>
        <div className="event-closing__counts">
          <dl>
            <div className="event-closing__headline">
              <dt>{t('admin.eventClosing.registrations')}</dt>
              <dd className="event-closing__figure">{registrations.total}</dd>
            </div>
            {sortedEntries(registrations.byStatus).map(([status, count]) => (
              <div key={status} className="event-closing__line">
                <dt>{statusLabel(t, status)}</dt>
                <dd>{count}</dd>
              </div>
            ))}
          </dl>
          <dl>
            <div className="event-closing__headline">
              <dt>{t('admin.eventClosing.tickets')}</dt>
              <dd className="event-closing__figure">{tickets.total}</dd>
            </div>
            {sortedEntries(tickets.byStatus).map(([status, count]) => (
              <div key={status} className="event-closing__line">
                <dt>{statusLabel(t, status)}</dt>
                <dd>{count}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {currencies.length === 0 ? (
        <p className="event-closing__muted">{t('admin.eventClosing.noMoney')}</p>
      ) : (
        currencies.map((currency) => {
          const value = byCurrency[currency]
          const fmt = (amount) => money(amount, locale, currency)
          return (
            <section
              key={currency}
              className="event-closing__block"
              aria-labelledby={`${eventId}-closing-${currency}`}
            >
              <Heading id={`${eventId}-closing-${currency}`} className="event-closing__heading">
                {currencies.length > 1
                  ? t('admin.eventClosing.moneyIn', { currency })
                  : t('admin.eventClosing.money')}
              </Heading>
              <dl className="event-closing__ledger">
                <div className="event-closing__line">
                  <dt>{t('admin.eventClosing.registrationIncome')}</dt>
                  <dd>{fmt(value.registrations)}</dd>
                </div>
                <div className="event-closing__line">
                  <dt>{t('admin.eventClosing.ticketIncome')}</dt>
                  <dd>{fmt(value.tickets)}</dd>
                </div>
                {value.manualIncome ? (
                  <div className="event-closing__line">
                    <dt>{t('admin.eventClosing.manualIncome')}</dt>
                    <dd>{fmt(value.manualIncome)}</dd>
                  </div>
                ) : null}
                <div className="event-closing__line event-closing__line--total">
                  <dt>{t('admin.eventClosing.income')}</dt>
                  <dd>{fmt(value.income)}</dd>
                </div>
                {value.refunds ? (
                  <div className="event-closing__line">
                    <dt>{t('admin.eventClosing.refunds')}</dt>
                    <dd>− {fmt(value.refunds)}</dd>
                  </div>
                ) : null}
                <div className="event-closing__line">
                  <dt>{t('admin.eventClosing.expenses')}</dt>
                  <dd>− {fmt(value.expenses)}</dd>
                </div>
                <div
                  className={`event-closing__line event-closing__line--result${
                    value.result < 0 ? ' is-negative' : ''
                  }`}
                >
                  <dt>{t('admin.eventClosing.result')}</dt>
                  <dd>{fmt(value.result)}</dd>
                </div>
              </dl>
            </section>
          )
        })
      )}

      {expensesByCategory.length > 0 ? (
        <section className="event-closing__block" aria-labelledby={`${eventId}-closing-expenses`}>
          <Heading id={`${eventId}-closing-expenses`} className="event-closing__heading">
            {t('admin.eventClosing.expensesByCategory')}
          </Heading>
          <dl className="event-closing__ledger">
            {expensesByCategory.map((item) => (
              <div key={`${item.currency}-${item.category}`} className="event-closing__line">
                <dt>
                  {item.category}
                  <span className="event-closing__muted"> · {item.count}</span>
                </dt>
                <dd>{money(item.amount, locale, item.currency)}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      <p className="event-closing__note">
        {combos > 0
          ? t(
              combos === 1 ? 'admin.eventClosing.noteCombosOne' : 'admin.eventClosing.noteCombosMany',
              { count: combos },
            )
          : t('admin.eventClosing.note')}
      </p>
    </div>
  )
}
