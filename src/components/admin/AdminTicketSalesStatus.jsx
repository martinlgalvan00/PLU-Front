import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Check, CheckCircle2, CircleSlash, Loader2 } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { resolveTicketSalesState } from '../../lib/ticketSalesState.js'
import { fetchPlatformFeatureToggles } from '../../services/platformSettingsAdminService.js'
import '../../styles/pages/admin-event-tickets.css'

/**
 * Estado efectivo de la venta de entradas del evento + pipeline guiado de 3
 * pasos (Jornadas → Tipos con precio → Habilitar venta) con atajos directos
 * para destrabar cada bloqueo sin buscar en qué pestaña vive.
 */
export default function AdminTicketSalesStatus({
  draft,
  canEdit = false,
  onGoToChapter = null,
  onOpenStructure = null,
  onEnableTickets = null,
}) {
  const { t } = useI18n()
  const [platform, setPlatform] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    fetchPlatformFeatureToggles()
      .then((toggles) => {
        if (alive) setPlatform(toggles)
      })
      .catch(() => {
        // Sin plataforma se evalúa igual: el editor puede arreglar lo suyo.
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [])

  const state = useMemo(
    () => resolveTicketSalesState({ event: draft, platform }),
    [draft, platform],
  )

  const channels = state.openChannels
    .map((channel) => t(`admin.eventEditor.paymentChannel${CHANNEL_KEY[channel]}`))
    .join(' · ')

  const daysCount = (draft?.eventDays ?? []).length
  const steps = [
    {
      id: 'days',
      done: daysCount > 0,
      label: t('admin.eventEditor.ticketSalesState.stepDays'),
      meta:
        daysCount > 0
          ? t('admin.eventEditor.ticketSalesState.stepDaysDone', { count: daysCount })
          : t('admin.eventEditor.ticketSalesState.stepDaysPending'),
      actionLabel:
        daysCount === 0 && onOpenStructure
          ? t('admin.eventEditor.ticketSalesState.actionDays')
          : null,
      onAction: onOpenStructure,
    },
    {
      id: 'types',
      done: state.sellableTypes > 0,
      label: t('admin.eventEditor.ticketSalesState.stepTypes'),
      meta:
        state.sellableTypes > 0
          ? t('admin.eventEditor.ticketSalesState.stepTypesDone', { count: state.sellableTypes })
          : t('admin.eventEditor.ticketSalesState.stepTypesPending'),
      actionLabel: null,
      onAction: null,
    },
    {
      id: 'enabled',
      done: draft?.pricing?.ticketsEnabled === true,
      label: t('admin.eventEditor.ticketSalesState.stepEnable'),
      meta:
        draft?.pricing?.ticketsEnabled === true
          ? t('admin.eventEditor.ticketSalesState.stepEnableDone')
          : t('admin.eventEditor.ticketSalesState.stepEnablePending'),
      actionLabel:
        draft?.pricing?.ticketsEnabled !== true && canEdit && onEnableTickets
          ? t('admin.eventEditor.ticketSalesState.actionEnable')
          : null,
      onAction: onEnableTickets,
    },
  ]

  function blockerAction(blocker) {
    if (blocker.code === 'noDays' && onOpenStructure) {
      return {
        label: t('admin.eventEditor.ticketSalesState.actionDays'),
        run: onOpenStructure,
      }
    }
    if (blocker.code === 'eventDisabled' && canEdit && onEnableTickets) {
      return {
        label: t('admin.eventEditor.ticketSalesState.actionEnable'),
        run: onEnableTickets,
      }
    }
    const chapter = CHAPTER_BY_BLOCKER[blocker.code]
    if (chapter && chapter !== 'tickets' && onGoToChapter) {
      return {
        label: t('admin.eventEditor.ticketSalesState.goTo'),
        run: () => onGoToChapter(chapter),
      }
    }
    return null
  }

  return (
    <section
      className={`admin-ticket-sales-status admin-ticket-sales-status--${state.open ? 'open' : 'closed'}`}
      aria-live="polite"
    >
      <div className="admin-ticket-sales-status__header">
        <p className="admin-ticket-sales-status__head">
          <span className="admin-ticket-sales-status__badge">
            {loading ? (
              <Loader2 className="admin-ticket-sales-status__spinner" size={13} aria-hidden />
            ) : state.open ? (
              <CheckCircle2 size={13} aria-hidden />
            ) : (
              <CircleSlash size={13} aria-hidden />
            )}
            <strong>
              {state.open
                ? t('admin.eventEditor.ticketSalesState.open')
                : t('admin.eventEditor.ticketSalesState.closed')}
            </strong>
          </span>
        </p>

        {state.open ? (
          <p className="admin-ticket-sales-status__detail">
            {t('admin.eventEditor.ticketSalesState.openDetail', {
              types: state.typesInWindow,
              channels: channels || t('admin.eventEditor.ticketSalesState.noChannelsShort'),
            })}
          </p>
        ) : null}
      </div>

      <ol
        className="admin-ticket-sales-status__steps"
        aria-label={t('admin.eventEditor.ticketSalesState.stepsAria')}
      >
        {steps.map((step, index) => (
          <li
            key={step.id}
            className={`admin-ticket-sales-status__step${step.done ? ' is-done' : ''}`}
          >
            <span className="admin-ticket-sales-status__step-num" aria-hidden="true">
              {step.done ? <Check size={12} strokeWidth={2.5} /> : index + 1}
            </span>
            <div className="admin-ticket-sales-status__step-copy">
              <strong>{step.label}</strong>
              <small>{step.meta}</small>
            </div>
            {step.actionLabel && step.onAction ? (
              <button
                type="button"
                className="admin-ticket-sales-status__go"
                onClick={step.onAction}
              >
                {step.actionLabel}
                <ArrowRight aria-hidden size={12} />
              </button>
            ) : null}
          </li>
        ))}
      </ol>

      {!state.open ? (
        <ul className="admin-ticket-sales-status__blockers">
          {state.blockers.map((blocker) => {
            const action = blockerAction(blocker)
            return (
              <li key={blocker.code} data-scope={blocker.scope}>
                <span className="admin-ticket-sales-status__scope">
                  {t(`admin.eventEditor.ticketSalesState.scope.${blocker.scope}`)}
                </span>
                <span className="admin-ticket-sales-status__reason">
                  {t(`admin.eventEditor.ticketSalesState.blocker.${blocker.code}`, {
                    detail: blocker.detail ?? '',
                  })}
                </span>
                {action ? (
                  <button
                    className="admin-ticket-sales-status__go"
                    type="button"
                    onClick={action.run}
                  >
                    {action.label}
                    <ArrowRight aria-hidden size={12} />
                  </button>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}

const CHAPTER_BY_BLOCKER = {
  eventDisabled: 'tickets',
  windowUpcoming: 'tickets',
  windowClosed: 'tickets',
  noSellableType: 'tickets',
  noTypeInWindow: 'tickets',
  noTypeWithChannel: 'tickets',
  noChannel: 'payment',
}

const CHANNEL_KEY = {
  mercado_pago: 'MercadoPago',
  bank_transfer: 'BankTransfer',
  cash_pitbull: 'CashPitbull',
  wise_transfer: 'Wise',
}
