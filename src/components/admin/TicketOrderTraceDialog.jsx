import { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, CheckCircle2, Clock3, Copy, Info, ShieldAlert, ShieldCheck, ShieldQuestion, X } from 'lucide-react'
import Button from '../ui/Button.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { getTicketOrderTrace } from '../../services/ticketApi.js'
import { useAdminModal } from './useAdminModal.js'

/**
 * TicketOrderTraceDialog — PLU ARG
 *
 * La vida de una orden de entradas en una pantalla: compra, comprobante,
 * pagos, decisiones del staff, mails, cambios de día, cada escaneo en la
 * puerta (quién, en qué puesto, si fue sin señal) y el ingreso. Responde "¿por
 * qué no pudo entrar?" y "¿quién lo dejó pasar?" sin cruzar tablas.
 *
 * Reusa el armazón visual de PaymentTraceDialog (`payment-trace__*`).
 */

const TONE_ICON = {
  success: CheckCircle2,
  warning: AlertTriangle,
  danger: AlertTriangle,
  info: Info,
}

function formatWhen(value, locale) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString(locale === 'en' ? 'en-US' : 'es-AR', {
    dateStyle: 'short',
    timeStyle: 'medium',
  })
}

/** Texto del paso: clave conocida o, si es nueva, el tipo crudo (nunca vacío). */
function eventTitle(type, t) {
  const key = `admin.ticketTrace.events.${String(type).replace(/\./g, '_')}`
  const label = t(key)
  return label && label !== key ? label : type
}

function eventDetail(event, t) {
  const detail = event.detail ?? {}
  const parts = []
  if (event.ticketCode) parts.push(event.ticketCode)
  // El nombre de la puerta ya dice "Puerta A": va tal cual.
  if (detail.gate) parts.push(detail.gate)
  if (detail.zone_scope) parts.push(t('admin.ticketTrace.detail.zone', { zone: detail.zone_scope }))
  if (detail.device_id) parts.push(t('admin.ticketTrace.detail.device', { device: detail.device_id }))
  if (detail.offline) {
    parts.push(t('admin.ticketTrace.detail.offline', { minutes: detail.syncLagMinutes ?? 0 }))
  }
  if (detail.template_key) parts.push(detail.template_key)
  if (detail.status_detail) parts.push(detail.status_detail)
  if (detail.provider) parts.push(detail.channel ?? detail.provider)
  if (detail.reason) parts.push(`«${detail.reason}»`)
  if (detail.error_code) parts.push(detail.error_code)
  return parts
}

/**
 * Lo que dice el libro encadenado de los ingresos y escaneos de esta orden.
 * Sin libro activo (migración sin aplicar) no se muestra nada.
 */
function TraceIntegrity({ integrity, t }) {
  if (!integrity?.checked) return null
  const lines = []
  // Verde sólo si algo se comparó de verdad contra lo SELLADO. Todo anterior al
  // libro (missing) o todavía sin sellar (pending) no prueba nada: antes salía
  // el escudo verde con "verificados: 0. Todos coinciden".
  let tone = integrity.sealed > 0 ? 'success' : 'neutral'
  if (integrity.mismatch) {
    tone = 'danger'
    lines.push(t('admin.ticketTrace.integrity.mismatch', { count: integrity.mismatch }))
  } else if (!integrity.edited && integrity.sealed > 0) {
    lines.push(t('admin.ticketTrace.integrity.ok', { count: integrity.sealed }))
  }
  if (integrity.edited) {
    tone = 'danger'
    lines.push(t('admin.ticketTrace.integrity.edited', { count: integrity.edited }))
  }
  if (integrity.pending) lines.push(t('admin.ticketTrace.integrity.pending', { count: integrity.pending }))
  if (integrity.corrected) {
    lines.push(t('admin.ticketTrace.integrity.corrected', { count: integrity.corrected }))
  }
  if (integrity.missing) lines.push(t('admin.ticketTrace.integrity.missing', { count: integrity.missing }))
  const Icon = tone === 'danger' ? ShieldAlert : tone === 'success' ? ShieldCheck : ShieldQuestion
  return (
    <p className={`ticket-trace__integrity ticket-trace__integrity--${tone}`} role={tone === 'danger' ? 'alert' : 'note'}>
      <Icon size={16} aria-hidden />
      <span>{lines.join(' ')}</span>
    </p>
  )
}

