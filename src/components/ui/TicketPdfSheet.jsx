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
 * entrada de estadio: la portada con el evento y la fecha, el QR grande al
 * centro con su código, el troquel, el titular y la grilla de datos. Cada dato
 * aparece una sola vez. Papel blanco: se imprime sin gastar tinta y se lee
 * igual en un celular. No es UI de la app: se monta fuera de pantalla, se
 * captura y se descarta (ver `ticketPdfService.js`).
 *
 * `seal` es el rótulo de una cortesía ("Invitado especial"): reemplaza a
 * "Entrada oficial" en la portada y es lo mismo que lee Seguridad al escanear.
 * `dayLines` lista cada jornada de un pase de varios días en su renglón.
 * `validityLines` (ticketValidityLines) la reemplaza por la regla de vigencia.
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
  dayLines = [],
  validityLines = [],
  seal = '',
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
  // Bajo el QR va sólo lo que Seguridad acepta dictado: el código XXX-XXX. El
  // número de entrada (TCK-…) el puesto no lo busca; queda abajo, como
  // número. Sin código de puerta (entradas viejas), el QR es la vía y el
  // texto deriva a la mesa.
  const printedCode = gateCode
  // «Día 1» en el tipo de entrada y otra vez en la jornada es el mismo dato.
  const typeRepeatsDay =
    accessTitle && dayLabel && dayLabel.toLowerCase().includes(accessTitle.toLowerCase())
  const lines = dayLines.filter(Boolean)
  // «La entrada dice qué vale»: con las frases de vigencia, la celda dice la
  // regla con los días ("Válida un solo día: sáb 12 o dom 13") en vez de
  // listarlos sueltos, que se leían como un pase para los dos.
  const validity = validityLines.filter(Boolean)
  const dayLinesShown = validity.length ? validity : lines
  // La grilla: solo lo que la entrada trae, nada inventado (sin fila ni asiento).
  const details = [
    {
      key: 'day',
      label: validity.length ? t('pages.tickets.pdf.validity') : t('pages.tickets.pdf.day'),
      value:
        dayLinesShown.length > 1 || validity.length
          ? dayLinesShown.map((line) => (
              <span key={line} className="ticket-pdf__day-line">
                {line}
              </span>
            ))
          : dayLabel,
      wide: dayLinesShown.length > 1 || validity.length > 0,
    },
    { key: 'venue', label: t('pages.tickets.pdf.venue'), value: venue },
    {
      key: 'access',
      label: t('pages.tickets.pdf.access'),
      value: typeRepeatsDay ? '' : accessTitle,
    },
    { key: 'zones', label: t('pages.tickets.pdf.zones'), value: zones },
  ].filter((cell) => cell.value)
  const counter = position
    ? t('pages.tickets.pdf.counter', { n: position.index, total: position.total })
    : ''

  return (
    <article
      className={`ticket-pdf ticket-pdf--ticket${seal ? ' ticket-pdf--courtesy' : ''}`}
      data-ticket-sheet
    >
      <p className="ticket-pdf__running">
        <span>{t('pages.tickets.pdf.footer')}</span>
        {counter ? <span className="ticket-pdf__counter">{counter}</span> : null}
      </p>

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
            <span className="ticket-pdf__seal">{seal || t('pages.tickets.pdf.eyebrow')}</span>
          </div>
          <div className="ticket-pdf__banner-copy">
            <h1
              className="ticket-pdf__banner-title"
              style={{ fontSize: `${pdfTitleSize(eventTitle)}px` }}
            >
              {eventTitle}
            </h1>
            {date ? <p className="ticket-pdf__banner-date">{date}</p> : null}
          </div>
        </div>

        <section className="ticket-pdf__scan">
          <div className="ticket-pdf__qr" data-ticket-qr />
          {printedCode ? <p className="ticket-pdf__code">{printedCode}</p> : null}
          <p className="ticket-pdf__code-hint">
            {printedCode ? t('pages.tickets.pdf.gateHint') : t('pages.tickets.pdf.noGateCodeHint')}
          </p>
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
            {details.map((cell) => (
              <div
                key={cell.key}
                className={`ticket-pdf__cell ticket-pdf__cell--${cell.key}${cell.wide ? ' ticket-pdf__cell--wide' : ''}`}
              >
                <dt>{cell.label}</dt>
                <dd>{cell.value}</dd>
              </div>
            ))}
          </dl>

          {ticketCode ? (
            <p className="ticket-pdf__number">
              {t('pages.tickets.pdf.ticketNumber')}{' '}
              <span className="ticket-pdf__number-value">{ticketCode}</span>
            </p>
          ) : null}
        </section>
      </div>

      {/* Para quien recibe la entrada reenviada y nunca usó el sitio. */}
      <p className="ticket-pdf__rules">
        {t('pages.tickets.pdf.stepShow')} {t('pages.tickets.pdf.rulePersonal')}
      </p>
    </article>
  )
}
