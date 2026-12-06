import { useEffect, useId, useMemo, useState } from 'react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { BRAND } from '../../lib/brand.js'
import { generateCredentialQr, peekCredentialQr } from '../../lib/credentialQr.js'
import { guillocheBand, guillocheRosette, microtextLine } from '../../lib/documentSecurityPattern.js'
import { formatShortDate, formatShortStamp } from '../../lib/format.js'
import OfficialSeal from './OfficialSeal.jsx'
import '../../styles/components/official-document.css'

// Tesela del marco: dos senoides entrelazadas de 18 px que se repiten en
// filas desfasadas. Se calcula una vez: es igual en todos los documentos.
const BAND_TILE = guillocheBand(18, { amplitude: 2.4, wavelength: 18 })

// starts_at/ends_at son timestamptz: se leen en ART. Una fecha sola
// ('YYYY-MM-DD') va por formatShortDate para no correrse de día.
function eventDay(value, locale) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') ? formatShortDate(value, locale) : formatShortStamp(value, locale)
}

function dateRange(startsAt, endsAt, locale) {
  const start = eventDay(startsAt, locale)
  const end = eventDay(endsAt, locale)
  if (start && end && start !== end) return `${start} — ${end}`
  return start || end || ''
}

/**
 * Hoja de un documento oficial (certificado o constancia), lista para la
 * pantalla y para imprimir en A4. Es un papel: se ve igual en tema claro y
 * oscuro, como cualquier documento impreso.
 *
 * Capas de autenticidad, de la más fuerte a la más débil:
 *  1. Código de verificación + QR → verificación en línea (estado actual).
 *  2. Firma Ed25519 del contenido (clave `keyId`).
 *  3. Roseta de guilloché derivada del código, microtexto y sello: visuales.
 */
export default function OfficialDocumentSheet({ document, headingId, print = false, className = '' }) {
  const { locale, t } = useI18n()
  const [qrUrl, setQrUrl] = useState(() => peekCredentialQr(document.verifyUrl))
  const snapshot = document.snapshot ?? {}
  const code = document.verificationCode
  const year = new Date(document.issuedAt).getFullYear() || ''
  const watermark = useMemo(() => guillocheRosette(code, { size: 200 }), [code])
  const micro = useMemo(
    () => microtextLine([t('documents.sheet.microtext'), code, `N.º ${document.serial}`], 900),
    [code, document.serial, t],
  )
  const revoked = Boolean(document.revokedAt)
  const patternId = `official-doc-band-${useId().replace(/:/g, '')}`

  useEffect(() => {
    if (!document.verifyUrl) return undefined
    let cancelled = false
    Promise.resolve(generateCredentialQr(document.verifyUrl))
      .then((url) => {
        if (!cancelled) setQrUrl(url)
      })
      .catch(() => {
        if (!cancelled) setQrUrl(null)
      })
    return () => {
      cancelled = true
    }
  }, [document.verifyUrl])

  const facts = []
  if (snapshot.event) {
    facts.push([t('documents.sheet.event'), snapshot.event.title])
    const dates = dateRange(snapshot.event.startsAt, snapshot.event.endsAt, locale)
    if (dates) facts.push([t('documents.sheet.dates'), dates])
    const place = [snapshot.event.venue, snapshot.event.location].filter(Boolean).join(' · ')
    if (place) facts.push([t('documents.sheet.venue'), place])
  }
  if (snapshot.registration) {
    if (snapshot.registration.division) {
      facts.push([t('documents.sheet.division'), snapshot.registration.division])
    }
    if (snapshot.registration.category) {
      facts.push([t('documents.sheet.category'), snapshot.registration.category])
    }
  }
  if (snapshot.accreditation?.firstCheckInAt) {
    facts.push([
      t('documents.sheet.firstCheckIn'),
      formatShortStamp(snapshot.accreditation.firstCheckInAt, locale),
    ])
  }
  if (snapshot.membership) {
    if (snapshot.membership.memberCode) {
      facts.push([t('documents.sheet.memberCode'), snapshot.membership.memberCode])
    }
    const validity = dateRange(snapshot.membership.startDate, snapshot.membership.expirationDate, locale)
    if (validity) facts.push([t('documents.sheet.validity'), validity])
  }

  return (
    <article
      className={`official-doc ${className}`.trim()}
      data-kind={document.kind}
      data-revoked={revoked || undefined}
      data-print={print ? 'open' : undefined}
      aria-labelledby={headingId}
    >
      <svg className="official-doc__frame" aria-hidden="true" focusable="false">
        <defs>
          <pattern id={patternId} width="18" height="7" patternUnits="userSpaceOnUse">
            {BAND_TILE.map((d, index) => (
              <path key={index} d={d} transform="translate(0 3.5)" />
            ))}
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${patternId})`} />
      </svg>
      <div className="official-doc__paper">
        <p className="official-doc__micro" aria-hidden="true">
          {micro}
        </p>
        <svg className="official-doc__watermark" viewBox="0 0 200 200" aria-hidden="true">
          {watermark.map((d, index) => (
            <path key={index} d={d} />
          ))}
        </svg>

        <header className="official-doc__head">
          <img
            className="official-doc__emblem"
            src={BRAND.logoArgentinaDisplayUrl}
            alt={BRAND.logoArgentinaAlt}
            width="56"
            height="56"
          />
          <div className="official-doc__issuer">
            <p className="official-doc__org">{t('brand.fullName')}</p>
            <p className="official-doc__serial">
              {t('documents.sheet.serial', { serial: document.serial, version: document.version })}
            </p>
          </div>
        </header>

        <h2 id={headingId} className="official-doc__title">
          {t(`documents.kinds.${document.kind}`)}
        </h2>

        <p className="official-doc__lead">{t('documents.sheet.certifies')}</p>
        <p className="official-doc__holder">{snapshot.holder?.fullName}</p>
        {snapshot.holder?.documentSuffix ? (
          <p className="official-doc__holder-id">
            {t('documents.sheet.documentSuffix', { suffix: snapshot.holder.documentSuffix })}
          </p>
        ) : null}
        <p className="official-doc__statement">{t(`documents.statements.${document.kind}`)}</p>

        {facts.length > 0 ? (
          <dl className="official-doc__facts">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        ) : null}

        <footer className="official-doc__foot">
          <OfficialSeal
            seedText={code}
            year={year}
            legend={t('documents.sheet.sealLegend')}
            className="official-doc__seal"
          />
          <div className="official-doc__verify">
            {qrUrl ? (
              <img
                className="official-doc__qr"
                src={qrUrl}
                alt={t('documents.sheet.qrAlt')}
                width="112"
                height="112"
              />
            ) : (
              <span className="official-doc__qr official-doc__qr--empty" aria-hidden="true" />
            )}
            <div>
              <p className="official-doc__verify-label">{t('documents.sheet.verifyLabel')}</p>
              <p className="official-doc__code">{code}</p>
              <p className="official-doc__url">{document.verifyUrl}</p>
            </div>
          </div>
        </footer>

        <div className="official-doc__signature">
          <p>
            {t('documents.sheet.signed', {
              date: formatShortStamp(document.issuedAt, locale),
              keyId: document.keyId,
            })}
          </p>
          <p>{t('documents.sheet.legal')}</p>
        </div>

        {revoked ? (
          <p className="official-doc__stamp" role="note">
            {t(document.superseded ? 'documents.sheet.superseded' : 'documents.sheet.revoked')}
          </p>
        ) : null}
      </div>
    </article>
  )
}
