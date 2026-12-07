import '../../styles/components/ticket-pdf-sheet.css'
import { IdCard, UserRound } from 'lucide-react'
import BrandLogo from './BrandLogo.jsx'
import fallbackHero from '../../assets/DSC00286-display.jpg'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { pdfTitleSize } from '../../lib/ticketPdf.js'

/**
 * TicketPdfSheet — PLU ARG
 *
 * Una hoja A4 (794×1123 px a 96 dpi) con UNA entrada, con la anatomía de una
 * entrada de estadio: el evento y la fecha arriba, y una tarjeta con la
 * portada, el QR grande al centro con su código, el troquel, el titular y la
 * grilla de datos. Papel blanco: se imprime sin gastar tinta y se lee igual en
 * un celular. No es UI de la app: se monta fuera de pantalla, se captura y se
 * descarta (ver `ticketPdfService.js`).
 *
 * Sin imagen propia del evento, la portada usa la foto de marca del acceso.
 *
 * El QR NO se dibuja acá: `[data-ticket-qr]` es el hueco blanco donde el
 * servicio estampa el código como vectores, para que escanee igual de bien
 * impreso o ampliado. El documento llega ya enmascarado (`maskDocument`): el
 * archivo circula por chats y el número completo nunca entra a la hoja.
 */
export default function TicketPdfSheet({
  eventTitle = '',
  date = '',
  venue = '',
  dayLabel = '',
  accessTitle = '',
  zones = '',
  holder = '',
  holderDocument = '',
  gateCode = '',
  ticketCode = '',
  heroSrc = null,
  position = null,
}) {
  const { t } = useI18n()
  const printedCode = gateCode || ticketCode
  // «Día 1» en el tipo de entrada y otra vez en la jornada es el mismo dato.
  const typeRepeatsDay =
    accessTitle && dayLabel && dayLabel.toLowerCase().includes(accessTitle.toLowerCase())
  // La grilla: solo lo que la entrada trae, nada inventado (sin fila ni asiento).
  const details = [
    { key: 'day', label: t('pages.tickets.pdf.day'), value: dayLabel },
    { key: 'venue', label: t('pages.tickets.pdf.venue'), value: venue },
    { key: 'access', label: t('pages.tickets.pdf.access'), value: typeRepeatsDay ? '' : accessTitle },
    { key: 'zones', label: t('pages.tickets.pdf.zones'), value: zones },
  ].filter((cell) => cell.value)
  const eventLine = [eventTitle, date].filter(Boolean).join(' | ')
  const counter = position
    ? t('pages.tickets.pdf.counter', { n: position.index, total: position.total })
    : ''

  return (
    <article className="ticket-pdf" data-ticket-sheet>
      <p className="ticket-pdf__running">
        <span>{t('pages.tickets.pdf.eyebrow')}</span>
        {counter ? <span className="ticket-pdf__counter">{counter}</span> : null}
      </p>

      <header className="ticket-pdf__head">
        <h1 className={`ticket-pdf__title${eventTitle.length > 34 ? ' ticket-pdf__title--long' : ''}`}>{eventTitle}</h1>
        {date ? <p className="ticket-pdf__date">{date}</p> : null}
      </header>

      <div className="ticket-pdf__card">
        <div className="ticket-pdf__banner">
          {/* Fondo y no <img>: html2canvas ignora object-fit y estiraba la foto;
              background-size: cover sí lo respeta. */}
          <div
            className="ticket-pdf__banner-img"
            style={{ backgroundImage: `url("${heroSrc || fallbackHero}")` }}
            data-pdf-bg={heroSrc || fallbackHero}
            aria-hidden
          />
          <div className="ticket-pdf__banner-shade" aria-hidden />
          <div className="ticket-pdf__banner-top">
            {/* El letterhead es tinta oscura: sobre la portada va el emblema. */}
            <BrandLogo variant="argentina" height={54} crossOrigin="anonymous" />
            <span className="ticket-pdf__seal">{t('pages.tickets.pdf.eyebrow')}</span>
          </div>
          <p className="ticket-pdf__banner-title" style={{ fontSize: `${pdfTitleSize(eventTitle)}px` }}>
            {eventTitle}
          </p>
        </div>

        <section className="ticket-pdf__scan">
          <div className="ticket-pdf__qr" data-ticket-qr />
          {printedCode ? <p className="ticket-pdf__code">{printedCode}</p> : null}
          <p className="ticket-pdf__code-hint">{t('pages.tickets.pdf.gateHint')}</p>
        </section>

        <div className="ticket-pdf__perforation" aria-hidden />

        <section className="ticket-pdf__info">
          <dl className="ticket-pdf__holder">
            <div className="ticket-pdf__holder-row">
              <UserRound size={22} strokeWidth={1.8} aria-hidden />
              <dt>{t('pages.tickets.pdf.name')}</dt>
              <dd className="ticket-pdf__holder-name">{holder}</dd>
            </div>
            {holderDocument ? (
              <div className="ticket-pdf__holder-row">
                <IdCard size={22} strokeWidth={1.8} aria-hidden />
                <dt>{t('pages.tickets.pdf.document')}</dt>
                <dd className="ticket-pdf__holder-doc">{holderDocument}</dd>
              </div>
            ) : null}
          </dl>

          <dl className="ticket-pdf__details">
            {eventLine ? (
              <div className="ticket-pdf__cell ticket-pdf__cell--event">
                <dt>{t('pages.tickets.pdf.event')}</dt>
                <dd>{eventLine}</dd>
              </div>
            ) : null}
            {details.map((cell) => (
              <div key={cell.key} className={`ticket-pdf__cell ticket-pdf__cell--${cell.key}`}>
                <dt>{cell.label}</dt>
                <dd>{cell.value}</dd>
              </div>
            ))}
          </dl>

          {ticketCode ? (
            <p className="ticket-pdf__number">
              {t('pages.tickets.pdf.ticketNumber')} <span className="ticket-pdf__number-value">{ticketCode}</span>
            </p>
          ) : null}
        </section>
      </div>

      {/* Para quien recibe la entrada reenviada y nunca usó el sitio. */}
      <p className="ticket-pdf__rules">
        {t('pages.tickets.pdf.stepShow')} {t('pages.tickets.pdf.rulePersonal')}
      </p>

      <footer className="ticket-pdf__foot">{t('pages.tickets.pdf.footer')}</footer>
    </article>
  )
}
