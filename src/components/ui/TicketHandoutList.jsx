import '../../styles/components/ticket-handout-list.css'
import { FileDown, Share2 } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { isPdfExportable } from '../../lib/ticketPdf.js'
import { splitNameMatch } from '../../lib/ticketSearch.js'

/** El nombre con lo buscado marcado (si la coincidencia fue por el nombre). */
function HighlightedName({ name, query }) {
  const parts = query ? splitNameMatch(name, query) : null
  if (!parts) return name
  const [before, match, after] = parts
  return (
    <>
      {before}
      <mark className="ticket-handout__mark">{match}</mark>
      {after}
    </>
  )
}

/**
 * Repartir entradas: quien compró para la familia ve a cada persona con su
 * propio PDF (su nombre, su QR) y lo descarga o se lo manda directo, sin
 * elegirla primero en la billetera. Las que todavía no se habilitan aparecen
 * igual, sin acciones, para que se entienda por qué faltan.
 */
export default function TicketHandoutList({
  tickets = [],
  describe = () => '',
  shareAvailable = false,
  busy = false,
  onDownload,
  onShare,
  onDownloadAll,
  highlight = '',
}) {
  const { t } = useI18n()
  if (tickets.length < 2) return null
  const ready = tickets.filter((ticket) => isPdfExportable(ticket))

  return (
    <section className="ticket-handout" aria-labelledby="ticket-handout-title">
      <header className="ticket-handout__head">
        <div>
          <h3 id="ticket-handout-title" className="ticket-handout__title">
            {t('pages.tickets.handout.title')}
          </h3>
          <p className="ticket-handout__lead">{t('pages.tickets.handout.lead')}</p>
        </div>
        {ready.length > 1 ? (
          <button type="button" className="ticket-handout__all" disabled={busy} onClick={onDownloadAll}>
            {t('pages.tickets.pdf.downloadAll', { count: ready.length })}
          </button>
        ) : null}
      </header>
      {/* `data-searching`: con una búsqueda escrita, las filas que entran
          (no las que ya estaban) aparecen con un fundido corto. */}
      <ul className="ticket-handout__list" data-searching={highlight ? '' : undefined}>
        {tickets.map((ticket) => {
          const canExport = isPdfExportable(ticket)
          const name = ticket.attendeeName || t('pages.tickets.handout.unnamed')
          const detail = [describe(ticket), ticket.ticketCode].filter(Boolean).join(' · ')
          return (
            <li key={ticket.id} className="ticket-handout__row">
              <div className="ticket-handout__who">
                <strong className="ticket-handout__name">
                  <HighlightedName name={name} query={highlight} />
                </strong>
                {detail ? <span className="ticket-handout__detail">{detail}</span> : null}
              </div>
              {canExport ? (
                <div className="ticket-handout__actions">
                  <button
                    type="button"
                    className="ticket-handout__action"
                    disabled={busy}
                    aria-label={t('pages.tickets.handout.downloadFor', { name })}
                    onClick={() => onDownload?.(ticket)}
                  >
                    <FileDown size={16} aria-hidden />
                    <span>{t('pages.tickets.handout.download')}</span>
                  </button>
                  {shareAvailable ? (
                    <button
                      type="button"
                      className="ticket-handout__action ticket-handout__action--send"
                      disabled={busy}
                      aria-label={t('pages.tickets.handout.sendTo', { name })}
                      onClick={() => onShare?.(ticket)}
                    >
                      <Share2 size={16} aria-hidden />
                      <span>{t('pages.tickets.handout.send')}</span>
                    </button>
                  ) : null}
                </div>
              ) : (
                <span className="ticket-handout__pending">{t('pages.tickets.handout.notYet')}</span>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