export default function TicketOrderTraceDialog({ orderId, onClose }) {
  const { t, locale } = useI18n()
  const titleId = useId()
  const timelineTitleId = useId()
  const panelRef = useAdminModal(onClose)
  const [trace, setTrace] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!orderId) return undefined
    let cancelled = false
    setLoading(true)
    setError('')
    getTicketOrderTrace(orderId)
      .then((data) => {
        if (!cancelled) setTrace(data)
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError?.message || t('admin.ticketTrace.loadError'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [orderId, t])

  // Se copia como JSON: es lo que se pega en un reclamo o un ticket interno.
  async function copyTrace() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(trace, null, 2))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2_000)
    } catch {
      setError(t('admin.ticketTrace.copyError'))
    }
  }

  if (!orderId) return null

  return createPortal(
    <div className="payment-validation-dialog payment-trace ticket-trace">
      <button
        type="button"
        className="payment-validation-dialog__backdrop"
        aria-label={t('admin.ticketTrace.closeOverlay')}
        onClick={onClose}
      />
      <section
        ref={panelRef}
        className="payment-validation-dialog__panel payment-trace__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="payment-validation-dialog__head payment-trace__head">
          <div className="payment-validation-dialog__head-copy">
            <span className="payment-validation-dialog__eyebrow">{t('admin.ticketTrace.eyebrow')}</span>
            <h2 id={titleId}>{t('admin.ticketTrace.title')}</h2>
            {trace?.order ? (
              <p className="payment-trace__order-id">
                <span className="payment-trace__order-id-label">{trace.order.event?.title ?? ''}</span>
                <code>{trace.order.reference ?? orderId}</code>
              </p>
            ) : null}
          </div>
        </header>

        {loading ? <p role="status">{t('admin.ticketTrace.loading')}</p> : null}
        {error ? (
          <p role="alert" className="payment-trace__error">
            {error}
          </p>
        ) : null}

        {trace ? (
          <>
            {trace.findings?.length ? (
              <ul className="ticket-trace__findings" aria-label={t('admin.ticketTrace.findingsLabel')}>
                {trace.findings.map((finding) => (
                  <li key={finding.key} className={`ticket-trace__finding ticket-trace__finding--${finding.tone}`}>
                    {t(`admin.ticketTrace.findings.${finding.key}`, { count: finding.count })}
                  </li>
                ))}
              </ul>
            ) : null}

            {trace.partial ? (
              <p className="payment-trace__stage" role="note">
                {t('admin.ticketTrace.partial')}
              </p>
            ) : null}

            <TraceIntegrity integrity={trace.integrity} t={t} />

            {trace.tickets?.length ? (
              <section className="ticket-trace__tickets" aria-label={t('admin.ticketTrace.ticketsLabel')}>
                <table className="ticket-trace__table">
                  <thead>
                    <tr>
                      <th scope="col">{t('admin.ticketTrace.columns.code')}</th>
                      <th scope="col">{t('admin.ticketTrace.columns.attendee')}</th>
                      <th scope="col">{t('admin.ticketTrace.columns.entry')}</th>
                      <th scope="col">{t('admin.ticketTrace.columns.rejected')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trace.tickets.map((ticket) => (
                      <tr key={ticket.id}>
                        <td>
                          <code>{ticket.ticketCode ?? '—'}</code>
                        </td>
                        <td>
                          {ticket.attendeeName ?? '—'}
                          {ticket.label ? <span className="ticket-trace__muted"> · {ticket.label}</span> : null}
                        </td>
                        <td>
                          {ticket.firstEntryAt
                            ? formatWhen(ticket.firstEntryAt, locale)
                            : t('admin.ticketTrace.noEntry')}
                        </td>
                        <td className="ticket-trace__num">{ticket.rejectedScans}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ) : null}

            <section className="payment-trace__timeline-section" aria-labelledby={timelineTitleId}>
              <h3 id={timelineTitleId} className="payment-trace__section-title">
                {t('admin.ticketTrace.timelineTitle')}
              </h3>
              {trace.events.length === 0 ? (
                <p className="ticket-trace__muted">{t('admin.ticketTrace.empty')}</p>
              ) : (
                <ol className="payment-trace__timeline">
                  {trace.events.map((event, index) => {
                    const Icon = TONE_ICON[event.tone] ?? Clock3
                    const parts = eventDetail(event, t)
                    return (
                      <li
                        key={`${event.type}-${event.at}-${index}`}
                        className={`payment-trace__step payment-trace__step--${event.tone}`}
                      >
                        <span className="payment-trace__step-icon" aria-hidden>
                          <Icon size={14} strokeWidth={1.8} />
                        </span>
                        <div className="payment-trace__step-body">
                          <p className="payment-trace__step-head">
                            <strong>{eventTitle(event.type, t)}</strong>
                            {parts.length ? <span>{parts.join(' · ')}</span> : null}
                          </p>
                          <p className="payment-trace__step-when">
                            {formatWhen(event.at, locale)}
                            {event.actor ? ` · ${event.actor}` : ''}
                          </p>
                        </div>
                      </li>
                    )
                  })}
                </ol>
              )}
            </section>
          </>
        ) : null}

        <footer className="payment-trace__actions">
          <Button variant="outline" className="btn--small" onClick={copyTrace} disabled={!trace}>
            <Copy size={14} aria-hidden />
            {copied ? t('admin.ticketTrace.copied') : t('admin.ticketTrace.copy')}
          </Button>
          <Button className="btn--small" onClick={onClose}>
            <X size={14} aria-hidden /> {t('common.close')}
          </Button>
        </footer>
      </section>
    </div>,
    document.body,
  )
}
