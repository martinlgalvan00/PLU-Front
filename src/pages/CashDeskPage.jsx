import '../styles/pages/cash-desk.css'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { AlertCircle, Check, Eye, EyeOff, LogOut, MailWarning, RefreshCw, Search, X } from 'lucide-react'
import Button from '../components/ui/Button.jsx'
import { useI18n } from '../i18n/I18nProvider.jsx'
import EmailFixHint from '../components/ui/EmailFixHint.jsx'
import {
  CASH_DESK_MIN_OVERRIDE_REASON,
  canUseCashDesk,
  cashDeskActions,
  cashDeskFilters,
  normalizeCashDeskQuery,
  replaceCashDeskOrder,
} from '../services/cashDesk.js'
import {
  approveTicketOrder,
  changeTicketOrderBuyerEmail,
  getTicketPaymentProofUrl,
  listTicketOrders,
  resendTicketOrder,
} from '../services/ticketApi.js'

const SEARCH_DEBOUNCE_MS = 300
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/**
 * Caja del evento (12/12): Finanzas confirma pagos desde el teléfono, en
 * `/evento/:slug/caja`. Una búsqueda (mail, DNI, nombre o código) y una lista;
 * sin texto, el efectivo que falta cobrar. Cada compra ofrece solo lo que su
 * estado permite: acreditar (el mail con el QR sale solo), reenviar las
 * entradas o corregir el mail. El servidor vuelve a decidir cada acción.
 */
export default function CashDeskPage({
  eventSlug,
  events = [],
  session,
  sessionPending = false,
  onLogin,
  onLogout,
}) {
  const { t, locale } = useI18n()
  const event = useMemo(
    () => events.find((item) => item?.slug === eventSlug) ?? null,
    [events, eventSlug],
  )
  const formatAmount = useMemo(() => {
    const formatters = new Map()
    return (amount, currency = 'ARS') => {
      if (amount == null) return ''
      if (!formatters.has(currency)) {
        formatters.set(
          currency,
          new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-AR', {
            style: 'currency',
            currency,
            maximumFractionDigits: 0,
          }),
        )
      }
      return formatters.get(currency).format(amount)
    }
  }, [locale])

  if (!session) {
    if (sessionPending) {
      return (
        <div className="cash-desk cash-desk--center" aria-busy="true">
          <p className="cash-desk__muted">{t('admin.cashDesk.loading')}</p>
        </div>
      )
    }
    return <CashDeskLogin event={event} onLogin={onLogin} t={t} />
  }

  if (!canUseCashDesk(session)) {
    return (
      <div className="cash-desk cash-desk--center">
        <section className="cash-desk__notice" aria-labelledby="cash-desk-forbidden">
          <AlertCircle aria-hidden="true" size={22} />
          <h1 id="cash-desk-forbidden">{t('admin.cashDesk.forbidden.title')}</h1>
          <p>{t('admin.cashDesk.forbidden.body')}</p>
          <Button variant="outline" onClick={onLogout}>
            {t('admin.cashDesk.forbidden.switchAccount')}
          </Button>
        </section>
      </div>
    )
  }

  return (
    <CashDeskWorkspace
      event={event}
      eventSlug={eventSlug}
      formatAmount={formatAmount}
      onLogout={onLogout}
      session={session}
      t={t}
    />
  )
}

