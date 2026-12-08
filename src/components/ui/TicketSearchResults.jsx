import { ChevronRight, FileDown } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { isPdfExportable } from '../../lib/ticketPdf.js'
import { splitNameMatch } from '../../lib/ticketSearch.js'

/** El nombre con lo buscado marcado (si la coincidencia fue por el nombre). */
function HighlightedName({ name, query }) {
  const parts = splitNameMatch(name, query)
  if (!parts) return name
  const [before, match, after] = parts
  return (
    <>
      {before}
      <mark className="ticket-results__mark">{match}</mark>
      {after}
    </>
  )
}

function detailOf(ticket) {
  const days = (ticket.accessDays ?? []).map((day) => day.label).filter(Boolean)
  return [days.join(' · '), ticket.gateCode || ticket.ticketCode].filter(Boolean).join(' · ')
}

/**
 * Lo encontrado, en una lista para recorrer: una fila por persona, agrupada
 * por evento. La fila abre su pase; "PDF" baja la suya; el encabezado baja
 * todas las del evento en un solo PDF. El armado es el de cada billetera
 * (ver `actionsRef` en BuyerTicketsWallet).
 */
export default function TicketSearchResults({
  wallets,
  query,
  exportState = {},
  onDownload,
  onShow,
}) {
  const { t } = useI18n()
  return (
    <section className="ticket-results" aria-label={t('account.tickets.search.resultsAria')}>
      {wallets.map((wallet) => {
        const ready = wallet.tickets.filter((ticket) => isPdfExportable(ticket))
        const state = exportState[wallet.key] ?? {}
        const title = wallet.event?.title || wallet.tickets[0]?.eventTitle || ''
        return (
          <div key={wallet.key} className="ticket-results__group">
            <header className="ticket-results__head">
              <h3 className="ticket-results__event">{title}</h3>
              {ready.length > 1 ? (
                <button
                  type="button"
                  className="ticket-results__all"
                  disabled={state.busy}
                  aria-busy={state.busy || undefined}
                  onClick={() =>
                    onDownload(
                      wallet.key,
                      ready.map((ticket) => ticket.id),
                    )
                  }
                >
                  <FileDown size={16} aria-hidden />
                  {state.busy
                    ? t('pages.tickets.pdf.generating')
                    : t('pages.tickets.pdf.downloadAll', { count: ready.length })}
                </button>
              ) : null}
            </header>
            <ul className="ticket-results__list">
              {wallet.tickets.map((ticket) => {
                const name = ticket.attendeeName || t('pages.tickets.handout.unnamed')
                const detail = detailOf(ticket)
                return (
                  <li key={ticket.id} className="ticket-results__row">
                    <button
                      type="button"
                      className="ticket-results__open"
                      aria-label={t('account.tickets.search.viewFor', { name })}
                      onClick={() => onShow(wallet.key, ticket.id)}
                    >
                      <span className="ticket-results__who">
                        <strong className="ticket-results__name">
                          <HighlightedName name={name} query={query} />
                        </strong>
                        {detail ? <span className="ticket-results__detail">{detail}</span> : null}
                      </span>
                      <ChevronRight className="ticket-results__chevron" size={18} aria-hidden />
                    </button>
                    {isPdfExportable(ticket) ? (
                      <button
                        type="button"
                        className="ticket-results__pdf"
                        disabled={state.busy}
                        aria-label={t('pages.tickets.handout.downloadFor', { name })}
                        onClick={() => onDownload(wallet.key, [ticket.id])}
                      >
                        <FileDown size={16} aria-hidden />
                        <span>PDF</span>
                      </button>
                    ) : (
                      <span className="ticket-results__pending">
                        {t('pages.tickets.handout.notYet')}
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
            {state.failed ? (
              <p className="ticket-results__error" role="alert">
                {t('pages.tickets.pdf.error')}
              </p>
            ) : null}
          </div>
        )
      })}
    </section>
  )
}
