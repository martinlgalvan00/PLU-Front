import { AlertTriangle, Copy } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatShortStamp, money } from '../../lib/format.js'
import { formatRejectionActor } from '../../lib/paymentAudit.js'

function duplicateOwner(duplicate, t) {
  if (duplicate.source === 'ticket') return t('admin.paymentReview.duplicateTicket')
  if (duplicate.source === 'shop') return t('admin.paymentReview.duplicateShop')
  if (duplicate.sameAthlete) return t('admin.paymentReview.duplicateSameAthlete')
  return duplicate.athleteName || '—'
}

function hasAccount(account) {
  return Boolean(account && (account.alias || account.cbu || account.holder))
}

/**
 * Lo que Finanzas compara contra el comprobante antes de decidir: si el mismo
 * archivo ya apareció en otra orden, lo que la orden espera (monto, cuenta,
 * fechas) y cómo le fue a la persona con transferencias anteriores. Solo
 * muestra: las decisiones siguen en el diálogo y las guardas, en la base.
 *
 * `state` es `{ status: 'loading' | 'ready' | 'error', data, error }`.
 */
export default function PaymentReviewInsights({ state, cash = false }) {
  const { locale, t } = useI18n()

  if (!state || state.status === 'loading') {
    return (
      <section className="payment-review" aria-busy="true" aria-label={t('admin.paymentReview.title')}>
        <p className="payment-review__status" role="status">
          <span className="plu-spinner plu-spinner--sm" aria-hidden="true" />
          {t('admin.paymentReview.loading')}
        </p>
      </section>
    )
  }

  if (state.status === 'error') {
    return (
      <section className="payment-review" aria-label={t('admin.paymentReview.title')}>
        <p className="payment-review__status" role="status">
          {state.error || t('admin.paymentReview.loadError')}
        </p>
      </section>
    )
  }

  const { order, event, duplicates = [], history, account } = state.data ?? {}
  const counts = history?.counts ?? {}
  const recent = Array.isArray(history?.recent) ? history.recent : []
  const flaggedDuplicates = duplicates.filter((duplicate) => duplicate.flagged).length
  const previous =
    (counts.approved ?? 0) + (counts.rejected ?? 0) + (counts.cancelled ?? 0) + (counts.open ?? 0)
  const riskyHistory = (counts.flagged ?? 0) > 0 || (counts.revoked ?? 0) > 0

  return (
    <section className="payment-review" aria-label={t('admin.paymentReview.title')}>
      {duplicates.length > 0 ? (
        <div className="payment-review__alert" role="alert">
          <Copy size={16} aria-hidden />
          <div>
            <strong>
              {duplicates.length === 1
                ? t('admin.paymentReview.duplicateTitleOne')
                : t('admin.paymentReview.duplicateTitleMany', { count: duplicates.length })}
            </strong>
            {flaggedDuplicates > 0 ? <p>{t('admin.paymentReview.duplicateFlagged')}</p> : null}
            <ul className="payment-review__list">
              {duplicates.map((duplicate) => (
                <li key={`${duplicate.source}-${duplicate.orderId}`}>
                  <span>{duplicateOwner(duplicate, t)}</span>
                  <span className="payment-review__muted">
                    {[
                      duplicate.status ? t(`status.${duplicate.status}`) : null,
                      duplicate.flagged ? t('admin.paymentReview.flaggedShort') : null,
                      formatShortStamp(duplicate.uploadedAt, locale),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      {order?.proofFlaggedAt ? (
        <p className="payment-review__alert" role="note">
          <AlertTriangle size={16} aria-hidden />
          <span>
            {t('admin.paymentReview.orderFlagged', {
              actor: formatRejectionActor(order.proofFlaggedBy, t),
              date: formatShortStamp(order.proofFlaggedAt, locale),
            })}
            {order.proofFlagReason ? ` ${order.proofFlagReason}` : ''}
          </span>
        </p>
      ) : null}
      {order?.approvalRevokedAt ? (
        <p className="payment-review__alert" role="note">
          <AlertTriangle size={16} aria-hidden />
          <span>
            {t('admin.paymentReview.orderRevoked', {
              actor: formatRejectionActor(order.approvalRevokedBy, t),
              date: formatShortStamp(order.approvalRevokedAt, locale),
            })}
            {order.approvalRevokeReason ? ` ${order.approvalRevokeReason}` : ''}
          </span>
        </p>
      ) : null}

      <h3 className="payment-review__heading">{t('admin.paymentReview.expectedTitle')}</h3>
      <dl className="payment-review__facts">
        {order ? (
          <div>
            <dt>{t('admin.paymentReview.expectedAmount')}</dt>
            <dd className="payment-review__strong">{money(order.amount, locale, order.currency)}</dd>
          </div>
        ) : null}
        {event?.title ? (
          <div>
            <dt>{t('admin.paymentReview.event')}</dt>
            <dd>{event.title}</dd>
          </div>
        ) : null}
        {cash ? null : (
          <div className="payment-review__wide">
            <dt>{t('admin.paymentReview.account')}</dt>
            <dd>
              {hasAccount(account) ? (
                <>
                  {account.alias ? <span className="payment-review__mono">{account.alias}</span> : null}
                  {account.cbu ? <span className="payment-review__mono">{account.cbu}</span> : null}
                  {account.holder ? <span>{account.holder}</span> : null}
                  <span className="payment-review__muted">{t('admin.paymentReview.accountNote')}</span>
                </>
              ) : (
                t('admin.paymentReview.accountMissing')
              )}
            </dd>
          </div>
        )}
        {order?.createdAt ? (
          <div>
            <dt>{t('admin.paymentReview.createdAt')}</dt>
            <dd>{formatShortStamp(order.createdAt, locale)}</dd>
          </div>
        ) : null}
        {order?.declaredAt ? (
          <div>
            <dt>{t('admin.paymentReview.declaredAt')}</dt>
            <dd>{formatShortStamp(order.declaredAt, locale)}</dd>
          </div>
        ) : order?.expiresAt ? (
          <div>
            <dt>{t('admin.paymentReview.expiresAt')}</dt>
            <dd>{formatShortStamp(order.expiresAt, locale)}</dd>
          </div>
        ) : null}
      </dl>

      <h3 className="payment-review__heading">{t('admin.paymentReview.historyTitle')}</h3>
      {previous === 0 ? (
        <p className="payment-review__muted">{t('admin.paymentReview.historyFirst')}</p>
      ) : (
        <p className="payment-review__counts">
          {t('admin.paymentReview.historyCounts', {
            approved: counts.approved ?? 0,
            rejected: counts.rejected ?? 0,
            cancelled: counts.cancelled ?? 0,
          })}
        </p>
      )}
      {riskyHistory ? (
        <p className="payment-review__alert payment-review__alert--warning" role="note">
          <AlertTriangle size={16} aria-hidden />
          <span>
            {[
              counts.flagged === 1
                ? t('admin.paymentReview.historyFlaggedOne')
                : counts.flagged > 1
                  ? t('admin.paymentReview.historyFlaggedMany', { count: counts.flagged })
                  : null,
              counts.revoked === 1
                ? t('admin.paymentReview.historyRevokedOne')
                : counts.revoked > 1
                  ? t('admin.paymentReview.historyRevokedMany', { count: counts.revoked })
                  : null,
            ]
              .filter(Boolean)
              .join(' ')}
          </span>
        </p>
      ) : null}
      {recent.length > 0 ? (
        <details className="payment-review__recent">
          <summary>{t('admin.paymentReview.recentToggle', { count: recent.length })}</summary>
          <ul className="payment-review__list">
            {recent.map((entry) => (
              <li key={entry.id}>
                <span>
                  {t(`status.${entry.status}`)} · {money(entry.amount, locale)}
                  {entry.flagged ? ` · ${t('admin.paymentReview.flaggedShort')}` : ''}
                  {entry.revoked ? ` · ${t('admin.paymentReview.revokedShort')}` : ''}
                </span>
                <span className="payment-review__muted">
                  {[formatShortStamp(entry.createdAt, locale), entry.reason].filter(Boolean).join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  )
}
