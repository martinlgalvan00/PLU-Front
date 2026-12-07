import '../styles/pages/admin.css'
import '../styles/pages/checkin-app.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  CircleAlert,
  Clock,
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
import { formatScheduleTime } from '../lib/eventSchedule.js'
import { getAllowlist, listPending, purgeDoorAllowlists } from '../lib/offlineCheckinDb.js'
import { newDoorIdempotencyKey } from '../services/doorRetry.js'
import { downloadAllowlist, syncPendingCheckins } from '../services/offlineCheckinSync.js'
import {
  STATION_SYNC_API,
  forgetStationPending,
  loadSecurityStation,
  loadStationAllowlist,
  normalizeStationScan,
  recallStationPending,
  rememberStationPending,
  resolveStationReplay,
  scanSecurityStation,
  scanStationOffline,
  securityStationAccessError,
} from '../services/securityStation.js'
import { openTurnstile } from '../services/turnstileBridge.js'

const ACCESS_REFRESH_MS = 60_000
// El resultado (con el nombre y la foto de quien pasó) no queda en pantalla
// para el siguiente de la fila: vuelve a "Listo" si nadie escanea.
const RESULT_CLEAR_MS = 8_000
const NO_SCAN = { outcome: null, person: null, previous: null }
// Sin señal, el puesto valida contra la lista descargada (modo C). La zona se
// recuerda en la pestaña para poder abrirlo sin señal después de recargar.
const ZONE_KEY = (eventSlug) => `plu:station-zone:${eventSlug}`
const NO_OFFLINE = { hasList: false, listAt: null, pending: 0 }
// Tras un "sin respuesta" del servidor, los escaneos siguientes van directo a
// la lista un rato: sin esto cada persona esperaba el timeout entero.
const DEGRADED_MS = 30_000
const OFFLINE_STATUSES = new Set([
  'queued_offline',
  'offline_not_found',
  'offline_door_code',
  'offline_no_list',
  'offline_credential_invalid',
])

function readZoneScope(eventSlug) {
  try {
    return sessionStorage.getItem(ZONE_KEY(eventSlug)) || null
  } catch {
    return null
  }
}

function rememberZoneScope(eventSlug, scope) {
  try {
    if (scope) sessionStorage.setItem(ZONE_KEY(eventSlug), scope)
    else sessionStorage.removeItem(ZONE_KEY(eventSlug))
  } catch {
    // Sin almacenamiento la zona vive solo en memoria.
  }
}

