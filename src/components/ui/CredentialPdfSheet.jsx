import '../../styles/components/ticket-pdf-sheet.css'
import '../../styles/components/credential-pdf-sheet.css'
import { BadgeCheck, UserRound } from 'lucide-react'
import BrandLogo from './BrandLogo.jsx'
import fallbackHero from '../../assets/DSC00286-display.jpg'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { pdfTitleSize } from '../../lib/ticketPdf.js'

/**
 * CredentialPdfSheet — PLU ARG
 *
 * La credencial de atleta en una hoja A4 (794×1123 px a 96 dpi), con la misma
 * anatomía de entrada de estadio que `TicketPdfSheet`: titular y temporada
 * arriba, y una tarjeta con portada, el QR grande al centro con el código para
 * dictar, el troquel y la grilla de datos. Reusa sus estilos (`ticket-pdf`) para
 * que entrada y credencial se lean como la misma familia de documentos.
 *
 * Como la hoja de la entrada, no es UI de la app: se monta fuera de pantalla,
 * `ticketPdfService.js` la rasteriza y estampa el QR como vectores sobre
 * `[data-ticket-qr]`, y se descarta.
 *
 * Lleva el QR de ingreso: es privada, igual que la imagen para el teléfono.
 *
 * Con un torneo por delante, la portada lleva el nombre del evento y, debajo
 * del troquel, va cuándo compite. Con la grilla cargada son casilleros de pase
 * de embarque (`slots`: Día 1 · Ronda 3.A · Inicio 14:00 · Plataforma 1, de
 * `competitionSlots`), lo primero que el atleta busca en la hoja. Sin día
 * asignado todavía queda el renglón `schedule` con "A confirmar".
 */
export default function CredentialPdfSheet({
  name = '',
  season = '',
  memberCode = '',
  spokenCode = '',
  spokenKind = null,
  status = '',
  validUntil = '',
  eventTitle = '',
  division = '',
  categories = '',
  schedule = '',
  sessionDetail = '',
  slots = [],
  heroSrc = null,
}) {
  const { t } = useI18n()
  const printedCode = spokenCode || memberCode
  const details = [
    { key: 'status', label: t('account.qr.pdf.status'), value: status },
    { key: 'valid', label: t('account.qr.pdf.validUntil'), value: validUntil },
    { key: 'division', label: t('account.qr.pdf.division'), value: division },
    { key: 'category', label: t('account.qr.pdf.category'), value: categories },
  ].filter((cell) => cell.value)
  // Con torneo, la portada es la del evento: la hoja se lee como su pase.
  const bannerTitle = eventTitle
    ? eventTitle
    : season
      ? t('account.qr.pdf.bannerSeason', { year: season })
      : t('account.qr.pdf.banner')
  const lineup = eventTitle && slots.length > 0 ? slots : null

  return (
    <article
      className={`ticket-pdf ticket-pdf--credential${eventTitle ? ' ticket-pdf--credential-meet' : ''}`}
      data-ticket-sheet
    >
      <p className="ticket-pdf__running">
        <span>{t('account.qr.pdf.eyebrow')}</span>
      </p>

      <header className="ticket-pdf__head">
        <h1 className={`ticket-pdf__title${name.length > 34 ? ' ticket-pdf__title--long' : ''}`}>
          {name}
        </h1>
        <p className="ticket-pdf__date">{t('account.qr.pdf.subtitle')}</p>
      </header>

      <div className="ticket-pdf__card">
        <div className="ticket-pdf__banner">
          {/* Fondo y no <img>: html2canvas ignora object-fit (ver TicketPdfSheet). */}
          <div
            className="ticket-pdf__banner-img"
            style={{ backgroundImage: `url("${heroSrc || fallbackHero}")` }}
            data-pdf-bg={heroSrc || fallbackHero}
            aria-hidden
          />
          <div className="ticket-pdf__banner-shade" aria-hidden />
          <div className="ticket-pdf__banner-top">
            <BrandLogo variant="argentina" height={54} crossOrigin="anonymous" />
            <span className="ticket-pdf__seal">{t('account.qr.pdf.seal')}</span>
          </div>
          <p
            className="ticket-pdf__banner-title"
            style={{ fontSize: `${pdfTitleSize(bannerTitle)}px` }}
          >
            {bannerTitle}
          </p>
        </div>

        <section className="ticket-pdf__scan">
          <div className="ticket-pdf__qr" data-ticket-qr />
          {printedCode ? <p className="ticket-pdf__code">{printedCode}</p> : null}
          <p className="ticket-pdf__code-hint">
            {/* Sin código de puerta ni de socio no hay número que mostrar: el
                texto deriva a la mesa con el DNI en vez de "este número". */}
            {!printedCode
              ? t('account.qr.pdf.noCodeHint')
              : !spokenCode
                ? t('account.qr.pdf.codeHint')
                : spokenKind === 'member'
                  ? t('account.qr.pdf.memberSpokenHint')
                  : t('account.qr.pdf.spokenHint')}
          </p>
        </section>

        <div className="ticket-pdf__perforation" aria-hidden />

        {lineup ? (
          <section className="ticket-pdf__lineup" aria-label={t('account.qr.door.facts.schedule')}>
            <dl
              className="ticket-pdf__lineup-grid"
              style={{ gridTemplateColumns: `repeat(${lineup.length}, minmax(0, 1fr))` }}
            >
              {lineup.map((slot) => (
                <div key={slot.key} className={`ticket-pdf__slot ticket-pdf__slot--${slot.key}`}>
                  <dt>{slot.label}</dt>
                  <dd>
                    <span className="ticket-pdf__slot-value">{slot.value}</span>
                    {slot.note ? <span className="ticket-pdf__slot-note">{slot.note}</span> : null}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}

        <section className="ticket-pdf__info">
          <dl className="ticket-pdf__holder">
            <div className="ticket-pdf__holder-row">
              <UserRound size={22} strokeWidth={1.8} aria-hidden />
              <dt>{t('account.qr.pdf.athlete')}</dt>
              <dd className="ticket-pdf__holder-name">{name}</dd>
            </div>
            {memberCode ? (
              <div className="ticket-pdf__holder-row">
                <BadgeCheck size={22} strokeWidth={1.8} aria-hidden />
                <dt>{t('account.qr.pdf.memberCode')}</dt>
                <dd className="ticket-pdf__holder-doc">{memberCode}</dd>
              </div>
            ) : null}
          </dl>

          <dl className="ticket-pdf__details">
            {eventTitle && !lineup ? (
              <div className="ticket-pdf__cell ticket-pdf__cell--schedule">
                <dt>{t('account.qr.door.facts.schedule')}</dt>
                <dd>
                  {schedule || t('account.qr.door.scheduleTbd')}
                  {sessionDetail ? (
                    <span className="ticket-pdf__schedule-detail">{sessionDetail}</span>
                  ) : null}
                </dd>
              </div>
            ) : null}
            {details.map((cell) => (
              <div key={cell.key} className={`ticket-pdf__cell ticket-pdf__cell--${cell.key}`}>
                <dt>{cell.label}</dt>
                <dd>{cell.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>

      <p className="ticket-pdf__rules">
        {t('account.qr.pdf.stepShow')} {t('account.qr.pdf.rulePersonal')}
      </p>

      <footer className="ticket-pdf__foot">{t('account.qr.imageOrg')}</footer>
    </article>
  )
}
