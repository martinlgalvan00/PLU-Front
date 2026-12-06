import '../styles/pages/admin.css'
import '../styles/pages/checkin-app.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  CircleAlert,
  LockKeyhole,
  LogOut,
  ScanLine,
  ShieldCheck,
  WifiOff,
} from 'lucide-react'
import AdminQrScanner from '../components/admin/AdminQrScanner.jsx'
import CheckInExitDialog from '../components/admin/CheckInExitDialog.jsx'
import SecurityStationResult from '../components/admin/SecurityStationResult.jsx'
import BrandLogo from '../components/ui/BrandLogo.jsx'
import LanguageToggle from '../components/ui/LanguageToggle.jsx'
import ThemeToggle from '../components/ui/ThemeToggle.jsx'
import { useI18n } from '../i18n/I18nProvider.jsx'
import { installCheckinAudioUnlock, playCheckinFeedback } from '../lib/checkinFeedback.js'
import { setDoorBusy } from '../lib/doorActivity.js'
import { doorNow } from '../lib/doorClock.js'
import {
  loadSecurityStation,
  normalizeStationScan,
  resolveStationReplay,
  scanSecurityStation,
  securityStationAccessError,
} from '../services/securityStation.js'
import { openTurnstile } from '../services/turnstileBridge.js'

const ACCESS_REFRESH_MS = 60_000
// El resultado (con el nombre y la foto de quien pasó) no queda en pantalla
// para el siguiente de la fila: vuelve a "Listo" si nadie escanea.
const RESULT_CLEAR_MS = 8_000
const NO_SCAN = { outcome: null, person: null, previous: null }

