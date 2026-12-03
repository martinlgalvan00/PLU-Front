import '../../styles/components/ticket-day-change.css'
import { useId, useRef, useState } from 'react'
import { CalendarDays, Check } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatAccessDayDate } from '../../lib/buyerTicketDays.js'
import { TICKET_DAY_CHANGE_STATE } from '../../lib/ticketDayChange.js'

/**
 * Fila "Día" de un pase de 1 día a elección, con "Cambiar día".
 *
 * Una sola pista de jornadas hace de vista y de selector: cerrada muestra el
 * día elegido con un tramo champagne; abierta, las mismas jornadas pasan a ser
 * opciones y el tramo viaja hasta la que se está por elegir. Sin cards aparte.
 *
 * Sólo aparece si el servidor dice que la entrada se mueve (`dayChange`): tipo
 * a elección, pago acreditado y sin ingreso. Pasado el plazo queda la jornada
 * y la fecha en que cerró el cambio. El plazo y el dueño los vuelve a validar
 * el servidor al guardar.
 *
 * Montar con `key={ticket.id}`: el estado (abierto, elegido) es de una
 * entrada, no de la lista.
 */
export default function TicketDayChange({ ticket, onChangeDay, credentialCount = 1 }) {
  const { locale, t } = useI18n()
  const groupId = useId()
  const triggerRef = useRef(null)
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [savedDay, setSavedDay] = useState('')

  const change = ticket?.dayChange
  if (!onChangeDay || !change || change.state === TICKET_DAY_CHANGE_STATE.UNSUPPORTED) return null

  const closed = change.state === TICKET_DAY_CHANGE_STATE.CLOSED
  const deadline = change.deadline ? formatAccessDayDate(change.deadline, locale) : ''
  const current = ticket.chosenDayId ?? null
  const currentOption = change.options.find((option) => option.id === current)
  const selection = picked ?? current
  const canSave = Boolean(picked) && picked !== current && !busy
  const trackIndex = change.options.findIndex((option) => option.id === selection)
  const trackStyle = { '--n': change.options.length, '--i': Math.max(trackIndex, 0) }

  function focusTrigger() {
    // El foco vuelve al botón que abrió el panel, no a la nada.
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  function close() {
    setOpen(false)
    setPicked(null)
    setError('')
    focusTrigger()
  }

  async function save() {
    if (!canSave) return
    setBusy(true)
    setError('')
    try {
      await onChangeDay(ticket, picked)
      const day = change.options.find((option) => option.id === picked)
      setSavedDay(day ? formatAccessDayDate(day.date, locale) : '')
      setOpen(false)
      setPicked(null)
      focusTrigger()
    } catch (err) {
      setError(err?.message || t('pages.tickets.wallet.dayChange.error'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="ticket-day-change">
      <div className="ticket-day-change__row">
        <div className="ticket-day-change__summary">
          <span className="ticket-day-change__label">{t('pages.tickets.wallet.dayChange.label')}</span>
          <span className="ticket-day-change__current">
            {currentOption
              ? t('pages.tickets.wallet.dayChange.currentLine', {
                  date: formatAccessDayDate(currentOption.date, locale),
                })
              : t('pages.tickets.wallet.dayChange.openLine')}
          </span>
        </div>
        {closed ? null : (
          <button
            ref={triggerRef}
            type="button"
            className="ticket-day-change__trigger"
            aria-expanded={open}
            aria-controls={`${groupId}-panel`}
            onClick={() => (open ? close() : setOpen(true))}
          >
            <CalendarDays size={16} aria-hidden />
            {t('pages.tickets.wallet.dayChange.action')}
          </button>
        )}
      </div>

      {open ? (
        <div className="ticket-day-change__panel" id={`${groupId}-panel`}>
          <fieldset className="ticket-day-change__picker" disabled={busy}>
            <legend>{t('pages.tickets.wallet.dayChange.legend')}</legend>
            <div
              className="ticket-day-change__track ticket-day-change__track--pick"
              data-chosen={trackIndex >= 0 ? 'true' : 'false'}
              style={trackStyle}
            >
              {change.options.map((option, index) => (
                <label
                  key={option.id}
                  className={index === trackIndex ? 'ticket-day-change__seg is-chosen' : 'ticket-day-change__seg'}
                >
                  <input
                    type="radio"
                    name={`${groupId}-day`}
                    value={option.id}
                    checked={selection === option.id}
                    onChange={() => {
                      setPicked(option.id)
                      setSavedDay('')
                    }}
                  />
                  <span>{formatAccessDayDate(option.date, locale)}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <p className="ticket-day-change__help">
            {t('pages.tickets.wallet.dayChange.until', { date: deadline })}{' '}
            {current ? null : t('pages.tickets.wallet.dayChange.unchosen')}{' '}
            {credentialCount > 1
              ? t('pages.tickets.wallet.dayChange.bundle', { count: credentialCount })
              : null}
          </p>

          {error ? (
            <p className="ticket-day-change__error" role="alert">
              {error}
            </p>
          ) : null}

          <div className="ticket-day-change__actions">
            <button type="button" className="btn" disabled={!canSave} onClick={save}>
              {busy
                ? t('pages.tickets.wallet.dayChange.saving')
                : t('pages.tickets.wallet.dayChange.save')}
            </button>
            <button type="button" className="ticket-day-change__cancel" onClick={close}>
              {t('pages.tickets.wallet.dayChange.cancel')}
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Cerrada: la pista es sólo vista. El texto de la fila ya dice el día. */}
          <ol
            className="ticket-day-change__track"
            aria-hidden
            data-chosen={trackIndex >= 0 ? 'true' : 'false'}
            style={trackStyle}
          >
            {change.options.map((option, index) => (
              <li key={option.id} className={index === trackIndex ? 'is-chosen' : undefined}>
                <span>{formatAccessDayDate(option.date, locale)}</span>
              </li>
            ))}
          </ol>

          {closed ? (
            <p className="ticket-day-change__help">
              {t('pages.tickets.wallet.dayChange.closed', { date: deadline })}
            </p>
          ) : null}

          {savedDay ? (
            <p className="ticket-day-change__saved" role="status">
              <Check size={15} aria-hidden />
              {t('pages.tickets.wallet.dayChange.saved', { date: savedDay })}
            </p>
          ) : null}
        </>
      )}
    </div>
  )
}
