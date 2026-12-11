import { useEffect, useState, useSyncExternalStore } from 'react'
import { QrCode, WifiOff, X } from 'lucide-react'
import CredentialQr from './CredentialQr.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import useModalDialog from '../../hooks/useModalDialog.js'
import { generateCredentialQr } from '../../lib/credentialQr.js'
import { readOfflinePassCopy, subscribeOfflinePassCopy } from '../../lib/offlinePassCopy.js'
import '../../styles/components/offline-pass.css'

function subscribeOnline(listener) {
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}

function useOnline() {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine !== false,
    () => true,
  )
}

// Medianoche de Argentina (UTC−3, sin horario de verano).
function msToArgentinaMidnight(now = Date.now()) {
  const date = new Date(now)
  let at = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 3, 0, 0)
  if (at <= now) at += 24 * 60 * 60 * 1000
  return at - now
}

/**
 * La copia como estado: se relee cuando se guarda, se borra o vence, y a la
 * medianoche de Argentina. Con la hoja abierta de un día para el otro, el
 * pase de 1 día ya usado tiene que salir de la copia sin esperar otro guardado.
 */
function useOfflinePassCopy() {
  const [copy, setCopy] = useState(() => readOfflinePassCopy())
  useEffect(() => subscribeOfflinePassCopy(() => setCopy(readOfflinePassCopy())), [])
  useEffect(() => {
    let timer = 0
    const schedule = () => {
      timer = window.setTimeout(() => {
        setCopy(readOfflinePassCopy())
        schedule()
      }, msToArgentinaMidnight() + 2_000)
    }
    schedule()
    return () => window.clearTimeout(timer)
  }, [])
  return copy
}

function formatSavedAt(iso, locale) {
  const date = new Date(iso ?? '')
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(date)
}

function OfflinePassQr({ qrText }) {
  const [state, setState] = useState({ src: null, failed: false })
  useEffect(() => {
    let cancelled = false
    generateCredentialQr(qrText)
      .then((src) => {
        if (!cancelled) setState({ src, failed: false })
      })
      .catch(() => {
        if (!cancelled) setState({ src: null, failed: true })
      })
    return () => {
      cancelled = true
    }
  }, [qrText])
  return <CredentialQr src={state.src} failed={state.failed} size="fill" instant className="offline-pass__qr" />
}

function OfflinePassCard({ kicker, title, holder, detail, gateCode, qrText, note = null }) {
  const { t } = useI18n()
  return (
    <li className="offline-pass__card">
      <header className="offline-pass__card-head">
        <span className="offline-pass__kicker">{kicker}</span>
        {title ? <h3 className="offline-pass__title">{title}</h3> : null}
        {holder ? <p className="offline-pass__holder">{holder}</p> : null}
        {detail ? <p className="offline-pass__detail">{detail}</p> : null}
        {note ? <p className="offline-pass__detail">{note}</p> : null}
      </header>
      <div className="offline-pass__qr-frame">
        <OfflinePassQr qrText={qrText} />
      </div>
      {gateCode ? (
        <p className="offline-pass__gate">
          <span className="offline-pass__gate-code">{gateCode}</span>
          <span className="offline-pass__gate-hint">{t('offlinePass.gateHint')}</span>
        </p>
      ) : null}
    </li>
  )
}

function OfflinePassSheet({ copy, onClose }) {
  const { t, locale } = useI18n()
  const { panelRef, initialFocusRef, onKeyDown } = useModalDialog({ onClose })
  const savedAt = formatSavedAt(copy.savedAt, locale)
  return (
    <div className="offline-pass" role="presentation">
      <div
        ref={panelRef}
        className="offline-pass__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="offline-pass-title"
        onKeyDown={onKeyDown}
      >
        <header className="offline-pass__head">
          <div>
            <h2 id="offline-pass-title" className="offline-pass__heading">
              {t('offlinePass.title')}
            </h2>
            {savedAt ? (
              <p className="offline-pass__saved">{t('offlinePass.savedAt', { when: savedAt })}</p>
            ) : null}
          </div>
          <button
            ref={initialFocusRef}
            type="button"
            className="offline-pass__close"
            onClick={onClose}
            aria-label={t('offlinePass.close')}
          >
            <X size={18} aria-hidden />
          </button>
        </header>
        <ul className="offline-pass__list">
          {copy.athlete ? (
            <OfflinePassCard
              kicker={t('offlinePass.athleteKicker')}
              title={copy.athlete.eventTitle}
              holder={copy.athlete.name}
              detail={copy.athlete.memberCode ? t('offlinePass.memberCode', { code: copy.athlete.memberCode }) : null}
              gateCode={copy.athlete.gateCode}
              qrText={copy.athlete.qrText}
            />
          ) : null}
          {copy.tickets.map((ticket) => (
            <OfflinePassCard
              key={ticket.id}
              kicker={t('offlinePass.ticketKicker')}
              title={ticket.eventTitle}
              holder={ticket.attendeeName}
              detail={[ticket.ticketTypeName, ticket.gateCode ? null : ticket.ticketCode].filter(Boolean).join(' · ')}
              gateCode={ticket.gateCode}
              qrText={ticket.qrText}
              note={
                ticket.validityMode === 'first_entry_day'
                  ? ticket.accessActivatedAt
                    ? t('offlinePass.oneDayLocked')
                    : t('offlinePass.oneDayPending')
                  : null
              }
            />
          ))}
        </ul>
        <p className="offline-pass__note">{t('offlinePass.staleNote')}</p>
      </div>
    </div>
  )
}

/**
 * Sin sesión cargada (sin señal la app no puede pedirla, o venció) y con una
 * copia guardada en este teléfono: un botón abre el QR para la puerta. Con la
 * sesión cargada no aparece: Mi QR y Mis entradas ya lo muestran.
 */
export default function OfflinePassLauncher({ session = null, sessionPending = false }) {
  const { t } = useI18n()
  const copy = useOfflinePassCopy()
  const online = useOnline()
  const [open, setOpen] = useState(false)
  const visible = !session && !sessionPending && Boolean(copy)

  useEffect(() => {
    if (!visible) setOpen(false)
  }, [visible])

  if (!visible) return null
  return (
    <>
      <button
        type="button"
        className={`offline-pass-launcher${online ? '' : ' offline-pass-launcher--offline'}`}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
      >
        {online ? <QrCode size={18} aria-hidden /> : <WifiOff size={18} aria-hidden />}
        <span>
          {online ? t('offlinePass.launcher') : t('offlinePass.launcherOffline')}
        </span>
      </button>
      {open ? <OfflinePassSheet copy={copy} onClose={() => setOpen(false)} /> : null}
    </>
  )
}