export default function SecurityStationPage({
  eventSlug,
  zoneName,
  kiosk = false,
  onExit,
  onReauthenticate,
}) {
  const { t, locale } = useI18n()
  const [access, setAccess] = useState('loading')
  const [offline, setOffline] = useState(NO_OFFLINE)
  const [degraded, setDegraded] = useState(false)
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
  const zoneScopeRef = useRef(readZoneScope(eventSlug))
  const syncingRef = useRef(false)
  const degradedUntilRef = useRef(0)

  const markDegraded = useCallback((on) => {
    degradedUntilRef.current = on ? Date.now() + DEGRADED_MS : 0
    setDegraded(on)
  }, [])

  /** Lista guardada y cola pendiente de este teléfono, para la línea de estado. */
  const readOffline = useCallback(async () => {
    const [list, pending] = await Promise.all([
      getAllowlist(eventSlug).catch(() => null),
      listPending(eventSlug).catch(() => []),
    ])
    const next = {
      hasList: Boolean(list),
      listAt: list?.downloadedAt ?? null,
      pending: pending.filter((entry) => !entry.force).length,
    }
    if (activeRef.current) setOffline(next)
    return next
  }, [eventSlug])

  /**
   * Con señal: manda la cola y refresca la lista (ETag: casi siempre un 304).
   * Nunca bloquea el escaneo ni lo frena si falla: lo que no salió queda en la
   * cola con su espera y se reintenta en la próxima pasada.
   */
  const syncOffline = useCallback(async () => {
    if (syncingRef.current || !navigator.onLine || lockedRef.current) return
    syncingRef.current = true
    try {
      await syncPendingCheckins({ eventSlug, api: STATION_SYNC_API, skipForced: true }).catch(
        () => {},
      )
      if (!lockedRef.current) {
        await downloadAllowlist(eventSlug, { fetchList: loadStationAllowlist }).catch(() => {})
      }
    } finally {
      syncingRef.current = false
      if (activeRef.current) void readOffline()
    }
  }, [eventSlug, readOffline])

  const showScan = useCallback((next) => {
    clearTimeout(clearTimerRef.current)
    setScan(next)
    if (!next.outcome) return
    setScanId((id) => id + 1)
    clearTimerRef.current = setTimeout(() => setScan(NO_SCAN), RESULT_CLEAR_MS)
  }, [])

  const lockStation = useCallback(
    (reason) => {
      lockedRef.current = true
      clearTimeout(closeTimerRef.current)
      clearTimeout(clearTimerRef.current)
      setScan(NO_SCAN)
      setGate('idle')
      setAccess(reason)
      // Sin sesión o con el evento cerrado, la lista que identifica personas
      // no se queda en el teléfono. La cola sí: se manda al volver a entrar.
      void purgeDoorAllowlists(eventSlug)
        .catch(() => {})
        .then(() => (activeRef.current ? readOffline() : null))
    },
    [eventSlug, readOffline],
  )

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
      if (lockedRef.current) return
      if (data.zoneScope !== undefined) {
        zoneScopeRef.current = data.zoneScope ?? null
        rememberZoneScope(eventSlug, zoneScopeRef.current)
      }
      setAccess('ready')
      markDegraded(false)
      void syncOffline()
    } catch (error) {
      if (!activeRef.current || lockedRef.current) return
      const reason = securityStationAccessError(error)
      if (reason) {
        lockStation(reason)
        return
      }
      // Servidor caído con una lista guardada: el puesto sigue en provisional.
      const state = await readOffline()
      if (!activeRef.current || lockedRef.current) return
      if (state.hasList) {
        markDegraded(true)
        setAccess((current) => (current === 'closed' || current === 'session_expired' ? current : 'ready'))
      } else setAccess((current) => (current === 'ready' ? current : 'unavailable'))
    } finally {
      refreshingRef.current = false
    }
  }, [eventSlug, lockStation, markDegraded, readOffline, syncOffline, updateDeadline])

  useEffect(() => {
    activeRef.current = true
    installCheckinAudioUnlock()
    // Abierto sin señal (recargó sin red): con una lista guardada y vigente el
    // puesto opera en modo provisional; sin lista queda en "Sin conexión".
    void readOffline().then((state) => {
      if (activeRef.current && !navigator.onLine && state.hasList && !lockedRef.current) {
        setAccess((current) => (current === 'loading' ? 'ready' : current))
      }
    })
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    const onConnectivity = () => {
      setOnline(navigator.onLine)
      if (navigator.onLine) void refresh()
      else {
        clearTimeout(clearTimerRef.current)
        setScan(NO_SCAN)
        void readOffline()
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
  }, [eventSlug, readOffline, refresh])

  useEffect(() => {
    setDoorBusy(busy)
    return () => setDoorBusy(false)
  }, [busy])

  const pulseTurnstile = useCallback(async () => {
    setGate('opening')
    const pulse = await openTurnstile()
    if (activeRef.current && !lockedRef.current) setGate(pulse.opened ? 'idle' : 'failed')
  }, [])

  /** Veredicto contra la lista local: nunca es un ingreso confirmado. */
  const scanOffline = useCallback(
    async (code, feedback) => {
      const result = await scanStationOffline({
        eventSlug,
        code,
        zoneScope: zoneScopeRef.current,
        gate: zoneName || null,
      })
      if (!activeRef.current || lockedRef.current) return
      showScan({
        outcome: result.outcome,
        person: result.person,
        previous: result.previous,
        listAt: result.listAt,
        local: Boolean(result.local),
      })
      playCheckinFeedback(result.outcome, feedback)
      void readOffline()
      if (kiosk && result.outcome === 'queued_offline') await pulseTurnstile()
    },
    [eventSlug, kiosk, pulseTurnstile, readOffline, showScan, zoneName],
  )

  const handleScan = useCallback(
    async (code, feedback) => {
      if (scanningRef.current || lockedRef.current || access !== 'ready') return
      if (closesAtRef.current !== null && closesAtRef.current <= doorNow()) {
        lockStation('closed')
        return
      }
      scanningRef.current = true
      setBusy(true)
      setGate('idle')
      if (!navigator.onLine || Date.now() < degradedUntilRef.current) {
        try {
          await scanOffline(code, feedback)
        } finally {
          scanningRef.current = false
          if (activeRef.current) setBusy(false)
        }
        return
      }
      // La duda puede venir de antes de recargar la pestaña. El reescaneo del
      // mismo código reusa su clave: con el motor, un ingreso que ya entró
      // vuelve como replay y no como un segundo intento.
      const pending =
        (pendingScanRef.current?.code === code ? pendingScanRef.current : null)
        ?? (await recallStationPending(eventSlug, code))
      const idempotencyKey = pending?.key ?? newDoorIdempotencyKey()
      try {
        const response = await scanSecurityStation(eventSlug, code, { idempotencyKey })
        const result = resolveStationReplay(response, pending, code)
        if (degradedUntilRef.current) markDegraded(false)
        pendingScanRef.current = null
        forgetStationPending(eventSlug)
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
        const pendingAt = pending?.at ?? Date.now()
        pendingScanRef.current = outcome === 'uncertain' ? { code, at: pendingAt, key: idempotencyKey } : null
        if (outcome === 'uncertain') void rememberStationPending(eventSlug, code, pendingAt, idempotencyKey)
        if (reason) lockStation(reason)
        // Sin respuesta del servidor (caído, timeout, sin red real) y con lista
        // guardada: el puesto sigue con la lista. Si el servidor sí lo había
        // registrado, la cola lo reconoce como el mismo ingreso al sincronizar.
        else if (outcome === 'uncertain' && (await getAllowlist(eventSlug).catch(() => null))) {
          markDegraded(true)
          await scanOffline(code, feedback)
        } else showScan({ ...NO_SCAN, outcome })
      } finally {
        scanningRef.current = false
        if (activeRef.current) setBusy(false)
      }
    },
    [
      access,
      eventSlug,
      kiosk,
      lockStation,
      markDegraded,
      pulseTurnstile,
      scanOffline,
      showScan,
      updateDeadline,
    ],
  )

  const accessClosed = access === 'closed' || access === 'session_expired'
  // Sin red, o con red y el servidor sin responder: se opera con la lista.
  const usingList = (!online || degraded) && offline.hasList
  const scannerVisible = access === 'ready' && (online || usingList)
  const status = accessClosed
    ? access
    : scan.outcome && (online || OFFLINE_STATUSES.has(scan.outcome) || scan.local)
      ? scan.outcome
      : usingList && access === 'ready'
        ? online
          ? 'degraded_ready'
          : 'offline_ready'
        : !online
          ? 'offline'
          : access
  const showPerson = Boolean(scan.outcome) && status === scan.outcome
  const customStatus = [
    'closed',
    'loading',
    'offline',
    'offline_ready',
    'degraded_ready',
    'offline_not_found',
    'offline_door_code',
    'offline_no_list',
    'offline_credential_invalid',
    'queued_offline',
    'ready',
    'unavailable',
    'uncertain',
  ].includes(status)
  const passed = status === 'checked_in'
  const waiting = status === 'ready' || status === 'loading'
  const StatusIcon = passed
    ? CheckCircle2
    : status === 'queued_offline'
      ? Clock
      : accessClosed
        ? LockKeyhole
        : status === 'offline' || status === 'offline_ready' || status === 'degraded_ready'
          ? WifiOff
          : waiting
            ? ScanLine
            : CircleAlert
  const listTime = offline.listAt ? formatScheduleTime(offline.listAt, locale) : ''
  // Lo validado sin señal dice contra qué lista y que falta confirmarlo.
  const localNote =
    showPerson && (scan.outcome === 'queued_offline' || scan.local) && scan.listAt
      ? t(
          scan.outcome === 'queued_offline'
            ? 'securityGate.station.offlineNote.queued'
            : 'securityGate.station.offlineNote.local',
          { time: formatScheduleTime(scan.listAt, locale) },
        )
      : ''
  const syncLine = accessClosed
    ? ''
    : usingList
      ? t(online ? 'securityGate.station.sync.degraded' : 'securityGate.station.sync.offline', {
          count: offline.pending,
          time: listTime,
        })
      : online && offline.pending > 0
        ? t('securityGate.station.sync.sending', { count: offline.pending })
        : ''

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
          note={localNote}
        />
        {syncLine && (
          <p className="checkin-app__station-sync" role="status">
            {syncLine}
          </p>
        )}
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
          pendingCount={offline.pending}
          isOnline={online}
          onSync={() => void syncOffline()}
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
