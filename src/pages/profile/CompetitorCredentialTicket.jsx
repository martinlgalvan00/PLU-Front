import { QrCode } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import '../../styles/components/luxe-palette.css'
import '../../styles/components/credential-door-pass.css'
import CredentialPdfStage from '../../components/ui/CredentialPdfStage.jsx'
import CredentialDownloadButtons from './CredentialDownloadButtons.jsx'
import { describeAthleteCredential } from '../../lib/athleteCredential.js'
import { credentialDisplayCode } from '../../lib/credentialQr.js'
import { competitorFacts } from '../../lib/doorPass.js'
import { formatShortDate } from '../../lib/format.js'
import { useAthleteCredentialQr } from '../../hooks/useAthleteCredentialQr.js'
import { useAthleteDoorCode } from '../../hooks/useAthleteDoorCode.js'
import { useCompetitorCredentialExport } from '../../hooks/useCompetitorCredentialExport.js'

/**
 * La credencial de competidor en Mis tickets: el torneo, cuándo compite (día,
 * tanda, inicio y plataforma) y las mismas descargas que Mi QR. Es otra puerta
 * a la misma credencial, no otra credencial: mismo QR, mismo PDF, misma imagen.
 * Sin torneo confirmado y vigente no hay QR (`describeAthleteCredential`), y
 * la tarjeta no aparece.
 */
export default function CompetitorCredentialTicket({
  athlete,
  membership = null,
  latestMembership = null,
  registrations = [],
  events = [],
  onOpenCredential,
}) {
  const { t, locale } = useI18n()
  const credential = describeAthleteCredential({
    athlete,
    membership,
    latestMembership,
    registrations,
    events,
  })
  const { hasCredential, primaryMeet, credentialCode } = credential
  const doorCode = useAthleteDoorCode(hasCredential ? athlete?.credentialToken : null)
  const { qrSrc, qrFailed } = useAthleteCredentialQr(hasCredential ? credentialCode : null)
  const memberCode = membership?.memberCode ?? latestMembership?.memberCode
  const displayCode = credentialDisplayCode(memberCode ?? credentialCode)
  const validUntil = membership?.expirationDate
    ? formatShortDate(membership.expirationDate, locale)
    : null
  const seasonYear =
    membership?.year ??
    membership?.startDate?.slice(0, 4) ??
    membership?.expirationDate?.slice(0, 4) ??
    String(new Date().getFullYear())

  const exporter = useCompetitorCredentialExport({
    athlete,
    primaryMeet,
    statusKey: credential.statusKey,
    credentialCode,
    displayCode,
    memberCode,
    qrSrc,
    doorCode,
    validUntil,
    seasonYear,
  })

  if (!hasCredential || !primaryMeet) return null

  const facts = competitorFacts(primaryMeet, { locale, labels: exporter.scheduleLabels })
  const slots = facts?.slots ?? []
  const competing = [facts?.division, ...(facts?.categories ?? [])].filter(Boolean).join(' · ')

  return (
    <article
      className="account-competitor-pass account-luxe"
      aria-labelledby="account-competitor-pass-title"
    >
      <header className="account-competitor-pass__head">
        <span className="account-competitor-pass__eyebrow">
          {t('account.tickets.competitor.eyebrow')}
        </span>
        <h3 id="account-competitor-pass-title" className="account-competitor-pass__title">
          {primaryMeet.event}
        </h3>
        {competing ? <p className="account-competitor-pass__meta">{competing}</p> : null}
      </header>

      <div className="account-competitor-pass__body">
        <div className="account-competitor-pass__qr">
          {qrSrc ? (
            <img
              src={qrSrc}
              alt={t('account.tickets.competitor.qrAlt', { name: athlete?.fullName ?? '' })}
              width={148}
              height={148}
            />
          ) : (
            <span className="account-competitor-pass__qr-empty" aria-hidden>
              <QrCode size={40} />
            </span>
          )}
        </div>
        {slots.length > 0 ? (
          <dl className="account-competitor-pass__slots">
            {slots.map((slot) => (
              <div key={slot.key} className="account-competitor-pass__slot">
                <dt>{slot.label}</dt>
                <dd>
                  <strong>{slot.value}</strong>
                  {slot.note ? <span>{slot.note}</span> : null}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="account-competitor-pass__tbd">{t('account.qr.door.scheduleTbd')}</p>
        )}
      </div>

      {qrFailed ? <p className="account-qr__error">{t('account.qr.generateError')}</p> : null}
      <CredentialDownloadButtons
        downloadState={exporter.downloadState}
        onDownload={exporter.downloadImage}
        onDownloadIntent={exporter.primeImage}
        onDownloadPdf={exporter.downloadPdf}
        pdfState={exporter.pdfState}
        qrReady={Boolean(qrSrc)}
        t={t}
      />
      {onOpenCredential ? (
        <button type="button" className="account-qr__link" onClick={onOpenCredential}>
          {t('account.tickets.competitor.open')}
        </button>
      ) : null}
      <CredentialPdfStage pdf={exporter.pdf} />
    </article>
  )
}
