import { useCallback, useEffect, useMemo, useState } from 'react'
import { ExternalLink, RefreshCw, Search, ShoppingBag, X } from 'lucide-react'
import AdminIconButton from '../../components/admin/AdminIconButton.jsx'
import Button from '../../components/ui/Button.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { money } from '../../lib/format.js'
import {
  approveShopOrder,
  cancelShopOrder,
  fetchAdminShopOrders,
  fetchShopOrderProofUrl,
  fulfillShopOrder,
  resolveShopOrderRefund,
} from '../../services/shopService.js'
import { filterShopOrders, summarizeShopOrders } from '../../../shared/shopOrdersSummary.js'
import '../../styles/pages/admin-shop-orders.css'

const FILTERS = ['all', 'pendiente', 'aprobado', 'cancelado', 'vencido']

function formatDateTime(value, locale) {
  const date = new Date(value)
  if (!value || Number.isNaN(date.getTime())) return ''
  return date.toLocaleString(locale === 'en' ? 'en-US' : 'es-AR', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Un solo estado visible: el más específico (entregado > pagado > pendiente…). */
const displayStatus = (order) => (order.fulfilledAt ? 'entregado' : order.status)

function OrderRow({ canEdit, locale, onChanged, order, t }) {
  const k = 'admin.shop.orders'
  const [confirming, setConfirming] = useState(null) // approve | cancel
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const status = displayStatus(order)
  const pending = order.status === 'pendiente'
  const canApprove =
    canEdit && order.paymentMethod !== 'mercado_pago' && (pending || order.status !== 'aprobado')
  const canCancel =
    canEdit &&
    !order.fulfilledAt &&
    (order.status === 'pendiente' ||
      (order.status === 'aprobado' && order.paymentMethod !== 'mercado_pago'))

  async function run(action) {
    setBusy(true)
    setError('')
    try {
      onChanged(await action())
      setConfirming(null)
      setReason('')
    } catch (actionError) {
      setError(actionError?.message || t(`${k}.actionError`))
    } finally {
      setBusy(false)
    }
  }

  async function openProof() {
    setError('')
    // La pestaña se abre en el mismo toque y recién después recibe el link:
    // un window.open hecho tras esperar la respuesta lo bloquean Safari y los
    // navegadores del teléfono, sin avisar (el botón parecía no hacer nada).
    const tab = window.open('', '_blank')
    try {
      const url = await fetchShopOrderProofUrl(order.id)
      if (tab && !tab.closed) {
        tab.opener = null
        tab.location.replace(url)
      } else {
        window.open(url, '_blank', 'noopener,noreferrer')
      }
    } catch (proofError) {
      tab?.close()
      setError(proofError?.message || t(`${k}.proofError`))
    }
  }

  return (
    <li className="admin-shop-order" data-status={status}>
      <div className="admin-shop-order__identity">
        <div className="admin-shop-order__head">
          <strong className="admin-shop-order__ref">{order.reference}</strong>
          <span className="admin-shop-order__status" data-status={status}>
            <span className="admin-shop-order__dot" aria-hidden />
            {t(`${k}.status.${status}`)}
          </span>
        </div>
        <p className="admin-shop-order__meta admin-shop-order__meta--muted">
          {t(`${k}.method.${order.paymentMethod}`)} · {t(`${k}.created`)}{' '}
          {formatDateTime(order.createdAt, locale)}
          {order.paymentPending && pending ? ` · ${t(`${k}.processing`)}` : ''}
        </p>
      </div>

      <div className="admin-shop-order__buyer">
        <p className="admin-shop-order__meta">
          {order.buyerName} · {order.buyerEmail}
          {order.buyerPhone ? ` · ${order.buyerPhone}` : ''}
        </p>
        {order.buyerNote ? (
          <p className="admin-shop-order__note">
            {t(`${k}.note`)}: {order.buyerNote}
          </p>
        ) : null}
      </div>

      <ul className="admin-shop-order__items">
        {order.items.map((item) => (
          <li key={`${item.productId ?? item.title}-${item.sizeLabel ?? ''}`}>
            <span className="admin-shop-order__qty">{item.quantity}×</span> {item.title}
            {item.sizeLabel ? <span className="admin-shop-order__size"> · {item.sizeLabel}</span> : ''}
          </li>
        ))}
      </ul>

      <p className="admin-shop-order__total">{money(order.amount, locale)}</p>

      <div className="admin-shop-order__actions">
        {order.paymentMethod === 'bank_transfer' && pending ? (
          order.hasProof ? (
            <button type="button" className="admin-shop-order__proof-pill" onClick={openProof}>
              {t(`${k}.proof`)}
              <ExternalLink size={12} aria-hidden />
            </button>
          ) : (
            <span className="admin-shop-order__muted">{t(`${k}.proofMissing`)}</span>
          )
        ) : null}

        {confirming === 'approve' ? (
          <div className="admin-shop-order__confirm" role="group">
            <p>
              {t(`${k}.approveConfirm`, {
                amount: money(order.amount, locale),
                name: order.buyerName,
              })}
            </p>
            <Button disabled={busy} className="btn--small" onClick={() => run(() => approveShopOrder(order.id))}>
              {t(`${k}.approve`)}
            </Button>
            <button
              type="button"
              className="admin-shop-order__link"
              onClick={() => setConfirming(null)}
            >
              {t(`${k}.keep`)}
            </button>
          </div>
        ) : null}

        {confirming === 'cancel' ? (
          <div className="admin-shop-order__confirm" role="group">
            <label>
              <span className="visually-hidden">{t(`${k}.cancelReason`)}</span>
              <input
                value={reason}
                maxLength={300}
                placeholder={t(`${k}.cancelReason`)}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <Button
              variant="outline"
              className="btn--small"
              disabled={busy}
              onClick={() => run(() => cancelShopOrder(order.id, reason))}
            >
              {t(`${k}.cancelConfirm`)}
            </Button>
            <button
              type="button"
              className="admin-shop-order__link"
              onClick={() => setConfirming(null)}
            >
              {t(`${k}.keep`)}
            </button>
          </div>
        ) : null}

        {!confirming ? (
          <>
            {canApprove && pending ? (
              <Button disabled={busy} className="btn--small" onClick={() => setConfirming('approve')}>
                {t(`${k}.approve`)}
              </Button>
            ) : null}
            {canEdit && order.status === 'aprobado' && !order.fulfilledAt ? (
              <Button
                disabled={busy}
                className="btn--small"
                onClick={() => run(() => fulfillShopOrder(order.id))}
              >
                {t(`${k}.fulfill`)}
              </Button>
            ) : null}
            {canApprove && !pending && order.status !== 'aprobado' ? (
              <button
                type="button"
                className="admin-shop-order__link"
                onClick={() => setConfirming('approve')}
              >
                {t(`${k}.approve`)}
              </button>
            ) : null}
            {canCancel ? (
              <button
                type="button"
                className="admin-shop-order__link"
                onClick={() => setConfirming('cancel')}
              >
                {t(`${k}.cancel`)}
              </button>
            ) : null}
            {order.status === 'aprobado' &&
            order.paymentMethod === 'mercado_pago' &&
            !order.fulfilledAt ? (
              <span className="admin-shop-order__muted">{t(`${k}.mpCancelHint`)}</span>
            ) : null}
          </>
        ) : null}
      </div>

      {order.needsRefund ? (
        <p className="admin-shop-order__alert" role="alert">
          {t(`${k}.needsRefund`)}
          {canEdit ? (
            <button
              type="button"
              className="admin-shop-order__link"
              disabled={busy}
              onClick={() => run(() => resolveShopOrderRefund(order.id))}
            >
              {t(`${k}.resolveRefund`)}
            </button>
          ) : null}
        </p>
      ) : null}
      {error ? (
        <p className="admin-shop-order__alert" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  )
}

function OrdersEmpty({ actionLabel, lead, onAction, title }) {
  return (
    <div className="admin-shop-orders__empty">
      <span className="admin-shop-orders__empty-icon" aria-hidden="true">
        <ShoppingBag size={20} strokeWidth={1.6} />
      </span>
      <p className="admin-shop-orders__empty-title">{title}</p>
      <p className="admin-shop-orders__empty-lead">{lead}</p>
      {actionLabel && onAction ? (
        <Button type="button" variant="ghost" className="btn--small" onClick={onAction}>
          {actionLabel}
        </Button>
      ) : null}
    </div>
  )
}

/** Cola de pedidos de la tienda: acreditar transferencias y efectivo, entregar y cancelar. */
export default function ShopOrdersPanel({ canEdit }) {
  const { locale, t } = useI18n()
  const k = 'admin.shop.orders'
  const [orders, setOrders] = useState([])
  const [state, setState] = useState('loading') // loading | ready | error
  const [refreshing, setRefreshing] = useState(false)
  const [filter, setFilter] = useState('pendiente')
  const [query, setQuery] = useState('')

  const load = useCallback(async ({ silent = false } = {}) => {
    if (silent) setRefreshing(true)
    try {
      setOrders(await fetchAdminShopOrders())
      setState('ready')
    } catch {
      setState((current) => (current === 'ready' ? current : 'error'))
    } finally {
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
  }, [load])

  const summary = useMemo(() => summarizeShopOrders(orders), [orders])
  const visible = useMemo(
    () => filterShopOrders(orders, { status: filter, query }),
    [filter, orders, query],
  )

  const replaceOrder = useCallback((next) => {
    if (!next?.id) return
    setOrders((current) => current.map((order) => (order.id === next.id ? next : order)))
  }, [])

  if (state === 'loading') {
    return (
      <div className="admin-shop-orders__loading" role="status">
        <span className="plu-spinner" aria-hidden="true" />
        <p>{t(`${k}.loading`)}</p>
      </div>
    )
  }
  if (state === 'error') {
    return (
      <div className="admin-shop__state admin-shop__state--error" role="alert">
        <p>{t(`${k}.loadError`)}</p>
        <Button variant="outline" className="btn--small" onClick={() => void load()}>
          {t(`${k}.retry`)}
        </Button>
      </div>
    )
  }

  const trimmedQuery = query.trim()

  return (
    <div className="admin-shop-orders">
      <div className="admin-shop-orders__intro">
        <p className="admin-shop-orders__subtitle">{t(`${k}.subtitle`)}</p>
        <div className="admin-shop-orders__intro-meta">
          <p className="admin-shop__pulse" aria-live="polite">
            {t(`${k}.pendingCount`, { count: summary.counts.pendiente })}
          </p>
          <AdminIconButton
            className={refreshing ? 'is-spinning' : ''}
            disabled={refreshing}
            icon={RefreshCw}
            label={refreshing ? t(`${k}.refreshing`) : t(`${k}.refresh`)}
            onClick={() => void load({ silent: true })}
            variant="ghost"
          />
        </div>
      </div>

      <div className="admin-shop-orders__kpis" role="group" aria-label={t(`${k}.kpiAria`)}>
        <button
          type="button"
          className={`admin-shop-orders__kpi${filter === 'all' ? ' is-selected' : ''}`}
          onClick={() => setFilter('all')}
        >
          <span className="admin-shop-orders__kpi-label">{t(`${k}.kpiTotal`)}</span>
          <strong className="admin-shop-orders__kpi-value">{summary.total}</strong>
        </button>
        <button
          type="button"
          className={`admin-shop-orders__kpi${filter === 'pendiente' ? ' is-selected' : ''}${
            summary.counts.pendiente > 0 ? ' has-attention' : ''
          }`}
          onClick={() => setFilter('pendiente')}
        >
          <span className="admin-shop-orders__kpi-label">{t(`${k}.kpiPending`)}</span>
          <strong className="admin-shop-orders__kpi-value">{summary.counts.pendiente}</strong>
        </button>
        <div className="admin-shop-orders__kpi admin-shop-orders__kpi--static">
          <span className="admin-shop-orders__kpi-label">{t(`${k}.kpiCollected`)}</span>
          <strong className="admin-shop-orders__kpi-value">
            {money(summary.collectedAmount, locale)}
          </strong>
        </div>
        <button
          type="button"
          className={`admin-shop-orders__kpi${filter === 'aprobado' ? ' is-selected' : ''}`}
          onClick={() => setFilter('aprobado')}
        >
          <span className="admin-shop-orders__kpi-label">{t(`${k}.kpiToFulfill`)}</span>
          <strong className="admin-shop-orders__kpi-value">{summary.pendingFulfillment}</strong>
        </button>
      </div>

      <div className="admin-shop-orders__bar">
        <div
          className="admin-shop-orders__tabs"
          role="group"
          aria-label={t(`${k}.filterAria`)}
        >
          {FILTERS.map((value) => {
            const label = value === 'all' ? t(`${k}.filterAll`) : t(`${k}.status.${value}`)
            const count = summary.counts[value] ?? 0
            return (
              <button
                key={value}
                type="button"
                className={`admin-shop-orders__tab${filter === value ? ' is-active' : ''}`}
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
              >
                {label}
                <span className="admin-shop-orders__tab-count" aria-hidden="true">
                  {count}
                </span>
              </button>
            )
          })}
        </div>

        <label className="admin-shop-orders__search">
          <Search size={15} aria-hidden />
          <span className="visually-hidden">{t(`${k}.searchLabel`)}</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t(`${k}.searchPlaceholder`)}
          />
          {trimmedQuery ? (
            <button
              type="button"
              className="admin-shop-orders__search-clear"
              aria-label={t(`${k}.clearSearch`)}
              onClick={() => setQuery('')}
            >
              <X size={14} aria-hidden />
            </button>
          ) : null}
        </label>
      </div>

      {orders.length === 0 ? (
        <OrdersEmpty title={t(`${k}.empty`)} lead={t(`${k}.emptyLead`)} />
      ) : visible.length === 0 ? (
        trimmedQuery ? (
          <OrdersEmpty
            title={t(`${k}.emptySearch`)}
            lead={t(`${k}.emptyLead`)}
            actionLabel={t(`${k}.clearSearch`)}
            onAction={() => setQuery('')}
          />
        ) : (
          <OrdersEmpty
            title={t(`${k}.emptyFilter`)}
            lead={t(`${k}.emptyFilterHasOrders`, { total: orders.length })}
            actionLabel={filter !== 'all' ? t(`${k}.showAll`) : null}
            onAction={filter !== 'all' ? () => setFilter('all') : null}
          />
        )
      ) : (
        <div className="admin-shop-orders__surface">
          <div className="admin-shop-orders__head" aria-hidden="true">
            <span>{t(`${k}.colOrder`)}</span>
            <span>{t(`${k}.colBuyer`)}</span>
            <span>{t(`${k}.colItems`)}</span>
            <span className="is-num">{t(`${k}.colTotal`)}</span>
            <span className="is-end">{t(`${k}.colActions`)}</span>
          </div>
          <ul className="admin-shop-orders__list">
            {visible.map((order) => (
              <OrderRow
                key={order.id}
                canEdit={canEdit}
                locale={locale}
                order={order}
                t={t}
                onChanged={replaceOrder}
              />
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
