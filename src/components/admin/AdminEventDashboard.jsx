import { ArrowRight, Check, ChevronRight, ExternalLink, Sparkles } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider'
import { money } from '../../lib/format'
import { buildEventPagePath } from '../../lib/eventPageRoute.js'
import { evaluateEventIntelligence } from '../../../shared/eventIntelligence.js'
import '../../styles/pages/admin-event-dashboard.css'

/**
 * Resumen ejecutivo del evento:
 * 1. Algoritmo de salud operativa (0–100%), estado maestro, 5 pilares clicables
 *    y próxima acción recomendada.
 * 2. Tarjetas KPI enmarcadas con barra de ocupación y cifras coherentes
 *    (recaudación solo con permiso `showRevenue`).
 * 3. Embudo propio del evento + acceso directo a la página pública.
 */
export default function AdminEventDashboard({
  event,
  sale = null,
  registrationCounts = null,
  paymentsAttention = null,
  tickets = [],
  showRevenue = false,
  onNavigate,
}) {
  const { t, locale } = useI18n()

  const intel = evaluateEventIntelligence({
    event,
    sale,
    registrationCounts,
    paymentsAttention: paymentsAttention ?? 0,
    tickets,
  })

  const registered = intel.funnel.registered
  const slots = intel.funnel.slots
  const remaining = Math.max(0, slots - registered)
  const fillPercent = intel.funnel.fillPercent
  const pendingRegs = intel.funnel.pendingPayment
  const confirmedRegs = intel.funnel.confirmed
  const hasBreakdown = confirmedRegs + pendingRegs > 0

  const revenue = tickets.reduce((sum, ticket) => sum + (Number(ticket.amountPaid) || 0), 0)
  const pendingTickets = tickets.filter((ticket) =>
    ['creado', 'pendiente'].includes(String(ticket.status ?? '').toLowerCase()),
  ).length
  const checkins = intel.funnel.checkins
  const attendanceRate = intel.funnel.attendanceRate
  const showTickets = event.pricing?.ticketsEnabled === true || tickets.length > 0
  const showPaymentsKpi = typeof paymentsAttention === 'number'

  const nextActionLabel = intel.nextAction
    ? t(`admin.eventDashboard.intel.action_${intel.nextAction.code}`, {
        count: intel.nextAction.count ?? 0,
      })
    : null

  return (
    <div className="admin-event-dashboard">
      {/* Bloque 1: Algoritmo de salud operativa y próxima acción */}
      <section
        className={`admin-event-intel admin-event-intel--${intel.tone}`}
        aria-labelledby={`event-intel-${event.id ?? event.slug}`}
      >
        <div className="admin-event-intel__top">
          <div className="admin-event-intel__headline">
            <span className="admin-event-intel__eyebrow" id={`event-intel-${event.id ?? event.slug}`}>
              <Sparkles size={12} aria-hidden />
              {t('admin.eventDashboard.intel.eyebrow')}
            </span>
            <div className="admin-event-intel__score-row">
              <span className={`admin-event-intel__stage is-${intel.tone}`}>
                <span className="admin-event-intel__stage-dot" aria-hidden />
                {t(`admin.eventDashboard.intel.stage_${intel.stage}`)}
              </span>
              <span className="admin-event-intel__score">
                <strong>{intel.score}%</strong>
                <small>{t('admin.eventDashboard.intel.healthLabel')}</small>
              </span>
            </div>
            <span className="admin-event-intel__bar" aria-hidden="true">
              <span
                className="admin-event-intel__bar-fill"
                style={{ width: `${intel.score}%` }}
              />
            </span>
          </div>

          {intel.nextAction && onNavigate ? (
            <button
              type="button"
              className="admin-event-intel__cta"
              onClick={() => onNavigate(intel.nextAction.section, intel.nextAction.chapter)}
            >
              <span>{nextActionLabel}</span>
              <ArrowRight size={13} aria-hidden />
            </button>
          ) : null}
        </div>

        <ul className="admin-event-intel__pillars" aria-label={t('admin.eventDashboard.intel.pillarsAria')}>
          {intel.pillars.map((pillar) => {
            const label = t(`admin.eventDashboard.intel.pillar_${pillar.id}`)
            const content = (
              <>
                <span className={`admin-event-intel__pillar-dot is-${pillar.status}`} aria-hidden>
                  {pillar.status === 'ok' ? <Check size={9} strokeWidth={3} /> : null}
                </span>
                <span>{label}</span>
              </>
            )
            return (
              <li key={pillar.id}>
                {onNavigate ? (
                  <button
                    type="button"
                    className={`admin-event-intel__pillar is-${pillar.status}`}
                    onClick={() => onNavigate(pillar.section, pillar.chapter ?? null)}
                  >
                    {content}
                  </button>
                ) : (
                  <span className={`admin-event-intel__pillar is-${pillar.status}`}>{content}</span>
                )}
              </li>
            )
          })}
        </ul>
      </section>

      {/* Bloque 2: Tarjetas KPI del evento */}
      <dl
        className={`admin-event-dashboard__figures admin-event-dashboard__figures--ops${
          !showTickets && !showPaymentsKpi ? ' admin-event-dashboard__figures--single' : ''
        }`}
      >
        <div className="admin-event-dashboard__figure admin-event-dashboard__figure--lead">
          <dt>{t('admin.eventDashboard.registeredLabel')}</dt>
          <dd>
            <strong>{registered}</strong>
            {slots > 0 ? <span>/{slots}</span> : null}
          </dd>
          {slots > 0 ? (
            <span className="admin-event-dashboard__meter" aria-hidden="true">
              <span
                className={`admin-event-dashboard__meter-fill${
                  fillPercent >= 100 ? ' is-full' : fillPercent >= 80 ? ' is-high' : ''
                }`}
                style={{ width: `${fillPercent}%` }}
              />
            </span>
          ) : null}
          <small>
            {slots > 0
              ? t('admin.eventDashboard.occupancyNote', { percent: fillPercent, remaining })
              : t('admin.eventDashboard.noSlotLimit')}
            {hasBreakdown ? (
              <>
                <br />
                {t('admin.eventDashboard.registrationsNote', {
                  confirmed: confirmedRegs,
                  pending: pendingRegs,
                })}
              </>
            ) : null}
          </small>
        </div>

        {showPaymentsKpi ? (
          <div
            className={`admin-event-dashboard__figure${
              paymentsAttention > 0 ? ' admin-event-dashboard__figure--attention' : ''
            }`}
          >
            <dt>{t('admin.eventDashboard.paymentsPendingLabel')}</dt>
            <dd>
              <strong>{paymentsAttention}</strong>
            </dd>
            <small>
              {paymentsAttention > 0
                ? t('admin.eventDashboard.paymentsPendingNote')
                : t('admin.eventDashboard.paymentsClearNote')}
            </small>
          </div>
        ) : null}

        {showTickets ? (
          <div className="admin-event-dashboard__figure">
            <dt>{t('admin.eventDashboard.ticketsLabel')}</dt>
            <dd>
              <strong>{showRevenue ? money(revenue, locale) : tickets.length}</strong>
            </dd>
            <small>
              {pendingTickets > 0
                ? t('admin.eventDashboard.ticketsIssuedPending', {
                    count: tickets.length,
                    pending: pendingTickets,
                  })
                : t('admin.eventDashboard.ticketsIssued', { count: tickets.length })}
            </small>
          </div>
        ) : null}

        {showTickets ? (
          <div className="admin-event-dashboard__figure">
            <dt>{t('admin.eventDashboard.checkinsLabel')}</dt>
            <dd>
              <strong>{checkins}</strong>
            </dd>
            <small>
              {tickets.length > 0
                ? t('admin.eventDashboard.attendanceRate', { percent: attendanceRate })
                : t('admin.eventDashboard.noAttendanceData')}
            </small>
          </div>
        ) : null}
      </dl>

      {/* Bloque 3: Embudo propio del evento */}
      {slots > 0 || registered > 0 ? (
        <section
          className="admin-event-funnel"
          aria-label={t('admin.eventDashboard.funnel.aria')}
        >
          <div className="admin-event-funnel__head">
            <span>{t('admin.eventDashboard.funnel.title')}</span>
            {hasBreakdown ? (
              <small>
                {t('admin.eventDashboard.funnel.conversion', { rate: intel.funnel.confirmedRate })}
              </small>
            ) : null}
          </div>
          <ol className="admin-event-funnel__steps">
            <li>
              <span className="admin-event-funnel__label">
                {t('admin.eventDashboard.funnel.capacity')}
              </span>
              <strong>{slots > 0 ? slots : '—'}</strong>
              <span className="admin-event-funnel__bar">
                <span style={{ width: '100%' }} />
              </span>
            </li>
            <li>
              <span className="admin-event-funnel__label">
                {t('admin.eventDashboard.funnel.registered')}
              </span>
              <strong>
                {registered}
                {slots > 0 ? <small> ({fillPercent}%)</small> : null}
              </strong>
              <span className="admin-event-funnel__bar">
                <span style={{ width: `${slots > 0 ? Math.max(registered > 0 ? 4 : 0, fillPercent) : 100}%` }} />
              </span>
            </li>
            <li>
              <span className="admin-event-funnel__label">
                {t('admin.eventDashboard.funnel.confirmed')}
              </span>
              <strong>
                {hasBreakdown ? confirmedRegs : registered}
                {hasBreakdown ? <small> ({intel.funnel.confirmedRate}%)</small> : null}
              </strong>
              <span className="admin-event-funnel__bar admin-event-funnel__bar--ok">
                <span
                  style={{
                    width: `${
                      hasBreakdown
                        ? Math.max(confirmedRegs > 0 ? 4 : 0, intel.funnel.confirmedRate)
                        : registered > 0
                          ? 100
                          : 0
                    }%`,
                  }}
                />
              </span>
            </li>
          </ol>
        </section>
      ) : null}

      {event.slug ? (
        <a
          href={buildEventPagePath(event.slug)}
          target="_blank"
          rel="noopener noreferrer"
          className="admin-event-dashboard__public"
        >
          <ExternalLink size={15} aria-hidden />
          <span>{t('admin.eventDashboard.viewPublicPage')}</span>
          <ChevronRight size={15} aria-hidden className="admin-event-dashboard__public-chevron" />
        </a>
      ) : null}
    </div>
  )
}