function CashDeskLogin({ event, onLogin, t }) {
  const emailId = useId()
  const passwordId = useId()
  const errorId = useId()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(formEvent) {
    formEvent.preventDefault()
    if (busy) return
    const normalizedEmail = email.trim().toLowerCase()
    if (!normalizedEmail || !password) {
      setError(t('admin.cashDesk.login.errorRequired'))
      return
    }
    setBusy(true)
    setError('')
    try {
      await onLogin({ email: normalizedEmail, password })
    } catch {
      setError(t('admin.cashDesk.login.errorInvalid'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="cash-desk cash-desk--center">
      <form className="cash-desk__login" onSubmit={handleSubmit} noValidate>
        <p className="cash-desk__eyebrow">{t('admin.cashDesk.eyebrow')}</p>
        <h1>{t('admin.cashDesk.login.title')}</h1>
        <p className="cash-desk__muted">
          {event?.title ? `${event.title} · ` : ''}
          {t('admin.cashDesk.login.lead')}
        </p>
        <label className="cash-desk__field" htmlFor={emailId}>
          <span>{t('admin.cashDesk.login.email')}</span>
          <input
            id={emailId}
            type="email"
            autoComplete="username"
            inputMode="email"
            value={email}
            onChange={(changeEvent) => setEmail(changeEvent.target.value)}
            aria-describedby={error ? errorId : undefined}
            disabled={busy}
          />
        </label>
        <label className="cash-desk__field" htmlFor={passwordId}>
          <span>{t('admin.cashDesk.login.password')}</span>
          <span className="cash-desk__password">
            <input
              id={passwordId}
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(changeEvent) => setPassword(changeEvent.target.value)}
              aria-describedby={error ? errorId : undefined}
              disabled={busy}
            />
            <button
              type="button"
              className="cash-desk__icon-button"
              aria-label={t(
                showPassword
                  ? 'admin.cashDesk.login.hidePassword'
                  : 'admin.cashDesk.login.showPassword',
              )}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((current) => !current)}
            >
              {showPassword ? (
                <EyeOff aria-hidden="true" size={18} />
              ) : (
                <Eye aria-hidden="true" size={18} />
              )}
            </button>
          </span>
        </label>
        {error ? (
          <p id={errorId} className="cash-desk__error" role="alert">
            {error}
          </p>
        ) : null}
        <Button type="submit" className="btn--block" disabled={busy}>
          {busy ? t('admin.cashDesk.login.submitting') : t('admin.cashDesk.login.submit')}
        </Button>
      </form>
    </div>
  )
}

function CashDeskWorkspace({ event, eventSlug, formatAmount, onLogout, session, t }) {
  const searchId = useId()
  const hintId = useId()
  const listTitleId = useId()
  const [rawQuery, setRawQuery] = useState('')
  const [query, setQuery] = useState('')
  const [orders, setOrders] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const requestRef = useRef(0)

  useEffect(() => {
    const next = normalizeCashDeskQuery(rawQuery)
    if (next === query) return undefined
    const timer = window.setTimeout(() => setQuery(next), next ? SEARCH_DEBOUNCE_MS : 0)
    return () => window.clearTimeout(timer)
  }, [rawQuery, query])

  const filters = useMemo(() => cashDeskFilters(eventSlug, query), [eventSlug, query])

  useEffect(() => {
    if (!filters) {
      setOrders([])
      setLoading(false)
      setLoadError(false)
      return
    }
    const request = requestRef.current + 1
    requestRef.current = request
    setLoading(true)
    setLoadError(false)
    listTicketOrders(filters)
      .then((result) => {
        if (requestRef.current !== request) return
        setOrders(result.orders)
      })
      .catch(() => {
        if (requestRef.current !== request) return
        setLoadError(true)
      })
      .finally(() => {
        if (requestRef.current === request) setLoading(false)
      })
  }, [filters, reloadKey])

  const patchOrder = (orderId, patch) =>
    setOrders((current) => replaceCashDeskOrder(current, orderId, patch))
  const searching = Boolean(query)
  const title = searching
    ? t('admin.cashDesk.list.resultsTitle')
    : t('admin.cashDesk.list.cashTitle')

  return (
    <div className="cash-desk">
      <header className="cash-desk__bar">
        <div className="cash-desk__bar-text">
          <p className="cash-desk__eyebrow">{t('admin.cashDesk.eyebrow')}</p>
          <p className="cash-desk__event">
            {event?.title ?? orders.find((order) => order.eventTitle)?.eventTitle ?? eventSlug}
          </p>
        </div>
        <span className="cash-desk__who">{session.name ?? session.email}</span>
        <Button variant="ghost" className="cash-desk__exit" onClick={onLogout}>
          <LogOut aria-hidden="true" size={16} />
          {t('admin.cashDesk.exit')}
        </Button>
      </header>

      <main className="cash-desk__main">
        <form
          className="cash-desk__search"
          role="search"
          onSubmit={(formEvent) => formEvent.preventDefault()}
        >
          <label htmlFor={searchId}>{t('admin.cashDesk.search.label')}</label>
          <span className="cash-desk__search-input">
            <Search aria-hidden="true" size={18} />
            <input
              id={searchId}
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              spellCheck={false}
              placeholder={t('admin.cashDesk.search.placeholder')}
              value={rawQuery}
              onChange={(changeEvent) => setRawQuery(changeEvent.target.value)}
              aria-describedby={hintId}
            />
            {rawQuery ? (
              <button
                type="button"
                className="cash-desk__icon-button"
                aria-label={t('admin.cashDesk.search.clear')}
                onClick={() => setRawQuery('')}
              >
                <X aria-hidden="true" size={18} />
              </button>
            ) : null}
          </span>
          <p id={hintId} className="cash-desk__muted">
            {t('admin.cashDesk.search.hint')}
          </p>
        </form>

        <section className="cash-desk__results" aria-labelledby={listTitleId} aria-busy={loading}>
          <div className="cash-desk__results-head">
            <h1 id={listTitleId}>{title}</h1>
            <Button
              variant="ghost"
              className="cash-desk__refresh"
              onClick={() => setReloadKey((current) => current + 1)}
              disabled={loading || !filters}
            >
              <RefreshCw aria-hidden="true" size={16} />
              {t('admin.cashDesk.list.refresh')}
            </Button>
          </div>
          <p className="cash-desk__muted" aria-live="polite">
            {loading
              ? t('admin.cashDesk.list.loading')
              : filters && !loadError
                ? t('admin.cashDesk.list.count', { count: orders.length })
                : ''}
          </p>

          {loadError ? (
            <div className="cash-desk__error-block" role="alert">
              <p>{t('admin.cashDesk.list.error')}</p>
              <Button variant="outline" onClick={() => setReloadKey((current) => current + 1)}>
                {t('admin.cashDesk.list.retry')}
              </Button>
            </div>
          ) : null}

          {!loading && !loadError && filters && orders.length === 0 ? (
            <p className="cash-desk__empty">
              {searching
                ? t('admin.cashDesk.list.emptySearch', { query })
                : t('admin.cashDesk.list.emptyCash')}
            </p>
          ) : null}

          {orders.length > 0 && !loadError ? (
            <ul className="cash-desk__list">
              {orders.map((order) => (
                <li key={order.orderId}>
                  <CashDeskOrder
                    formatAmount={formatAmount}
                    order={order}
                    onPatch={(patch) => patchOrder(order.orderId, patch)}
                    t={t}
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      </main>
    </div>
  )
}

function errorText(error, t) {
  const message = typeof error?.message === 'string' ? error.message.trim() : ''
  return message || t('admin.cashDesk.errorGeneric')
}

function CashDeskOrder({ formatAmount, order, onPatch, t }) {
  const headingId = useId()
  const reasonId = useId()
  const reasonHintId = useId()
  const emailId = useId()
  // null | 'approve' | 'resend' | 'email'
  const [mode, setMode] = useState(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState(null) // { tone: 'success' | 'error', text }
  const [reason, setReason] = useState('')
  const [email, setEmail] = useState(order.buyerEmail ?? '')
  const [proofOpen, setProofOpen] = useState(false)
  const [proofBroken, setProofBroken] = useState(false)

  const actions = cashDeskActions(order)
  const amount = formatAmount(order.amount, order.currency ?? 'ARS')
  const name = order.buyerName || order.entries?.[0]?.name || order.attendees?.[0]?.name || '—'
  const people = order.entries?.length ? order.entries : (order.attendees ?? [])
  const reference = String(order.reference ?? '')
    .slice(-6)
    .toUpperCase()
  const proofUrl = actions.hasProof ? getTicketPaymentProofUrl(order.orderId) : null

  function openMode(next) {
    setFeedback(null)
    setMode((current) => (current === next ? null : next))
    if (next === 'email') setEmail(order.buyerEmail ?? '')
  }

  async function handleApprove() {
    if (busy) return
    const overrideReason = reason.trim()
    if (actions.needsReason && overrideReason.length < CASH_DESK_MIN_OVERRIDE_REASON) return
    setBusy(true)
    setFeedback(null)
    try {
      const result = await approveTicketOrder(
        order.orderId,
        actions.needsReason ? { overrideReason } : {},
      )
      onPatch({ status: 'aprobado' })
      setMode(null)
      setReason('')
      setFeedback({
        tone: 'success',
        text: result?.duplicate
          ? t('admin.cashDesk.approve.already')
          : order.buyerEmail
            ? t('admin.cashDesk.approve.done', { email: order.buyerEmail })
            : t('admin.cashDesk.approve.doneNoMail'),
      })
    } catch (error) {
      setFeedback({
        tone: 'error',
        text: t('admin.cashDesk.approve.failed', { message: errorText(error, t) }),
      })
    } finally {
      setBusy(false)
    }
  }

  async function handleResend() {
    if (busy) return
    setBusy(true)
    setFeedback(null)
    try {
      const result = await resendTicketOrder(order.orderId)
      if (result?.status === 'sent' || result?.status === 'already') {
        if (result.status === 'sent') onPatch({ mailIssue: null })
        setMode(null)
        setFeedback({
          tone: 'success',
          text: t(
            result.status === 'sent'
              ? 'admin.cashDesk.resend.sent'
              : 'admin.cashDesk.resend.already',
            { email: order.buyerEmail },
          ),
        })
      } else {
        setFeedback({ tone: 'error', text: t('admin.cashDesk.resend.failed') })
      }
    } catch {
      setFeedback({ tone: 'error', text: t('admin.cashDesk.resend.failed') })
    } finally {
      setBusy(false)
    }
  }

  async function handleEmail(formEvent) {
    formEvent.preventDefault()
    if (busy) return
    const next = email.trim().toLowerCase()
    if (!EMAIL_RE.test(next)) {
      setFeedback({ tone: 'error', text: t('admin.cashDesk.email.invalid') })
      return
    }
    if (
      next ===
      String(order.buyerEmail ?? '')
        .trim()
        .toLowerCase()
    ) {
      setFeedback({ tone: 'error', text: t('admin.cashDesk.email.unchanged') })
      return
    }
    setBusy(true)
    setFeedback(null)
    try {
      const result = await changeTicketOrderBuyerEmail(order.orderId, next)
      const saved = result?.email ?? next
      // La casilla nueva ya no arrastra el rebote de la anterior.
      onPatch({ buyerEmail: saved, mailIssue: null })
      setMode(null)
      setFeedback({
        tone: 'success',
        text:
          result?.mail === 'sent'
            ? t('admin.cashDesk.email.savedSent', { email: saved })
            : t('admin.cashDesk.email.saved', { email: saved }),
      })
    } catch (error) {
      setFeedback({
        tone: 'error',
        text: t('admin.cashDesk.email.failed', { message: errorText(error, t) }),
      })
    } finally {
      setBusy(false)
    }
  }

  const reasonTooShort = actions.needsReason && reason.trim().length < CASH_DESK_MIN_OVERRIDE_REASON
  const isCash = actions.channel === 'cash_pitbull'

  return (
    <article
      className={`cash-desk-order cash-desk-order--${order.status}`}
      aria-labelledby={headingId}
    >
      <div className="cash-desk-order__head">
        <h2 id={headingId} className="cash-desk-order__name">
          {name}
        </h2>
        <p className="cash-desk-order__amount">{amount}</p>
      </div>
      <p className="cash-desk-order__meta">
        <span className={`cash-desk-order__status cash-desk-order__status--${order.status}`}>
          {order.status === 'aprobado' ? <Check aria-hidden="true" size={14} /> : null}
          {t(`admin.cashDesk.status.${order.status}`)}
        </span>
        <span>{t(`admin.cashDesk.channel.${actions.channel}`)}</span>
        {reference ? <span>{t('admin.cashDesk.order.reference', { reference })}</span> : null}
      </p>
      <p className="cash-desk-order__email">
        {order.buyerEmail || t('admin.cashDesk.order.noEmail')}
      </p>
      {order.mailIssue ? (
        <p className="cash-desk-order__mail-issue" role="note">
          <MailWarning aria-hidden="true" size={16} />
          <span>
            {t(`admin.ticketOrders.mailIssue.${order.mailIssue.status}`)}.{' '}
            {t('admin.ticketOrders.mailIssue.fix')}
          </span>
        </p>
      ) : null}
      {people.length > 0 ? (
        <ul className="cash-desk-order__people">
          {people.map((person, index) => (
            <li key={`${person.dni || person.name}-${person.typeName ?? ''}-${index}`}>
              <span>{person.name}</span>
              {person.dni ? (
                <span>{t('admin.cashDesk.order.dni', { dni: person.dni })}</span>
              ) : null}
              {person.typeName ? <span>{person.typeName}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}

      {actions.approve && actions.channel === 'bank_transfer' ? (
        proofUrl ? (
          <div className="cash-desk-order__proof">
            <button
              type="button"
              className="cash-desk__link-button"
              aria-expanded={proofOpen}
              onClick={() => setProofOpen((current) => !current)}
            >
              {proofOpen
                ? t('admin.cashDesk.order.proofHide')
                : t('admin.cashDesk.order.proofShow')}
            </button>
            {proofOpen ? (
              <figure>
                {proofBroken ? null : (
                  <img
                    src={proofUrl}
                    alt={t('admin.cashDesk.order.proofAlt', { name })}
                    loading="lazy"
                    onError={() => setProofBroken(true)}
                  />
                )}
                <figcaption>
                  <a href={proofUrl} target="_blank" rel="noopener noreferrer">
                    {t('admin.cashDesk.order.proofOpen')}
                  </a>
                </figcaption>
              </figure>
            ) : null}
          </div>
        ) : (
          <p className="cash-desk__muted">{t('admin.cashDesk.order.proofMissing')}</p>
        )
      ) : null}

      {order.provider === 'mercado_pago' &&
      (order.status === 'pendiente' || order.status === 'creado') ? (
        <p className="cash-desk__muted">{t('admin.cashDesk.order.mpPending')}</p>
      ) : null}

      {mode === 'approve' ? (
        <div className="cash-desk-order__confirm">
          <p className="cash-desk-order__confirm-title">
            {isCash
              ? t('admin.cashDesk.approve.confirmCash', { amount })
              : t('admin.cashDesk.approve.confirmTransfer', { amount })}
          </p>
          <p className="cash-desk__muted">
            {order.buyerEmail
              ? t('admin.cashDesk.approve.confirmMail', { email: order.buyerEmail })
              : t('admin.cashDesk.approve.confirmNoMail')}
          </p>
          {actions.needsReason ? (
            <div className="cash-desk__field">
              <label htmlFor={reasonId}>{t('admin.cashDesk.approve.reasonLabel')}</label>
              <input
                id={reasonId}
                type="text"
                value={reason}
                maxLength={300}
                onChange={(changeEvent) => setReason(changeEvent.target.value)}
                aria-describedby={reasonHintId}
                disabled={busy}
              />
              <small id={reasonHintId} className="cash-desk__muted">
                {t('admin.cashDesk.approve.reasonHint')}
              </small>
            </div>
          ) : null}
          <div className="cash-desk-order__actions">
            <Button onClick={handleApprove} disabled={busy || reasonTooShort}>
              {busy ? t('admin.cashDesk.approve.busy') : t('admin.cashDesk.approve.confirm')}
            </Button>
            <Button variant="ghost" onClick={() => setMode(null)} disabled={busy}>
              {t('admin.cashDesk.approve.cancel')}
            </Button>
          </div>
        </div>
      ) : null}

      {mode === 'resend' ? (
        <div className="cash-desk-order__confirm">
          <p className="cash-desk-order__confirm-title">
            {t('admin.cashDesk.resend.confirm', { email: order.buyerEmail })}
          </p>
          <div className="cash-desk-order__actions">
            <Button onClick={handleResend} disabled={busy}>
              {busy ? t('admin.cashDesk.resend.busy') : t('admin.cashDesk.resend.yes')}
            </Button>
            <Button variant="ghost" onClick={() => setMode(null)} disabled={busy}>
              {t('admin.cashDesk.approve.cancel')}
            </Button>
          </div>
        </div>
      ) : null}

      {mode === 'email' ? (
        <form className="cash-desk-order__confirm" onSubmit={handleEmail} noValidate>
          <label className="cash-desk__field" htmlFor={emailId}>
            <span>{t('admin.cashDesk.email.label')}</span>
            <input
              id={emailId}
              type="email"
              inputMode="email"
              autoComplete="off"
              value={email}
              onChange={(changeEvent) => setEmail(changeEvent.target.value)}
              disabled={busy}
            />
          </label>
          <EmailFixHint value={email} disabled={busy} onAccept={setEmail} />
          <div className="cash-desk-order__actions">
            <Button type="submit" disabled={busy}>
              {busy
                ? t('admin.cashDesk.email.busy')
                : order.status === 'aprobado'
                  ? t('admin.cashDesk.email.saveAndSend')
                  : t('admin.cashDesk.email.save')}
            </Button>
            <Button variant="ghost" onClick={() => setMode(null)} disabled={busy}>
              {t('admin.cashDesk.approve.cancel')}
            </Button>
          </div>
        </form>
      ) : null}

      {feedback ? (
        <p
          className={`cash-desk-order__feedback cash-desk-order__feedback--${feedback.tone}`}
          role={feedback.tone === 'error' ? 'alert' : 'status'}
        >
          {feedback.text}
        </p>
      ) : null}

      {mode === null ? (
        <div className="cash-desk-order__actions">
          {actions.approve ? (
            <Button onClick={() => openMode('approve')}>
              {isCash
                ? t('admin.cashDesk.approve.cash', { amount })
                : t('admin.cashDesk.approve.transfer')}
            </Button>
          ) : null}
          {actions.resend ? (
            <Button variant="outline" onClick={() => openMode('resend')}>
              {t('admin.cashDesk.resend.action')}
            </Button>
          ) : null}
          {actions.changeEmail ? (
            <Button variant="ghost" onClick={() => openMode('email')}>
              {t('admin.cashDesk.email.action')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  )
}
