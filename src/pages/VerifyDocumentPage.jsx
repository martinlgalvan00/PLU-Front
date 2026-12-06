import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, HelpCircle, ShieldAlert, WifiOff, XCircle } from 'lucide-react'
import { useI18n } from '../i18n/I18nProvider.jsx'
import { BRAND } from '../lib/brand.js'
import { formatShortDate, formatShortStamp } from '../lib/format.js'
import {
  normalizeDocumentCode,
  verifyOfficialDocument,
} from '../services/officialDocumentService.js'
import '../styles/pages/verify-document.css'

/**
 * Verificación pública de un documento oficial: destino del QR impreso en
 * certificados, constancias y listados de contingencia.
 *
 * Orden de lectura: veredicto → qué documento es → a quién y de qué evento →
 * detalle técnico. El veredicto combina ícono, título y texto; nunca solo
 * color. Un fallo de red no se presenta como documento falso.
 */

const TONE = {
  valid: { tone: 'ok', Icon: CheckCircle2 },
  subject_changed: { tone: 'warn', Icon: AlertTriangle },
  expired: { tone: 'warn', Icon: AlertTriangle },
  superseded: { tone: 'warn', Icon: AlertTriangle },
  revoked: { tone: 'bad', Icon: XCircle },
  signature_invalid: { tone: 'bad', Icon: ShieldAlert },
  not_found: { tone: 'neutral', Icon: HelpCircle },
  error: { tone: 'neutral', Icon: WifiOff },
}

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

export default function VerifyDocumentPage({ code: initialCode = '' }) {
  const { locale, t } = useI18n()
  const inputId = useId()
  const verdictRef = useRef(null)
  // Solo se lleva el foco al veredicto cuando lo pidió la persona desde el
  // formulario: al llegar por el QR no hay nada que anunciar fuera de orden.
  const focusVerdict = useRef(false)
  const [input, setInput] = useState(initialCode)
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)

  const verify = useCallback(async (value) => {
    setBusy(true)
    try {
      setResult(await verifyOfficialDocument(value))
    } catch {
      setResult({ status: 'error' })
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    if (initialCode) void verify(initialCode)
  }, [initialCode, verify])

  useEffect(() => {
    if (result && focusVerdict.current) verdictRef.current?.focus()
  }, [result])

  function submit(event) {
    event.preventDefault()
    focusVerdict.current = true
    const normalized = normalizeDocumentCode(input)
    if (!normalized) {
      setResult({ status: 'not_found', malformed: true })
      return
    }
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      window.history.replaceState(null, '', `/verificar/${normalized}`)
    }
    void verify(normalized)
  }

  const meta = result ? (TONE[result.status] ?? TONE.error) : null
  const facts = []
  if (result?.kind) facts.push([t('documents.verify.kind'), t(`documents.kinds.${result.kind}`)])
  if (result?.serial) facts.push([t('documents.verify.serial'), `N.º ${result.serial} · v${result.version}`])
  if (result?.holder?.name) facts.push([t('documents.verify.holder'), result.holder.name])
  if (result?.event?.title) {
    facts.push([t('documents.verify.event'), result.event.title])
    const dates = dateRange(result.event.startsAt, result.event.endsAt, locale)
    if (dates) facts.push([t('documents.verify.dates'), dates])
  }
  if (result?.registration?.category || result?.registration?.division) {
    facts.push([
      t('documents.verify.category'),
      [result.registration.division, result.registration.category].filter(Boolean).join(' · '),
    ])
  }
  if (result?.accreditation?.firstCheckInAt) {
    facts.push([t('documents.verify.firstCheckIn'), formatShortStamp(result.accreditation.firstCheckInAt, locale)])
  }
  if (result?.membership) {
    facts.push([
      t('documents.verify.validity'),
      dateRange(result.membership.startDate, result.membership.expirationDate, locale),
    ])
  }
  if (result?.list) {
    facts.push([t('documents.verify.partition'), result.list.partition])
    facts.push([t('documents.verify.rows'), String(result.list.rowCount)])
    facts.push([t('documents.verify.cutoff'), formatShortStamp(result.list.cutoffAt, locale)])
  }
  if (result?.issuedAt) facts.push([t('documents.verify.issued'), formatShortStamp(result.issuedAt, locale)])

  return (
    <main className="verify-doc">
      <div className="verify-doc__panel">
        <header className="verify-doc__brand">
          <img src={BRAND.logoArgentinaDisplayUrl} alt={BRAND.logoArgentinaAlt} width="44" height="44" />
          <div>
            <p className="verify-doc__org">{t('brand.fullName')}</p>
            <h1 className="verify-doc__title">{t('documents.verify.title')}</h1>
          </div>
        </header>

        <form className="verify-doc__form" onSubmit={submit} noValidate>
          <label htmlFor={inputId}>{t('documents.verify.codeLabel')}</label>
          <div className="verify-doc__row">
            <input
              id={inputId}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck="false"
              inputMode="text"
              maxLength={24}
              placeholder="XXXX-XXXX-XXXX-XXXX"
              aria-describedby={`${inputId}-hint`}
            />
            <button type="submit" className="btn btn--primary" disabled={busy} aria-busy={busy || undefined}>
              {t(busy ? 'documents.verify.checking' : 'documents.verify.submit')}
            </button>
          </div>
          <p id={`${inputId}-hint`} className="verify-doc__hint">
            {t('documents.verify.codeHint')}
          </p>
        </form>

        {result && meta ? (
          <section
            ref={verdictRef}
            tabIndex={-1}
            className="verify-doc__verdict"
            data-tone={meta.tone}
            aria-live="polite"
          >
            <div className="verify-doc__verdict-head">
              <meta.Icon size={28} aria-hidden />
              <div>
                <h2>{t(`documents.verify.status.${result.status}.title`)}</h2>
                <p>
                  {result.malformed
                    ? t('documents.verify.malformed')
                    : t(`documents.verify.status.${result.status}.body`)}
                </p>
                {result.revokedReason ? (
                  <p className="verify-doc__reason">
                    {t('documents.verify.revokedOn', {
                      date: formatShortStamp(result.revokedAt, locale),
                      reason: result.revokedReason,
                    })}
                  </p>
                ) : null}
              </div>
            </div>

            {facts.length > 0 ? (
              <dl className="verify-doc__facts">
                {facts.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}

            {result.signature ? (
              <p className="verify-doc__technical">
                {t(result.signature.valid ? 'documents.verify.signatureOk' : 'documents.verify.signatureBad', {
                  keyId: result.keyId,
                })}
              </p>
            ) : null}
          </section>
        ) : null}

        <footer className="verify-doc__footer">
          <p>{t('documents.verify.notAPass')}</p>
          <p>{t('documents.verify.privacy')}</p>
        </footer>
      </div>
    </main>
  )
}
