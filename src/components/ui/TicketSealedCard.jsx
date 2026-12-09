import '../../styles/components/ticket-sealed-card.css'
import { useEffect, useMemo, useState } from 'react'
import { Lock } from 'lucide-react'
import TickNumber from '../../motion/TickNumber.tsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatAccessDayDate } from '../../lib/buyerTicketDays.js'
import { calendarDateInTimeZone } from '../../lib/format.js'
import { countdownParts, revealTimeline } from '../../lib/ticketRevealTimeline.js'

// Si el QR y la jornada quedan cerca en la línea, sus rótulos se pisan: el del QR sube arriba del riel.
const TIGHT_GAP_PCT = 38

const TICK_MS = 30 * 1000

function pad(value) {
  return String(value).padStart(2, '0')
}

function shortDate(iso, locale) {
  const day = calendarDateInTimeZone(iso)
  return day ? formatAccessDayDate(day, locale).replace(/^\S+\s/, '') : ''
}

/**
 * Tarjeta de una entrada con el QR todavía sellado.
 *
 * El protagonista es cuánto falta (cuenta regresiva) y, debajo, un gráfico con
 * las tres fechas reales de la entrada: hoy → QR habilitado → jornada, a
 * escala. Es el único reloj vivo de la pantalla: se actualiza cada 30 s porque
 * comunica un estado real (cuándo aparece el QR), no por decoración.
 */
export default function TicketSealedCard({ eventTitle = '', revealAt, dayAt, revealWhen }) {
  const { locale, t } = useI18n()
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), TICK_MS)
    return () => clearInterval(timer)
  }, [])

  const count = useMemo(() => countdownParts(revealAt, now), [revealAt, now])
  const timeline = useMemo(() => revealTimeline({ now, revealAt, dayAt }), [now, revealAt, dayAt])

  const labels = {
    now: { name: t('pages.tickets.wallet.timeline.now'), date: '' },
    reveal: { name: t('pages.tickets.wallet.timeline.reveal'), date: shortDate(revealAt, locale) },
    day: { name: t('pages.tickets.wallet.timeline.day'), date: shortDate(dayAt, locale) },
  }

  return (
    <div className="ticket-sealed">
      <p className="ticket-sealed__eyebrow">
        <Lock size={13} aria-hidden />
        {t('pages.tickets.wallet.qrEyebrow')}
      </p>
      {eventTitle ? <p className="ticket-sealed__event">{eventTitle}</p> : null}

      {count.done ? (
        <p className="ticket-sealed__soon">{t('pages.tickets.wallet.sealedSoon')}</p>
      ) : (
        <div className="ticket-sealed__when">
          <span className="ticket-sealed__label">{t('pages.tickets.wallet.timeline.remaining')}</span>
          <p className="ticket-sealed__count">
            {/* Un <p> no admite aria-label: el lector lee este texto y salta
                los números animados. */}
            <span className="visually-hidden">
              {t('pages.tickets.wallet.timeline.countAria', {
                days: count.days,
                hours: count.hours,
                minutes: count.minutes,
              })}
            </span>
            {count.days > 0 ? (
              <span className="ticket-sealed__unit" aria-hidden>
                <TickNumber value={count.days} duration={0.8} delay={0.15} />
                <small>{t('pages.tickets.wallet.timeline.days')}</small>
              </span>
            ) : null}
            <span className="ticket-sealed__unit" aria-hidden>
              <span>{pad(count.hours)}</span>
              <small>{t('pages.tickets.wallet.timeline.hours')}</small>
            </span>
            <span className="ticket-sealed__unit" aria-hidden>
              <span>{pad(count.minutes)}</span>
              <small>{t('pages.tickets.wallet.timeline.minutes')}</small>
            </span>
          </p>
          <p className="ticket-sealed__sealed">
            {revealWhen
              ? t('pages.tickets.wallet.sealed', { when: revealWhen })
              : t('pages.tickets.wallet.sealedSoon')}
          </p>
        </div>
      )}

      {timeline ? (
        <ol
          className={`ticket-sealed__track${
            timeline.hasDay && 100 - timeline.revealPct < TIGHT_GAP_PCT ? ' ticket-sealed__track--tight' : ''
          }`}
          style={{ '--reveal-pct': `${timeline.revealPct}%` }}
        >
          <li className="ticket-sealed__rail" aria-hidden>
            <span className="ticket-sealed__rail-base" />
            <span className="ticket-sealed__rail-fill" />
          </li>
          {timeline.nodes
            .filter((node) => node.key !== 'day' || timeline.hasDay)
            .map((node, index) => (
              <li
                key={node.key}
                className={`ticket-sealed__node ticket-sealed__node--${node.key}`}
                style={{ '--pct': `${node.pct}%`, '--i': index }}
              >
                <span className="ticket-sealed__dot" aria-hidden />
                <span className="ticket-sealed__node-name">{labels[node.key].name}</span>
                {labels[node.key].date ? (
                  <span className="ticket-sealed__node-date">{labels[node.key].date}</span>
                ) : null}
              </li>
            ))}
        </ol>
      ) : null}

      <p className="ticket-sealed__note">{t('pages.tickets.wallet.sealedNote')}</p>
    </div>
  )
}
