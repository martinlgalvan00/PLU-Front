import '../../styles/components/ticket-perks.css'
import { useId } from 'react'
import { Check } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'

// La hora del canje es la del estadio, no la del teléfono de quien mira.
const timeFormatters = new Map()
function formatRedeemTime(iso, locale) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const key = locale || 'es-AR'
  if (!timeFormatters.has(key)) {
    timeFormatters.set(
      key,
      new Intl.DateTimeFormat(key === 'en' ? 'en-US' : 'es-AR', {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        timeZone: 'America/Argentina/Buenos_Aires',
      }),
    )
  }
  return timeFormatters.get(key).format(date)
}

/**
 * Los beneficios de una entrada, uno por fila: qué es, dónde se retira (el
 * texto que carga el panel) y si ya se entregó. Se canjean en la mesa de
 * acreditación, que es donde el staff los marca; con la entrada ya usada el
 * QR no se muestra, así que ahí la indicación es el DNI.
 */
export default function TicketPerks({ addons = [], spent = false }) {
  const { locale, t } = useI18n()
  const headingId = useId()
  const items = (Array.isArray(addons) ? addons : []).filter((addon) => addon?.label)
  if (!items.length) return null
  const pending = items.filter((addon) => !addon.redeemedAt).length

  return (
    <section className="ticket-perks" aria-labelledby={headingId}>
      <h4 className="ticket-perks__title" id={headingId}>
        {t('pages.tickets.perks.title')}
      </h4>
      <ul className="ticket-perks__list">
        {items.map((addon) => {
          const redeemed = Boolean(addon.redeemedAt)
          const time = redeemed ? formatRedeemTime(addon.redeemedAt, locale) : ''
          return (
            <li
              key={addon.id ?? addon.label}
              className="ticket-perks__item"
              data-state={redeemed ? 'redeemed' : 'pending'}
            >
              <span className="ticket-perks__mark" aria-hidden>
                {redeemed ? <Check size={12} strokeWidth={3} /> : null}
              </span>
              <span className="ticket-perks__text">
                <span className="ticket-perks__label">{addon.label}</span>
                {addon.redeemLabel && !redeemed ? (
                  <span className="ticket-perks__where">{addon.redeemLabel}</span>
                ) : null}
              </span>
              <span className="ticket-perks__state">
                {redeemed
                  ? time
                    ? t('pages.tickets.perks.redeemedAt', { time })
                    : t('pages.tickets.perks.redeemed')
                  : t('pages.tickets.perks.pending')}
              </span>
            </li>
          )
        })}
      </ul>
      {pending > 0 ? (
        <p className="ticket-perks__how">
          {spent ? t('pages.tickets.perks.howSpent') : t('pages.tickets.perks.howLive')}
        </p>
      ) : null}
    </section>
  )
}
