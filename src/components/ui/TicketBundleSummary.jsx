import '../../styles/components/ticket-bundle-summary.css'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatAccessDayDate } from '../../lib/buyerTicketDays.js'
import { ticketKindLabel } from '../../lib/buyerTicketLabels.js'

/** "ENTRENADOR" se lee a los gritos dentro de una oración; "Entrenador", no. */
function sentenceLabel(ticket) {
  const label = String(ticketKindLabel(ticket, true) ?? '').trim()
  if (!label || label !== label.toLocaleUpperCase()) return label
  return label.charAt(0) + label.slice(1).toLocaleLowerCase()
}

function joinLabels(tickets, t) {
  const labels = tickets.map(sentenceLabel).filter(Boolean)
  if (labels.length <= 1) return labels[0] ?? ''
  return `${labels.slice(0, -1).join(', ')} ${t('pages.tickets.wallet.bundle.and')} ${labels.at(-1)}`
}

/**
 * Una línea que dice qué es el juego de QRs de una misma compra (Espectador +
 * ENTRENADOR): una sola entrada, y en un pase de 1 día, un solo día para todos.
 * Es la regla que la puerta aplica (20271203100000) dicha antes de llegar.
 *
 * `bundle` es `describeBuyerBundle`: sin juego (un solo QR) no se monta.
 */
export default function TicketBundleSummary({ bundle }) {
  const { locale, t } = useI18n()
  if (!bundle) return null

  const date = bundle.day ? formatAccessDayDate(bundle.day, locale) : ''
  const entered = joinLabels(bundle.entered, t)
  const pending = joinLabels(bundle.pending, t)
  const vars = { count: bundle.size, date, entered, pending }

  let line
  switch (bundle.state) {
    case 'pick':
      line = t('pages.tickets.wallet.bundle.pick', vars)
      break
    case 'chosen':
      line = t('pages.tickets.wallet.bundle.chosen', vars)
      break
    case 'today':
      line = entered
        ? t('pages.tickets.wallet.bundle.today', vars)
        : t('pages.tickets.wallet.bundle.todayNone', vars)
      break
    case 'done':
      line = t('pages.tickets.wallet.bundle.done', vars)
      break
    case 'past':
      line = entered
        ? t('pages.tickets.wallet.bundle.past', vars)
        : t('pages.tickets.wallet.bundle.pastNone', vars)
      break
    default:
      line = t('pages.tickets.wallet.bundle.shared', vars)
  }

  return (
    <div className="ticket-bundle-summary" data-state={bundle.state}>
      <p className="ticket-bundle-summary__eyebrow">
        {t('pages.tickets.wallet.bundle.eyebrow', { count: bundle.size })}
      </p>
      <p className="ticket-bundle-summary__line">{line}</p>
    </div>
  )
}