export default function SecurityStationPage({
  eventSlug,
  zoneName,
  kiosk = false,
  onExit,
  onReauthenticate,
}) {
  const { t } = useI18n()
  const [access, setAccess] = useState('loading')
  const [online, setOnline] = useState(() => navigator.onLine)
  const [scan, setScan] = useState(NO_SCAN)
  const [scanId, setScanId] = useState(0)
  const [busy, setBusy] = useState(false)
  const [gate, setGate] = useState('idle')
  const [exitOpen, setExitOpen] = useState(false)
  const activeRef = useRef(false)
  const scanningRef = useRef(false)
  const pendingScanRef = useRef(null)
  const refreshingRef = useRef(false)
  const lockedRef = useRef(false)
  const closesAtRef = useRef(null)
  const closeTimerRef = useRef(null)
  const clearTimerRef = useRef(null)

  const showScan = useCallback((next) => {
    clearTimeout(clearTimerRef.current)
    setScan(next)
    if (!next.outcome) return
    setScanId((id) => id + 1)
    clearTimerRef.current = setTimeout(() => setScan(NO_SCAN), RESULT_CLEAR_MS)
  }, [])

  const lockStation = useCallback((reason) => {
    lockedRef.current = true
    clearTimeout(closeTimerRef.current)
    clearTimeout(clearTimerRef.current)
    setScan(NO_SCAN)
    setGate('idle')
    setAccess(reason)
  }, [])

  const updateDeadline = useCallback(
    (closesAt) => {
      clearTimeout(closeTimerRef.current)
      closesAtRef.current = closesAt ? Date.parse(closesAt) : null
      if (closesAtRef.current === null) return
      const checkDeadline = () => {
        const remaining = closesAtRef.current - doorNow()
        if (remaining <= 0) lockStation('closed')
        else closeTimerRef.current = setTimeout(checkDeadline, Math.min(remaining, 2_147_483_647))
      }
      checkDeadline()
    },
    [lockStation],
  )

  const refresh = useCallback(async () => {
    if (lockedRef.current || refreshingRef.current || scanningRef.current || !navigator.onLine)
      return
    refreshingRef.current = true
    try {
      const data = await loadSecurityStation(eventSlug)
      if (!activeRef.current || lockedRef.current) return
      updateDeadline(data.closesAt)
      if (!lockedRef.current) setAccess('ready')
    } catch (error) {
      if (!activeRef.current || lockedRef.current) return
      const reason = securityStationAccessError(error)
      if (reason) lockStation(reason)
      else setAccess((current) => (current === 'ready' ? current : 'unavailable'))
    } finally {
      refreshingRef.current = false
    }
  }, [eventSlug, lockStation, updateDeadline])

  useEffect(() => {
    activeRef.current = true
    installCheckinAudioUnlock()
    void import('../lib/offlineCheckinDb.js')
      .then(({ purgeDoorAllowlists }) => purgeDoorAllowlists(eventSlug))
      .catch(() => {})
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    const onConnectivity = () => {
      setOnline(navigator.onLine)
      if (navigator.onLine) void refresh()
      else {
        clearTimeout(clearTimerRef.current)
        setScan(NO_SCAN)
      }
    }
    void refresh()
    const heartbeat = setInterval(onVisible, ACCESS_REFRESH_MS)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onConnectivity)
    window.addEventListener('offline', onConnectivity)
    return () => {
      activeRef.current = false
      clearTimeout(closeTimerRef.current)
      clearTimeout(clearTimerRef.current)
      clearInterval(heartbeat)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onConnectivity)
      window.removeEventListener('offline', onConnectivity)
    }
  }, [eventSlug, refresh])

  useEffect(() => {
    setDoorBusy(busy)
    return () => setDoorBusy(false)
  }, [busy])

  const pulseTurnstile = useCallback(async () => {
    setGate('opening')
    const pulse = await openTurnstile()
    if (activeRef.current && !lockedRef.current) setGate(pulse.opened ? 'idle' : 'failed')
  }, [])

  const handleScan = useCallback(
    async (code, feedback) => {
      if (scanningRef.current || lockedRef.current || access !== 'ready' || !navigator.onLine)
        return
      if (closesAtRef.current !== null && closesAtRef.current <= doorNow()) {
        lockStation('closed')
        return
      }
      scanningRef.current = true
      setBusy(true)
      setGate('idle')
      try {
        const result = resolveStationReplay(
          await scanSecurityStation(eventSlug, code),
          pendingScanRef.current,
          code,
        )
        pendingScanRef.current = null
        if (!activeRef.current || lockedRef.current) return
        updateDeadline(result.closesAt)
        if (lockedRef.current) return
        showScan(normalizeStationScan(result))
        playCheckinFeedback(
          result.outcome === 'checked_in' ? 'checkin_ok' : result.outcome,
          feedback,
        )
        if (kiosk && result.outcome === 'checked_in') await pulseTurnstile()
      } catch (error) {
        if (!activeRef.current || lockedRef.current) return
        const reason = securityStationAccessError(error)
        const outcome =
          error.status === 429 ? 'rate_limited' : error.status === 400 ? 'invalid' : 'uncertain'
        // El ingreso pudo haberse acreditado igual: se recuerda el código para
        // reconocerlo cuando la persona lo vuelva a mostrar.
        pendingScanRef.current = outcome === 'uncertain' ? { code, at: Date.now() } : null
        if (reason) lockStation(reason)
        else showScan({ ...NO_SCAN, outcome })
      } finally {
        scanningRef.current = false
        if (activeRef.current) setBusy(false)
      }
    },
    [access, eventSlug, kiosk, lockStation, pulseTurnstile, showScan, updateDeadline],
  )

  const accessClosed = access === 'closed' || access === 'session_expired'
  const scannerVisible = access === 'ready' && online
  const status = accessClosed ? access : !online ? 'offline' : (scan.outcome ?? access)
  const showPerson = Boolean(scan.outcome) && status === scan.outcome
  const customStatus = [
    'closed',
    'loading',
    'offline',
    'ready',
    'unavailable',
    'uncertain',
  ].includes(status)
  const passed = status === 'checked_in'
  const waiting = status === 'ready' || status === 'loading'
  const StatusIcon = passed
    ? CheckCircle2
    : accessClosed
      ? LockKeyhole
      : status === 'offline'
        ? WifiOff
        : waiting
          ? ScanLine
          : CircleAlert

  return (
    <div className="checkin-app checkin-app--station">
      <header className="checkin-app__top">
        <div className="checkin-app__brand">
          <BrandLogo variant="argentina" height={28} />
          {/* La puerta asignada es lo que el personal necesita confirmar de un
              vistazo; "Área de seguridad" queda como rótulo. */}
          <div className="checkin-app__brand-copy">
            <span className="checkin-app__station-area">{t('securityGate.areaLabel')}</span>
            <strong>{zoneName || t('securityGate.station.title')}</strong>
          </div>
        </div>
        <div className="checkin-app__top-actions">
          <LanguageToggle compact />
          <ThemeToggle compact />
          <button
            type="button"
            className="checkin-app__exit"
            onClick={() => setExitOpen(true)}
            aria-label={t('admin.checkinApp.exit')}
          >
            <LogOut size={16} aria-hidden />
            <span>{t('admin.checkinApp.exit')}</span>
          </button>
        </div>
      </header>
      <main className="checkin-app__station">
        <h1 className="visually-hidden">
          <ShieldCheck size={22} aria-hidden />
          {t('securityGate.station.title')}
        </h1>
        <SecurityStationResult
          status={status}
          Icon={StatusIcon}
          label={t(
            customStatus
              ? `securityGate.station.${status}`
              : `admin.checkin.scanner.outcome.${status}`,
          )}
          person={showPerson ? scan.person : null}
          previous={showPerson ? scan.previous : null}
          scanId={showPerson ? scanId : 0}
          clearMs={showPerson ? RESULT_CLEAR_MS : 0}
        />
        {online && access === 'unavailable' && (
          <button type="button" className="btn btn--primary" onClick={() => void refresh()}>
            {t('admin.checkin.scanner.retry')}
          </button>
        )}
        {access === 'session_expired' && onReauthenticate && (
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => onReauthenticate(eventSlug)}
          >
            {t('securityGate.submit')}
          </button>
        )}
        {scannerVisible && gate === 'failed' && (
          <div className="checkin-app__station-gate">
            <p role="alert">{t('securityGate.station.turnstileFailed')}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void pulseTurnstile()}>
              {t('securityGate.station.retryTurnstile')}
            </button>
          </div>
        )}
        {scannerVisible && (
          <AdminQrScanner
            busy={busy || gate === 'opening'}
            compact
            holdRepeat
            privateStation
            onScan={handleScan}
          />
        )}
      </main>
      {exitOpen ? (
        <CheckInExitDialog
          pendingCount={0}
          lead={t('securityGate.station.exitLead')}
          onCancel={() => setExitOpen(false)}
          onConfirm={() => {
            setExitOpen(false)
            onExit?.()
          }}
        />
      ) : null}
    </div>
  )
}
