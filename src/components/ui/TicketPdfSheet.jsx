import '../../styles/components/ticket-pdf-sheet.css'
import BrandLogo from './BrandLogo.jsx'
import fallbackHero from '../../assets/DSC00286-display.jpg'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { pdfTitleSize } from '../../lib/ticketPdf.js'

/**
 * TicketPdfSheet — PLU ARG
 *
 * Una hoja A4 (794×1123 px a 96 dpi) con UNA entrada, pensada para pasársela a
 * un familiar: portada con el evento, datos sobre papel claro y un talón
 * troquelado con el QR. No es UI de la app: se monta fuera de pantalla, se
 * captura y se descarta (ver `ticketPdfService.js`).
 *
 * Sin imagen propia del evento, la portada usa la foto de marca del acceso: una
 * hoja con la mitad vacía no se pasa a nadie.
 *
 * El QR NO se dibuja acá: `[data-ticket-qr]` es el hueco blanco donde el
 * servicio estampa el código como vectores, para que escanee igual de bien
 * impreso o ampliado. Tampoco lleva DNI: el archivo circula por chats.
 */
export default function TicketPdfSheet({
  eventTitle = '',
  date = '',
  venue = '',
  dayLabel = '',
  accessTitle = '',
  zones = '',
  holder = '',
  gateCode = '',
  ticketCode = '',
  heroSrc = null,
  position = null,
}) {
  const { t } = useI18n()
  const printedCode = gateCode || ticketCode
  const facts = [
    { key: 'date', label: t('pages.tickets.pdf.date'), value: date },
    { key: 'venue', label: t('pages.tickets.pdf.venue'), value: venue },
    { key: 'day', label: t('pages.tickets.pdf.day'), value: dayLabel },
  ].filter((fact) => fact.value)
  // «Día 1» en el tipo de entrada y otra vez en la jornada es el mismo dato.
  const typeRepeatsDay =
    accessTitle && dayLabel && dayLabel.toLowerCase().includes(accessTitle.toLowerCase())
  const access = [typeRepeatsDay ? '' : accessTitle, zones].filter(Boolean).join(' · ')

  return (
    <article className="ticket-pdf" data-ticket-sheet>
      <header className="ticket-pdf__hero">
        <img className="ticket-pdf__hero-img" src={heroSrc || fallbackHero} alt="" />
        <div className="ticket-pdf__hero-shade" aria-hidden />
        <div className="ticket-pdf__hero-top">
          <BrandLogo variant="letterhead" height={34} crossOrigin="anonymous" />
          <span className="ticket-pdf__seal">{t('pages.tickets.pdf.eyebrow')}</span>
        </div>
        <div className="ticket-pdf__hero-copy">
          {position ? (
            <p className="ticket-pdf__counter">
              {t('pages.tickets.pdf.counter', { n: position.index, total: position.total })}
            </p>
          ) : null}
          <h1 className="ticket-pdf__title" style={{ fontSize: `${pdfTitleSize(eventTitle)}px` }}>
            {eventTitle}
          </h1>
        </div>
      </header>

      <section className="ticket-pdf__body">
        {facts.length > 0 ? (
          <dl className="ticket-pdf__facts">
            {facts.map((fact) => (
              <div key={fact.key} className={`ticket-pdf__fact ticket-pdf__fact--${fact.key}`}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}

        <div className="ticket-pdf__holder">
          <span className="ticket-pdf__label">{t('pages.tickets.pdf.holder')}</span>
          <p className="ticket-pdf__holder-name">{holder}</p>
          {access ? <p className="ticket-pdf__access">{access}</p> : null}
        </div>
      </section>

      <div className="ticket-pdf__perforation" aria-hidden />

      <section className="ticket-pdf__stub">
        <div className="ticket-pdf__qr-card">
          <div className="ticket-pdf__qr" data-ticket-qr />
          <span className="ticket-pdf__qr-caption">{t('pages.tickets.pdf.scan')}</span>
        </div>

        <div className="ticket-pdf__stub-side">
          {printedCode ? (
            <div className="ticket-pdf__code-block">
              <span className="ticket-pdf__label">{t('pages.tickets.pdf.gateCode')}</span>
              <p className="ticket-pdf__code">{printedCode}</p>
              <p className="ticket-pdf__hint">{t('pages.tickets.pdf.gateHint')}</p>
            </div>
          ) : null}
          <ol className="ticket-pdf__rules">
            <li>{t('pages.tickets.pdf.ruleShow')}</li>
            <li>{t('pages.tickets.pdf.rulePersonal')}</li>
          </ol>
        </div>
      </section>

      <footer className="ticket-pdf__foot">
        <span>{t('pages.tickets.pdf.footer')}</span>
        {ticketCode ? <span className="ticket-pdf__foot-code">{ticketCode}</span> : null}
      </footer>
    </article>
  )
}
