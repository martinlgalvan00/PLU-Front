import '../styles/pages/admin.css'
import '../styles/pages/checkin-app.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  GraduationCap,
  IdCard,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  CircleAlert,
  Clock,
  LockKeyhole,
  LogOut,
  History,
  QrCode,
  RotateCcw,
  ScanLine,
  Search,
  ShieldCheck,
  UserCheck,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react'
import AdminQrScanner from '../components/admin/AdminQrScanner.jsx'
import CheckInExitDialog from '../components/admin/CheckInExitDialog.jsx'
import DoorPendingSync from '../components/admin/DoorPendingSync.jsx'
import StationToolsMenu from '../components/admin/StationToolsMenu.jsx'
import StationDoorListDownload from '../components/admin/StationDoorListDownload.jsx'
import DoorTutorial from '../components/admin/DoorTutorial.jsx'
import StationCredentialGuide from '../components/admin/StationCredentialGuide.jsx'
import StaffPulsePrompt from '../components/security/StaffPulsePrompt.jsx'
import SecurityStationResult from '../components/admin/SecurityStationResult.jsx'
import BrandLogo from '../components/ui/BrandLogo.jsx'
import LanguageToggle from '../components/ui/LanguageToggle.jsx'
import ThemeToggle from '../components/ui/ThemeToggle.jsx'
import { useI18n } from '../i18n/I18nProvider.jsx'
import { installCheckinAudioUnlock, playCheckinFeedback } from '../lib/checkinFeedback.js'
import { enterDoorSurface, setDoorBusy } from '../lib/doorActivity.js'
import { doorDate, doorNow } from '../lib/doorClock.js'
import { formatScheduleTime, formatStampTime } from '../lib/eventSchedule.js'
import { money } from '../lib/format.js'
import { CHECKIN_SYNC, shouldReopenExhausted } from '../lib/checkinSyncConfig.js'
import {
  getAllowlist,
  listPending,
  purgeDoorAllowlists,
  reopenExhaustedCheckins,
} from '../lib/offlineCheckinDb.js'
import { newDoorIdempotencyKey } from '../services/doorRetry.js'
import { downloadAllowlist, syncPendingCheckins } from '../services/offlineCheckinSync.js'
import {
  STATION_SYNC_API,
  denySecurityStation,
  forgetStationPending,
  loadSecurityStation,
  loadStationAllowlist,
  normalizeStationScan,
  recallStationPending,
  rememberStationAdmission,
  rememberStationPending,
  resolveStationReplay,
  scanSecurityStation,
  stationOutcomeAdmits,
  admittedOnThisPhone,
  scanStationOffline,
  securityStationAccessError,
  stationFailureIsOutage,
  stationReentryVerdict,
} from '../services/securityStation.js'
import { parsePracticeScan, practicePerson } from '../lib/practiceQr.js'
import { parsePurchaseScan } from '../lib/purchaseScan.js'
import { isCameraReadDni } from '../lib/scanSourceDni.js'
import { warmupAdmits } from '../lib/warmupAccess.js'
import { prepareCheckinScan, stationTypedRejection } from '../lib/doorSpokenCode.js'
import { buildStationDniCode, normalizeDni, parseStationDniCode } from '../../shared/stationDniCode.js'
import { openTurnstile } from '../services/turnstileBridge.js'
import { STATION_ZONE_UNKNOWN, initialStationZone, rememberStationZone } from '../lib/stationZone.js'
import { checkinZoneScope, enteredToday, verifiesTodaysEntry } from '../../shared/securityZoneScope.js'
import { verdictScrollDelta } from '../lib/verdictViewport.js'
import { prefersReducedMotion } from '../motion/useReducedMotion.ts'
import DoorSaleButton from '../components/admin/DoorSaleButton.jsx'
import DoorQueueButton from '../components/admin/DoorQueueButton.jsx'
import DoorQueueSheet from '../components/admin/DoorQueueSheet.jsx'
import { stationRejection, stationScanFormat } from '../services/stationRejection.js'

const ACCESS_REFRESH_MS = 60_000
// El resultado (con el nombre y la foto de quien pasó) no queda en pantalla
// para el siguiente de la fila: vuelve a "Listo" si nadie escanea.
const RESULT_CLEAR_MS = 8_000
// Con «Aprobar su compra» en pantalla el guardia tiene que llegar a tocarlo.
const ACTION_CLEAR_MS = 30_000
const NO_SCAN = { outcome: null, person: null, previous: null }

/** Veredictos que llevan debajo qué hacer (admin.checkin.scanner.next.*). */
// Estados propios del puesto que se dibujan como los del servidor: título
// corto (`securityGate.station.brief.*`) e indicación debajo (`briefNext`).
const STATION_BRIEF = new Set([
  // Control de ingreso (segunda puerta): ya entró hoy por otra puerta. Verde.
  'entry_verified',
  // Ingreso que quedó en duda y se reconoció: ámbar con "hace X s".
  'replayed_admission',
  // Ya entró hoy por la puerta: ámbar con «Dejar reingresar» (20280201100000).
  'reentry',
  // Reingreso registrado: pasa, sin sumar otro ingreso.
  'reentered',
  'offline',
  'offline_not_found',
  'offline_door_code',
  'offline_dni',
  'offline_no_list',
  'offline_credential_invalid',
  'member_code',
  'dni_qr',
  'dni_throttled',
  // QR de compra (PLUCOMPRA): no es una entrada. Se aprueba con señal y en
  // un puesto que vende en la puerta; si no, se dice por qué.
  'purchase_offline',
  'purchase_no_access',
])
const STATION_NEXT_STEPS = new Set([
  'checked_in',
  'already_used',
  'wrong_zone',
  'not_found',
  'invalid',
  'other_event',
  'not_ready',
  'no_registration',
  'expired',
  'door_malformed',
  // Sin línea de qué hacer, el guardia quedaba con un rojo mudo: el pase de
  // 1 día sin señal (needs_online) y la entrada de otro día (not_yet_valid).
  'needs_online',
  'not_yet_valid',
])
// La ficha a confirmar no espera para siempre: sin respuesta se cierra sin
// registrar y la persona tiene que volver a mostrar el QR.
const CONFIRM_TIMEOUT_MS = 45_000
// Cuánto espera un escaneo con señal a que salga la cola de un corte anterior.
const PRE_SCAN_DRAIN_MS = 3_000
// Tutorial del puesto: videos que graba scripts/record-station-tutorial.mjs.
// Primero el resumen de todo el puesto (escanear, aprobar, vender y dar de alta;
// lo graba scripts/record-security-reel.mjs), después el turno entero, lo básico
// (escanear y confirmar), uno por tipo de QR y uno por situación ("Cada
// pantalla" recorre los rechazos del servidor).
const STATION_TUTORIAL = Object.freeze({
  chapters: Object.freeze(['overview', 'shift', 'scan', 'athlete', 'coach', 'spectator', 'manual', 'reject', 'states', 'offline']),
  videoBase: '/tutorials/seguridad',
  guidePath: 'securityGate.station.guide',
  watchedKey: 'plu:station-tutorial:watched',
  // Cada pantalla del puesto con su color y su sonido reales: cuándo aparece
  // y qué se hace (securityGate.station.guide.sounds).
  results: Object.freeze([
    { outcome: 'identified', sound: 'identified', Icon: UserCheck, tone: 'action' },
    { outcome: 'checkin_ok', Icon: CheckCircle2, tone: 'success' },
    { outcome: 'queued_offline', Icon: Clock, tone: 'success' },
    { outcome: 'wrong_zone', Icon: CircleAlert, tone: 'warning' },
    { outcome: 'already_used', Icon: XCircle, tone: 'danger' },
    { outcome: 'not_ready', Icon: XCircle, tone: 'danger' },
    { outcome: 'expired', Icon: XCircle, tone: 'danger' },
    { outcome: 'other_event', Icon: XCircle, tone: 'danger' },
    { outcome: 'not_found', Icon: XCircle, tone: 'danger' },
    { outcome: 'offline_not_found', sound: 'offline_not_found', Icon: WifiOff, tone: 'warning' },
  ]),
})

function readTutorialWatched() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STATION_TUTORIAL.watchedKey) ?? '[]')
    return Array.isArray(saved) ? saved.length : 0
  } catch {
    return 0
  }
}
// Sin señal, el puesto valida contra la lista descargada (modo C). La zona sale
// de la sesión y se recuerda en la pestaña, por cuenta (lib/stationZone.js).
const NO_OFFLINE = { hasList: false, listAt: null, pending: 0 }
// Tras un "sin respuesta" del servidor, los escaneos siguientes van directo a
// la lista un rato: sin esto cada persona esperaba el timeout entero.
const DEGRADED_MS = 30_000
// Desde cuándo el puesto avisa que cierra con ingresos sin enviar. Al cierre
// la cuenta vence y lo que quedó en el teléfono ya no puede subir.
const CLOSING_WARN_MS = 60 * 60_000
// Código de compra tipeado: el final de la referencia (TORD-…) que muestra
// la tarjeta «En la puerta», 6 a 8 caracteres de 0-9 y A-F. Solo números
// queda afuera: puede ser un DNI o un número de socio.
const PURCHASE_CODE = /^[0-9a-f]{6,8}$/i

function typedPurchaseCode(raw, source) {
  if (source !== 'manual') return null
  const compact = String(raw ?? '').replace(/[\s-]/g, '')
  return PURCHASE_CODE.test(compact) && !/^\d+$/.test(compact) ? compact.toLowerCase() : null
}

const OFFLINE_STATUSES = new Set([
  'queued_offline',
  'purchase_offline',
  'offline_not_found',
  'offline_door_code',
  'offline_dni',
  'offline_no_list',
  'offline_credential_invalid',
])


/** Distancia del borde de la ventana al elemento, sin contar transformaciones. */
function layoutTop(element) {
  let top = 0
  for (let node = element; node; node = node.offsetParent) top += node.offsetTop
  return top - window.scrollY
}

export default function SecurityStationPage({
  eventSlug,
  zoneName,
  // Cuenta y zona de la sesión: la zona decide sin señal (ver stationZone.js).
  accountId = null,
  sessionZone = STATION_ZONE_UNKNOWN,
  kiosk = false,
  onExit,
  onReauthenticate,
  eventTitle = '',
  ticketTypes = [],
  /** Venta en puerta (ver DoorSaleButton): sin `onSellAtDoor`, no se ofrece. */
  onSellAtDoor = null,
  onDiscardDoorSale = null,
  getDoorSaleDraft = null,
  /** Llegó por el link del grupo (`?venta=1`): la hoja arranca abierta. */
  openDoorSale = false,
  onDoorSaleAutoOpen = null,
  onGrantDoorCourtesy = null,
}) {
  const { t, locale } = useI18n()
  // Personas ficticias de los QR de práctica (hoja de entrenamiento).
  const practiceCopy = useMemo(
    () => ({
      names: {
        athlete: t('securityGate.station.practice.names.athlete'),
        coach: t('securityGate.station.practice.names.coach'),
        spectator: t('securityGate.station.practice.names.spectator'),
      },
      credentials: {
        coach: t('securityGate.station.practice.credentials.coach'),
        spectator: t('securityGate.station.practice.credentials.spectator'),
      },
      details: {
        athlete: t('securityGate.station.practice.details.athlete'),
        coach: t('securityGate.station.practice.details.coach'),
        spectator: t('securityGate.station.practice.details.spectator'),
      },
    }),
    [t],
  )
  const [access, setAccess] = useState('loading')
  const [offline, setOffline] = useState(NO_OFFLINE)
  const [degraded, setDegraded] = useState(false)
  const [online, setOnline] = useState(() => navigator.onLine)
  const [scan, setScan] = useState(NO_SCAN)
  // «Sin pagar» con «Aprobar su compra»: la hoja de Aprobar QRs ya buscando
  // a esa persona (por el DNI tipeado o por el nombre de la entrada).
  const [approveQuery, setApproveQuery] = useState(null)
  const [scanId, setScanId] = useState(0)
  const [busy, setBusy] = useState(false)
  const [gate, setGate] = useState('idle')
  const [exitOpen, setExitOpen] = useState(false)
  // El tutorial reemplaza la vista del escáner: la cámara se apaga mientras.
  const [tutorialOpen, setTutorialOpen] = useState(false)
  const [tutorialWatched, setTutorialWatched] = useState(readTutorialWatched)
  const onTutorialWatched = useCallback((count) => setTutorialWatched(count), [])
  // Escaneo identificado que espera "Confirmar ingreso" (fuera del molinete).
  const [candidate, setCandidate] = useState(null)
  const candidateRef = useRef(null)
  const candidateTimerRef = useRef(null)
  const confirmRef = useRef(null)
  // El veredicto y la fila de la ficha: se traen a la vista en cada escaneo.
  const resultRef = useRef(null)
  const confirmGroupRef = useRef(null)
  const activeRef = useRef(false)
  const scanningRef = useRef(false)
  const pendingScanRef = useRef(null)
  const refreshingRef = useRef(false)
  const lockedRef = useRef(false)
  const closesAtRef = useRef(null)
  const [closingAt, setClosingAt] = useState(null)
  const closeTimerRef = useRef(null)
  const clearTimerRef = useRef(null)
  // La de la sesión manda; si no la trae, la que esta cuenta dejó guardada.
  // El puesto se monta por evento y cuenta (key en SecurityGatePage).
  const [initialZone] = useState(() => initialStationZone({ eventSlug, accountId, sessionZone }))
  // Lo que valida y registra usa el alcance de la puerta general cuando el
  // puesto es un control de ingreso; la zona real se recuerda tal cual.
  const zoneScopeRef = useRef(checkinZoneScope(initialZone))
  // Control de ingreso o pesaje: quien ya entró hoy pasa en verde.
  const verifiesEntryRef = useRef(verifiesTodaysEntry(initialZone))
  useEffect(() => {
    rememberStationZone(eventSlug, accountId, initialZone)
  }, [accountId, eventSlug, initialZone])
  const syncingRef = useRef(false)
  const [stationSyncing, setStationSyncing] = useState(false)
  const pendingRef = useRef(0)
  // Lo que todavía puede salir (sin los agotados, que esperan a "Reintentar").
  const pendingDueRef = useRef(0)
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
    pendingRef.current = next.pending
    pendingDueRef.current = pending.filter(
      (entry) => !entry.force && entry.status !== 'exhausted',
    ).length
    if (activeRef.current) setOffline(next)
    return next
  }, [eventSlug])

  /**
   * Con señal: manda la cola y refresca la lista (ETag: casi siempre un 304).
   * Nunca bloquea el escaneo ni lo frena si falla: lo que no salió queda en la
   * cola con su espera y se reintenta en la próxima pasada.
   */
  const syncOffline = useCallback(async ({ reopen = false } = {}) => {
    if (syncingRef.current || !navigator.onLine || lockedRef.current) return
    syncingRef.current = true
    setStationSyncing(true)
    try {
      // Lo que agotó sus intentos vuelve a la cola cuando alguien pide
      // mandarlo o vuelve la señal: si no, quedaba contado y sin salir nunca.
      if (reopen) await reopenExhaustedCheckins(eventSlug).catch(() => 0)
      await syncPendingCheckins({ eventSlug, api: STATION_SYNC_API, skipForced: true }).catch(
        () => {},
      )
      if (!lockedRef.current) {
        await downloadAllowlist(eventSlug, { fetchList: loadStationAllowlist }).catch(() => {})
      }
    } finally {
      syncingRef.current = false
      if (activeRef.current) {
        setStationSyncing(false)
        void readOffline()
      }
    }
  }, [eventSlug, readOffline])

  // "Escanear otra": el veredicto se va ya (sin esperar la barra) y la cámara
  // suelta el último código, así se puede volver a leer aunque sea el mismo.
  const [rescanKey, setRescanKey] = useState(0)
  const scanAnother = useCallback(() => {
    clearTimeout(clearTimerRef.current)
    setScan(NO_SCAN)
    setRescanKey((key) => key + 1)
  }, [])

  const showScan = useCallback((next) => {
    clearTimeout(clearTimerRef.current)
    setScan(next)
    if (!next.outcome) return
    setScanId((id) => id + 1)
    clearTimerRef.current = setTimeout(() => setScan(NO_SCAN), RESULT_CLEAR_MS)
  }, [])

  // «Ya ingresó» de alguien que entró HOY por esta puerta → ámbar con «Dejar
  // reingresar» (no en el molinete: no hay quién coteje). Guarda el código
  // para el reingreso.
  const withReentry = useCallback(
    (result, code, { typedDni = false, feedback = undefined } = {}) => {
      if (kiosk) return result
      const next = stationReentryVerdict(result, {
        zoneScope: zoneScopeRef.current,
        verifiesEntry: verifiesEntryRef.current,
      })
      return next.outcome === 'reentry'
        ? { ...next, reentry: { code, typedDni: Boolean(typedDni), feedback } }
        : next
    },
    [kiosk],
  )

  const lockStation = useCallback(
    (reason) => {
      lockedRef.current = true
      clearTimeout(closeTimerRef.current)
      clearTimeout(clearTimerRef.current)
      clearTimeout(candidateTimerRef.current)
      candidateRef.current = null
      setCandidate(null)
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
      if (closesAtRef.current === null) {
        setClosingAt(null)
        return
      }
      const checkDeadline = () => {
        const remaining = closesAtRef.current - doorNow()
        if (remaining <= 0) {
          lockStation('closed')
          return
        }
        // Dos paradas: la hora del aviso y la del cierre.
        const warning = remaining <= CLOSING_WARN_MS
        setClosingAt(warning ? closesAtRef.current : null)
        const wait = warning ? remaining : remaining - CLOSING_WARN_MS
        closeTimerRef.current = setTimeout(checkDeadline, Math.min(wait, 2_147_483_647))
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
        zoneScopeRef.current = checkinZoneScope(data.zoneScope ?? null)
        verifiesEntryRef.current = verifiesTodaysEntry(data.zoneScope)
        rememberStationZone(eventSlug, accountId, data.zoneScope ?? null)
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
  }, [accountId, eventSlug, lockStation, markDegraded, readOffline, syncOffline, updateDeadline])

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
      if (navigator.onLine) {
        void reopenExhaustedCheckins(eventSlug)
          .catch(() => 0)
          .then(() => refresh())
      }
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
      clearTimeout(candidateTimerRef.current)
      clearInterval(heartbeat)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onConnectivity)
      window.removeEventListener('offline', onConnectivity)
    }
  }, [eventSlug, readOffline, refresh])

  // Con ingresos en el teléfono y señal, la cola sale cada ~25 s (como en el
  // panel) y no sólo con el latido de un minuto. Cada ingreso conserva su
  // espera propia (backoff): esto no martilla al servidor.
  // Los agotados vuelven a la cola cada ~5 min (B8): no sólo con el evento
  // 'online', que con el wifi conectado y el servidor intermitente no llega.
  const lastReopenRef = useRef(Date.now())
  useEffect(() => {
    const timer = setInterval(() => {
      if (pendingRef.current > 0 && navigator.onLine && !scanningRef.current) {
        const now = Date.now()
        const reopen = shouldReopenExhausted({
          pending: pendingRef.current,
          due: pendingDueRef.current,
          online: navigator.onLine,
          lastReopenAt: lastReopenRef.current,
          now,
        })
        if (reopen) lastReopenRef.current = now
        void syncOffline({ reopen })
      }
    }, CHECKIN_SYNC.intervalMs)
    return () => clearInterval(timer)
  }, [syncOffline])

  useEffect(() => {
    setDoorBusy(busy)
    return () => setDoorBusy(false)
  }, [busy])

  // Con el puesto abierto una versión nueva se aplica sola, con el puesto libre.
  useEffect(() => enterDoorSurface(), [])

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
      if (!activeRef.current || lockedRef.current) return result.outcome
      const shown = withReentry(
        {
          outcome: result.outcome,
          person: result.person,
          previous: result.previous,
          listAt: result.listAt,
          local: Boolean(result.local),
          byThisPhone: Boolean(result.byThisPhone),
          format: stationScanFormat(code),
          ...(result.replaced ? { replaced: true } : {}),
        },
        code,
        { feedback },
      )
      showScan(shown)
      playCheckinFeedback(shown.outcome, feedback)
      void readOffline()
      if (kiosk && result.outcome === 'queued_offline') await pulseTurnstile()
      return result.outcome
    },
    [eventSlug, kiosk, pulseTurnstile, readOffline, showScan, withReentry, zoneName],
  )

  /** Registra el ingreso: directo en el molinete, o al confirmar la ficha. */
  const commitScan = useCallback(
    async (code, feedback, { typedDni = false } = {}) => {
      if (scanningRef.current || lockedRef.current || access !== 'ready') return
      if (closesAtRef.current !== null && closesAtRef.current <= doorNow()) {
        lockStation('closed')
        return
      }
      scanningRef.current = true
      setBusy(true)
      setGate('idle')
      // La lista del teléfono no tiene DNI (sólo huellas de los QR): sin
      // servidor, la búsqueda por DNI no se puede validar.
      const viaDni = Boolean(parseStationDniCode(code))
      if (viaDni && (!navigator.onLine || Date.now() < degradedUntilRef.current)) {
        showScan({ ...NO_SCAN, outcome: 'offline_dni' })
        playCheckinFeedback('invalid', feedback)
        scanningRef.current = false
        if (activeRef.current) setBusy(false)
        return
      }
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
      // Quedó algo de un corte en este teléfono: sale antes que este escaneo.
      // Si no, la captura de un QR que acaba de pasar sin señal entraba como
      // un ingreso nuevo, porque el servidor todavía no conocía el primero.
      // Sólo la cola (sin bajar la lista) y con tope: con señal floja el
      // escaneo no puede quedar esperando la sincronización entera. Si no
      // alcanza, sigue: lo que quedó sale en la próxima pasada.
      if (pendingDueRef.current > 0 && navigator.onLine) {
        await Promise.race([
          syncPendingCheckins({ eventSlug, api: STATION_SYNC_API, skipForced: true }).catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, PRE_SCAN_DRAIN_MS)),
        ])
        void readOffline()
      }
      // Lo que quedó en la cola todavía no lo conoce el servidor: si esta
      // credencial ya pasó por este teléfono, es la captura de un QR que entró
      // sin señal, no un ingreso nuevo (en el molinete no hay ficha que lo frene).
      const here =
        pendingRef.current > 0 && !pending
          ? await admittedOnThisPhone({ eventSlug, code, zoneScope: zoneScopeRef.current, gate: zoneName || null })
          : null
      if (here) {
        if (activeRef.current && !lockedRef.current) {
          showScan({ ...NO_SCAN, outcome: 'already_used', person: here.person, local: true, listAt: here.listAt })
          playCheckinFeedback('already_used', feedback)
          void syncOffline()
        }
        scanningRef.current = false
        if (activeRef.current) setBusy(false)
        return
      }
      // La duda se guarda ANTES de mandar: si la pestaña se recarga (o el
      // sistema la descarta) con el pedido en vuelo, el reescaneo reusa la
      // clave y reconoce el ingreso que sí pudo haber quedado grabado, en vez
      // de mostrarle "ya ingresó" en rojo a quien acaba de entrar.
      const pendingAt = pending?.at ?? Date.now()
      await rememberStationPending(eventSlug, code, pendingAt, idempotencyKey)
      try {
        const response = await scanSecurityStation(eventSlug, code, { idempotencyKey, typedDni: typedDni && viaDni })
        const result = resolveStationReplay(response, pending, code)
        if (degradedUntilRef.current) markDegraded(false)
        pendingScanRef.current = null
        forgetStationPending(eventSlug)
        if (!activeRef.current || lockedRef.current) return
        updateDeadline(result.closesAt)
        if (lockedRef.current) return
        const shown = withReentry(
          {
            ...normalizeStationScan(result),
            viaDni,
            dni: viaDni ? (parseStationDniCode(code)?.dni ?? null) : null,
            format: stationScanFormat(code),
          },
          code,
          { typedDni: typedDni && viaDni, feedback },
        )
        showScan(shown)
        playCheckinFeedback(
          shown.outcome === 'checked_in' ? 'checkin_ok' : shown.outcome,
          feedback,
        )
        if (stationOutcomeAdmits(result.outcome)) {
          void rememberStationAdmission(eventSlug, code, {
            admitted: response?.admitted ?? null,
            zoneScope: zoneScopeRef.current,
          })
        }
        // Hay señal de verdad: si quedó algo de un corte, sale ya y no espera
        // al próximo latido.
        if (pendingRef.current > 0) void syncOffline()
        if (kiosk && stationOutcomeAdmits(result.outcome)) await pulseTurnstile()
      } catch (error) {
        if (!activeRef.current || lockedRef.current) return
        const reason = securityStationAccessError(error)
        const outcome =
          error.status === 429 ? 'rate_limited' : error.status === 400 ? 'invalid' : 'uncertain'
        // 429: el servidor no registró nada (límite de pedidos de la cuenta,
        // típico al vaciarse colas de varios teléfonos). Con lista guardada la
        // fila sigue con la lista y el ingreso va a la cola, igual que sin red.
        // Sólo la falta de respuesta deja la duda: un 429 o un 400 son un
        // "no se registró". El freno del DNI dice qué hacer, no "esperá".
        if (viaDni && error.status === 429) {
          forgetStationPending(eventSlug)
          showScan({ ...NO_SCAN, outcome: 'dni_throttled' })
          playCheckinFeedback('invalid', feedback)
          return
        }
        if (outcome !== 'uncertain') forgetStationPending(eventSlug)
        if (!viaDni && outcome === 'rate_limited' && (await getAllowlist(eventSlug).catch(() => null))) {
          markDegraded(true)
          await scanOffline(code, feedback)
          return
        }
        // El ingreso pudo haberse acreditado igual: se recuerda el código para
        // reconocerlo cuando la persona lo vuelva a mostrar.
        pendingScanRef.current = outcome === 'uncertain' ? { code, at: pendingAt, key: idempotencyKey } : null
        if (reason) lockStation(reason)
        // Sin respuesta del servidor (caído, timeout, sin red real) y con lista
        // guardada: el puesto sigue con la lista. Si el servidor sí lo había
        // registrado, la cola lo reconoce como el mismo ingreso al sincronizar.
        else if (!viaDni && outcome === 'uncertain' && (await getAllowlist(eventSlug).catch(() => null))) {
          if (stationFailureIsOutage(error)) markDegraded(true)
          const offlineOutcome = await scanOffline(code, feedback)
          // Ya pasó con la lista y quedó en la cola, que reconcilia con el
          // servidor. La duda no se guarda: si no, otra persona con la captura
          // de este QR salía en verde como "el mismo ingreso" por 2 minutos.
          if (offlineOutcome === 'queued_offline') {
            pendingScanRef.current = null
            forgetStationPending(eventSlug)
          }
        } else showScan({ ...NO_SCAN, outcome, format: stationScanFormat(code) })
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
      readOffline,
      scanOffline,
      showScan,
      syncOffline,
      updateDeadline,
      withReentry,
      zoneName,
    ],
  )

  const closeCandidate = useCallback(() => {
    clearTimeout(candidateTimerRef.current)
    candidateRef.current = null
    setCandidate(null)
  }, [])

  const openCandidate = useCallback(
    (code, feedback, result) => {
      clearTimeout(clearTimerRef.current)
      setScan(NO_SCAN)
      const next = {
        code,
        feedback,
        person: result.person,
        local: Boolean(result.local),
        listAt: result.listAt ?? null,
        practice: Boolean(result.practice),
        // Llegó por la pestaña DNI: la ficha pide el documento y el ingreso
        // vuelve a mandar la marca de tipeado.
        typedDni: Boolean(result.typedDni),
        shownCredential: result.shownCredential ?? null,
      }
      candidateRef.current = next
      setCandidate(next)
      setScanId((id) => id + 1)
      clearTimeout(candidateTimerRef.current)
      candidateTimerRef.current = setTimeout(() => {
        if (candidateRef.current === next) closeCandidate()
      }, CONFIRM_TIMEOUT_MS)
    },
    [closeCandidate],
  )

  // Práctica confirmada: el mismo veredicto que daría el servidor en esta zona
  // (un espectador en la entrada en calor sale en ámbar), sin registrar nada.
  // Lo que pasaría nunca se ve ni suena como un ingreso real (verde y pitido
  // de ingreso): con la fila apurada se pasa con el pitido, y la hoja de
  // práctica está en el PDF y se puede imprimir el día del evento.
  const admitPractice = useCallback(
    (person, feedback) => {
      const outcome = warmupAdmits(person.warmup, zoneScopeRef.current) ? 'practice_ok' : 'wrong_zone'
      showScan({ outcome, person, previous: null, local: true })
      playCheckinFeedback(outcome === 'practice_ok' ? 'identified' : outcome, feedback)
    },
    [showScan],
  )

  const confirmCandidate = useCallback(() => {
    const current = candidateRef.current
    if (!current || scanningRef.current) return
    closeCandidate()
    // Práctica: se ve y suena como un ingreso, pero no se registra nada.
    if (current.practice) {
      admitPractice(current.person, current.feedback)
      return
    }
    void commitScan(current.code, current.feedback, { typedDni: current.typedDni })
  }, [admitPractice, closeCandidate, commitScan])

  /**
   * «Dejar reingresar»: quien ya entró hoy vuelve a pasar. No registra otro
   * ingreso (los conteos no cambian): el servidor lo revalida y lo deja en la
   * auditoría. Sin señal, va a la cola como reingreso y se audita al volver.
   */
  const reenterScan = useCallback(async () => {
    const current = scan.reentry
    if (!current?.code || scanningRef.current || lockedRef.current || access !== 'ready') return
    scanningRef.current = true
    setBusy(true)
    const { code, typedDni, feedback } = current
    const keep = { person: scan.person, previous: scan.previous }
    try {
      let shown
      const offlineReentry = async () => {
        const local = await scanStationOffline({
          eventSlug,
          code,
          zoneScope: zoneScopeRef.current,
          gate: zoneName || null,
          reentry: true,
        })
        return { ...NO_SCAN, ...local, person: local.person ?? keep.person, previous: local.previous ?? keep.previous }
      }
      if (!navigator.onLine || Date.now() < degradedUntilRef.current) {
        shown = parseStationDniCode(code) ? { ...NO_SCAN, outcome: 'offline_dni' } : await offlineReentry()
      } else {
        try {
          const response = await scanSecurityStation(eventSlug, code, { reenter: true, typedDni })
          updateDeadline(response.closesAt)
          const normalized = normalizeStationScan(response)
          shown = { ...normalized, person: normalized.person ?? keep.person, previous: normalized.previous ?? keep.previous }
        } catch (error) {
          const reason = securityStationAccessError(error)
          if (reason) {
            lockStation(reason)
            return
          }
          // Sin respuesta: el reingreso no escribe ingresos, así que ir a la
          // cola no duplica nada (la base junta dos confirmaciones seguidas).
          shown =
            !parseStationDniCode(code) && (await getAllowlist(eventSlug).catch(() => null))
              ? await offlineReentry()
              : { ...NO_SCAN, outcome: error.status === 429 ? 'rate_limited' : 'uncertain' }
        }
      }
      if (!activeRef.current || lockedRef.current) return
      showScan(shown)
      playCheckinFeedback(shown.outcome === 'reentered' ? 'reentered' : shown.outcome, feedback)
      if (shown.local) void readOffline()
    } finally {
      scanningRef.current = false
      if (activeRef.current) setBusy(false)
    }
  }, [access, eventSlug, lockStation, readOffline, scan, showScan, updateDeadline, zoneName])

  const rejectCandidate = useCallback(() => {
    const current = candidateRef.current
    if (!current) return
    closeCandidate()
    showScan({ outcome: 'rejected', person: current.person, previous: null, local: true })
    // Queda en la auditoría como decisión del puesto. Sin esperar ni avisar
    // si falla: la persona ya no pasa. Sin señal no se reporta.
    if (!current.local && navigator.onLine) {
      void denySecurityStation(eventSlug, current.code, { typedDni: current.typedDni }).catch(() => {})
    }
  }, [closeCandidate, eventSlug, showScan])

  /**
   * Fuera del molinete, leer un código no registra nada: identifica a la
   * persona y abre la ficha para que Seguridad la coteje y confirme. Los
   * rechazos que se saben sin escribir (no encontrada, otra zona, sin lista)
   * salen directo, como siempre. Un servidor que no conoce el preview
   * responde con el ingreso ya hecho y se muestra tal cual.
   */
  const handleScan = useCallback(
    async (scanned, feedback, { source = 'camera' } = {}) => {
      // Un QR impreso con un número de documento no es una entrada (ver isCameraReadDni).
      if (isCameraReadDni(scanned, source)) {
        if (candidateRef.current || scanningRef.current || lockedRef.current) return
        showScan({ outcome: 'dni_qr', person: null, previous: null })
        playCheckinFeedback('invalid', feedback)
        return
      }
      // Un DNI tipeado en Código (7 u 8 dígitos, nada más) es la búsqueda por
      // DNI: el número de socio no se busca en el puesto, el documento sí.
      let code = scanned
      if (!kiosk && !parseStationDniCode(code) && normalizeDni(code)) code = buildStationDniCode(code)
      // QR de compra que muestra quien todavía no tiene su entrada: abre
      // «Aprobar QRs» en esa compra. Antes del servidor y de la lista: no es
      // un ingreso, no se registra ni se encola, y sin señal no se aprueba.
      // El código de compra tipeado que no es un código de puerta (tiene 0 o 1,
      // o 7-8 caracteres) va directo a la compra; si además vale como código
      // de puerta, se prueba como entrada y el «no figura» ofrece buscarla.
      const purchaseCode = typedPurchaseCode(code, source)
      const purchase =
        parsePurchaseScan(scanned) ??
        (purchaseCode && prepareCheckinScan(code).kind !== 'door' ? { reference: purchaseCode } : null)
      if (purchase) {
        if (candidateRef.current || scanningRef.current || lockedRef.current) return
        if (kiosk || !onSellAtDoor) {
          showScan({ ...NO_SCAN, outcome: 'purchase_no_access' })
          playCheckinFeedback('not_ready', feedback)
          return
        }
        if (!navigator.onLine) {
          showScan({ ...NO_SCAN, outcome: 'purchase_offline', local: true })
          playCheckinFeedback('not_ready', feedback)
          return
        }
        playCheckinFeedback('identified', feedback)
        clearTimeout(clearTimerRef.current)
        setScan(NO_SCAN)
        setApproveQuery(purchase.reference)
        return
      }
      // QR de práctica (hoja de entrenamiento): antes del servidor y de la
      // lista sin señal, así nunca se registra, se encola ni se audita.
      const practice = parsePracticeScan(code)
      if (practice) {
        if (candidateRef.current || scanningRef.current || lockedRef.current || access !== 'ready') return
        const person = practicePerson(practice.kind, practiceCopy)
        // Como el servidor: lo que no abre esta zona sale en ámbar al leerse,
        // sin ficha para confirmar (un espectador en la entrada en calor).
        if (kiosk || !warmupAdmits(person.warmup, zoneScopeRef.current)) {
          admitPractice(person, feedback)
          return
        }
        playCheckinFeedback('identified', feedback)
        // El DNI de práctica tipeado muestra el mismo aviso que uno real.
        openCandidate(code, feedback, {
          person,
          local: true,
          practice: true,
          typedDni: Boolean(practice.dni) && source === 'manual',
        })
        return
      }
      // Búsqueda por DNI (tercera vía): necesita al servidor. Sin señal se dice
      // en vez de probar la lista, que no tiene documentos.
      const viaDni = Boolean(parseStationDniCode(code))
      // Sólo llega acá tipeado: lo leído por la cámara con forma de DNI ya salió arriba.
      const typedDni = viaDni && source === 'manual'
      if (viaDni) {
        if (kiosk) return
        if (candidateRef.current || scanningRef.current || lockedRef.current || access !== 'ready') return
        if (!navigator.onLine || Date.now() < degradedUntilRef.current) {
          showScan({ ...NO_SCAN, outcome: 'offline_dni' })
          playCheckinFeedback('invalid', feedback)
          return
        }
      }
      // El puesto no busca por número de socio (decisión de privacidad): ni con
      // señal ni contra la lista del teléfono. Se deriva a la mesa. Un código
      // con letras ambiguas (O, 0, I, 1, L) se explica en vez de "inválido".
      // Lo que leyó la cámara no es un código tipeado: un QR de wifi o con
      // texto suelto sigue y sale "Código inválido", no "XXX-XXX".
      const rejected = viaDni ? null : stationTypedRejection(code, source)
      if (rejected) {
        if (candidateRef.current || scanningRef.current || lockedRef.current) return
        showScan({ outcome: rejected, person: null, previous: null })
        playCheckinFeedback('invalid', feedback)
        return
      }
      if (kiosk) return commitScan(code, feedback, { typedDni })
      if (candidateRef.current || scanningRef.current || lockedRef.current || access !== 'ready') return
      // Reescaneo de un ingreso que quedó en duda (se perdió la respuesta): va
      // directo a registrar con su misma clave. La ficha previa lo mostraba
      // "ya ingresó" en rojo al titular cuyo ingreso sí había quedado grabado.
      if (
        pendingScanRef.current?.code === code ||
        (await recallStationPending(eventSlug, code).catch(() => null))
      ) {
        return commitScan(code, feedback, { typedDni })
      }
      if (closesAtRef.current !== null && closesAtRef.current <= doorNow()) {
        lockStation('closed')
        return
      }
      scanningRef.current = true
      setBusy(true)
      const previewOffline = () =>
        scanStationOffline({
          eventSlug,
          code,
          zoneScope: zoneScopeRef.current,
          gate: zoneName || null,
          preview: true,
        })
      try {
        let result
        if (!navigator.onLine || Date.now() < degradedUntilRef.current) {
          result = await previewOffline()
        } else {
          try {
            const response = await scanSecurityStation(eventSlug, code, { preview: true, typedDni })
            if (degradedUntilRef.current) markDegraded(false)
            updateDeadline(response.closesAt)
            result = {
              ...normalizeStationScan(response),
              local: false,
              viaDni,
              typedDni,
              dni: viaDni ? (parseStationDniCode(code)?.dni ?? null) : null,
              purchaseCode,
            }
            // El servidor dice "habilitado", pero todavía no recibió lo que
            // quedó en la cola de este teléfono (ver commitScan).
            if (result.outcome === 'identified' && pendingRef.current > 0) {
              const here = await admittedOnThisPhone({
                eventSlug,
                code,
                zoneScope: zoneScopeRef.current,
                gate: zoneName || null,
              })
              if (here) {
                result = { ...NO_SCAN, outcome: 'already_used', person: here.person, local: true, listAt: here.listAt }
                void syncOffline()
              }
            }
          } catch (error) {
            if (!activeRef.current || lockedRef.current) return
            const reason = securityStationAccessError(error)
            if (reason) {
              lockStation(reason)
              return
            }
            const outcome =
              error.status === 429 ? 'rate_limited' : error.status === 400 ? 'invalid' : 'uncertain'
            // Nada se escribió: sin respuesta (o con 429) y con lista guardada,
            // se identifica con la lista. Con 429 el servidor sí contesta: no
            // se pasa a "sin respuesta" por 30 s, y un código dictado (que la
            // lista no valida) dice "esperá un momento", no "sin señal".
            // El DNI tampoco: la lista no lo tiene.
            const listFallback =
              !viaDni &&
              (outcome === 'uncertain' ||
                (outcome === 'rate_limited' && prepareCheckinScan(code).kind !== 'door'))
            if (listFallback && (await getAllowlist(eventSlug).catch(() => null))) {
              if (outcome === 'uncertain' && stationFailureIsOutage(error)) markDegraded(true)
              result = await previewOffline()
            } else {
              // La ficha no se pudo pedir y no hay lista: no se registró nada.
              // No es el "no pudimos confirmar" de un ingreso en duda.
              result = {
                ...NO_SCAN,
                outcome:
                  outcome === 'uncertain'
                    ? 'preview_uncertain'
                    : viaDni && outcome === 'rate_limited'
                      ? 'dni_throttled'
                      : outcome,
              }
            }
          }
        }
        if (!activeRef.current || lockedRef.current) return
        // Control de ingreso o pesaje sin señal: la lista (o este teléfono)
        // dice que ya entró hoy. Con señal lo decide el servidor (entry_verified).
        if (
          verifiesEntryRef.current &&
          result.outcome === 'already_used' &&
          result.local &&
          (enteredToday(result.previous?.at) || (result.byThisPhone && result.person?.kind === 'athlete'))
        ) {
          result = { ...result, outcome: 'entry_verified' }
        }
        // Ya entró hoy por esta puerta: ámbar con «Dejar reingresar».
        result = withReentry(result, code, { typedDni, feedback })
        if (result.outcome === 'identified') {
          // Pitido corto de "leído": quien escanea sabe sin mirar que ya está la ficha.
          playCheckinFeedback('identified', feedback)
          openCandidate(code, feedback, result)
          return
        }
        // Con la forma de lo escaneado, el rechazo sin ficha dice qué pasó
        // (no es de PLU, no se leyó bien…): ver stationRejection.
        showScan({ ...result, format: stationScanFormat(code) })
        playCheckinFeedback(result.outcome === 'checked_in' ? 'checkin_ok' : result.outcome, feedback)
        if (result.local) void readOffline()
      } finally {
        scanningRef.current = false
        if (activeRef.current) setBusy(false)
      }
    },
    [
      access,
      admitPractice,
      commitScan,
      eventSlug,
      kiosk,
      lockStation,
      markDegraded,
      onSellAtDoor,
      openCandidate,
      practiceCopy,
      readOffline,
      showScan,
      syncOffline,
      updateDeadline,
      withReentry,
      zoneName,
    ],
  )

  // La ficha abierta toma el teclado: Enter confirma y Esc cancela, también
  // con un lector USB conectado, salvo que se esté escribiendo en un campo.
  useEffect(() => {
    if (!candidate || exitOpen) return undefined
    confirmRef.current?.focus({ preventScroll: true })
    const openedAt = performance.now()
    let lastPrintableAt = -Infinity
    // Antes que el botón: un lector USB/BT "tipea" el código de OTRA persona
    // y cierra con Enter; ese Enter (o uno mantenido) no puede confirmar a la
    // persona que está en pantalla. Sólo vale un Enter suelto, con la ficha
    // abierta hace un momento.
    const guardEnter = (event) => {
      const now = performance.now()
      if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        lastPrintableAt = now
        return
      }
      if (event.key !== 'Enter') return
      if (event.repeat || now - lastPrintableAt < 150 || now - openedAt < 400) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    const onKey = (event) => {
      // El Esc que cerró otro diálogo (Salir) no es un "No pasa".
      if (event.defaultPrevented) return
      if (event.key === 'Escape') {
        event.preventDefault()
        rejectCandidate()
      }
    }
    window.addEventListener('keydown', guardEnter, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', guardEnter, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [candidate, exitOpen, rejectCandidate])

  // Cada escaneo trae el veredicto a la vista: con la página corrida (lista
  // de respaldo, tableta apaisada, el visor alto del teléfono) la respuesta
  // podía quedar arriba del encabezado y quien escanea no la veía. Con la
  // ficha abierta entra también la fila "Confirmar ingreso / No pasa". Si ya
  // se ve entero, no se mueve nada.
  useEffect(() => {
    if (!scanId) return
    const result = resultRef.current
    if (!result) return
    const until = (candidateRef.current && confirmGroupRef.current) || result
    // Posición de layout, no la de getBoundingClientRect: el veredicto está
    // entrando (translate + scale) y eso corría la cuenta unos 15 px.
    const top = layoutTop(result)
    const bottom = layoutTop(until) + until.offsetHeight
    const headerBottom = document.querySelector('.checkin-app__top')?.getBoundingClientRect().bottom ?? 0
    const delta = verdictScrollDelta({ top, bottom, viewportHeight: window.innerHeight, headerBottom })
    if (delta) window.scrollBy({ top: delta, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }, [scanId])

  const accessClosed = access === 'closed' || access === 'session_expired'
  // Sin red, o con red y el servidor sin responder: se opera con la lista.
  const usingList = (!online || degraded) && offline.hasList
  const scannerVisible = access === 'ready' && (online || usingList)
  const status = accessClosed
    ? access
    : candidate
      ? 'identified'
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
  const resultPerson = candidate ? candidate.person : showPerson ? scan.person : null
  // 12/12: dos casos donde "ya ingresó" / "QR vencido" no alcanzaba.
  // - El competidor que ya entró hoy, en el pesaje o el control: es atleta y
  //   va al pesaje (la ficha muestra categoría y tanda).
  // - Un pase de 1 día que se usó otro día: cuándo, para que no lo discutan.
  const usedWhen =
    !candidate && showPerson && status === 'expired' && scan.previous?.at && !enteredToday(scan.previous.at)
      ? formatStampTime(scan.previous.at, locale)
      : ''
  const briefKey =
    !candidate && status === 'entry_verified' && resultPerson?.kind === 'athlete'
      ? 'athlete_verified'
      : !candidate && status === 'reentry' && !scan.previous?.gate
        ? 'reentry_no_gate'
      : usedWhen
        ? 'used_other_day'
        : STATION_BRIEF.has(status)
          ? status
          : null
  // QR que no llevó a ninguna entrada: qué fue (no es de PLU, no se leyó,
  // otro evento, reemplazado, no existe) en vez de un "no encontrada" mudo.
  const rejection = !candidate && showPerson ? stationRejection(scan) : null
  // Con señal se ofrece buscar a la persona por DNI o nombre en «Aprobar QRs».
  // Si el veredicto salió de la lista del teléfono (todo lo que viene de ahí
  // trae `listAt`), el servidor no respondía: la búsqueda tampoco andaría.
  const fromList = Boolean(scan.local) || scan.listAt !== undefined
  const canLookup = Boolean(rejection) && online && !degraded && !fromList && Boolean(onSellAtDoor)
  // Una entrada sin pagar se resuelve acá mismo si la cuenta vende en la
  // puerta: efectivo cobrado o transferencia vista, y el QR sale por mail.
  // Sin conexión no: aprobar necesita al servidor.
  // Buscado por DNI y "no figura": puede ser una compra con el DNI de la
  // entrada cargado distinto. La hoja lo busca y, si no hay nada, explica qué
  // pasa con ese DNI.
  const unpaidAction =
    candidate || !showPerson || !online || !onSellAtDoor
      ? null
      : status === 'not_ready' && resultPerson?.kind === 'ticket'
        ? 'approve'
        : status === 'not_found' && ((scan.viaDni && scan.dni) || scan.purchaseCode)
          ? 'search'
          : scan.viaDni && scan.dni && scan.buyerPending
            ? 'buyer'
            : canLookup
              ? 'lookup'
              : null
  // Ya entró hoy: «Dejar reingresar» con lo que se escaneó (o el DNI tipeado).
  const reentryAction = !candidate && showPerson && status === 'reentry' && Boolean(scan.reentry?.code)
  useEffect(() => {
    if (!reentryAction) return
    clearTimeout(clearTimerRef.current)
    clearTimerRef.current = setTimeout(() => setScan(NO_SCAN), ACTION_CLEAR_MS)
  }, [scanId, reentryAction])
  const unpaidQuery = unpaidAction
    ? String(
        scan.dni ?? scan.purchaseCode ?? (unpaidAction === 'approve' ? resultPerson?.name : '') ?? '',
      ).trim()
    : ''
  // «Buscar por DNI o nombre» abre la búsqueda vacía, con el foco en el campo.
  const hasAction = unpaidAction === 'lookup' || Boolean(unpaidQuery)
  // El resultado con acción no se borra a los 8 s: queda 30 s o hasta el
  // próximo escaneo, para que el guardia llegue a tocar el botón.
  useEffect(() => {
    if (!hasAction) return
    clearTimeout(clearTimerRef.current)
    clearTimerRef.current = setTimeout(() => setScan(NO_SCAN), ACTION_CLEAR_MS)
  }, [scanId, hasAction])
  const customStatus = [
    'closed',
    'identified',
    'rejected',
    'loading',
    'offline',
    'offline_ready',
    'degraded_ready',
    'offline_not_found',
    'offline_door_code',
    'offline_dni',
    'dni_throttled',
    'offline_no_list',
    'offline_credential_invalid',
    'member_code',
    'dni_qr',
    'purchase_offline',
    'purchase_no_access',
    'dni_ambiguous',
    'queued_offline',
    'ready',
    'unavailable',
    'uncertain',
    'preview_uncertain',
  ].includes(status)
  const passed = status === 'checked_in' || status === 'entry_verified' || status === 'reentered'
  const waiting = status === 'ready' || status === 'loading'
  const StatusIcon = status === 'identified'
    ? UserCheck
    : status === 'reentry'
    ? RotateCcw
    : status === 'replayed_admission'
    ? History
    : status === 'practice_ok'
    ? GraduationCap
    : passed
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
  const listTime = offline.listAt ? formatStampTime(offline.listAt, locale, doorDate()) : ''
  // Lo validado sin señal dice contra qué lista y que falta confirmarlo.
  // Mostró el QR de la otra credencial de su juego (ENTRENADOR en la puerta
  // principal): el servidor tomó la de esta zona y el guardia lo lee.
  const shownCredential = candidate ? candidate.shownCredential : showPerson ? scan.shownCredential : null
  const localNote = shownCredential
    ? t('securityGate.station.shownCredential', {
        shown: shownCredential,
        credential: resultPerson?.credential || t('securityGate.station.otherCredential'),
      })
    : candidate
    ? candidate.local && candidate.listAt
      ? t('securityGate.station.offlineNote.local', {
          time: formatStampTime(candidate.listAt, locale, doorDate()),
        })
      : ''
    : showPerson && (scan.outcome === 'queued_offline' || scan.local) && scan.listAt
      ? t(
          scan.outcome === 'queued_offline' || scan.queued
            ? 'securityGate.station.offlineNote.queued'
            : 'securityGate.station.offlineNote.local',
          { time: formatStampTime(scan.listAt, locale, doorDate()) },
        )
      : ''
  const pendingSuffix = offline.pending === 1 ? 'One' : ''
  const syncLine = accessClosed
    ? access === 'closed' && offline.pending > 0
      ? t(`securityGate.station.sync.closedPending${pendingSuffix}`, { count: offline.pending })
      : ''
    : closingAt && offline.pending > 0
      ? t(`securityGate.station.sync.closing${pendingSuffix}`, {
          count: offline.pending,
          time: formatScheduleTime(new Date(closingAt).toISOString(), locale),
        })
    : usingList
      ? t(
          `securityGate.station.sync.${online ? 'degraded' : 'offline'}${
            offline.pending === 0 ? 'None' : offline.pending === 1 ? 'One' : ''
          }`,
          { count: offline.pending, time: listTime },
        )
      : online && offline.pending > 0
        ? t(`securityGate.station.sync.sending${offline.pending === 1 ? 'One' : ''}`, {
            count: offline.pending,
          })
        : ''

  return (
    <div className="checkin-app checkin-app--station">
      <header className="checkin-app__top">
        <div className="checkin-app__brand">
          <BrandLogo variant="argentina" height={28} />
          {/* La puerta asignada es lo que el personal necesita confirmar de un
              vistazo. El rótulo es corto ("Tu puesto"): "Área de seguridad"
              se cortaba con puntos suspensivos en el teléfono. */}
          <div className="checkin-app__brand-copy">
            <span className="checkin-app__station-area">{t('securityGate.station.zoneLabel')}</span>
            <strong>{zoneName || t('securityGate.station.title')}</strong>
          </div>
        </div>
        <div className="checkin-app__top-actions">
          {/* Ocultos (no desmontados) mientras se confirma un escaneo: al
              volver a montarse, el contador de la fila consultaba el servidor
              en cada escaneo. También en el molinete: toda cuenta de
              seguridad vende y habilita entradas desde su puesto. */}
          <div className="checkin-app__door-actions" hidden={Boolean(candidate)}>
            <DoorSaleButton
              variant="top"
              eventSlug={eventSlug}
              eventTitle={eventTitle}
              ticketTypes={ticketTypes}
              onSell={onSellAtDoor}
              onDiscard={onDiscardDoorSale}
              getDraft={getDoorSaleDraft}
              onCourtesy={onGrantDoorCourtesy}
              defaultOpen={openDoorSale}
              onAutoOpen={onDoorSaleAutoOpen}
            />
            <DoorQueueButton
              variant="top"
              eventSlug={eventSlug}
              eventTitle={eventTitle}
              enabled={Boolean(onSellAtDoor)}
              quiet={Boolean(candidate)}
            />
          </div>
          {/* Con el tutorial abierto, volver al puesto queda siempre a la vista
              (fuera de «Más»): es la única salida de la guía en el teléfono. */}
          {!candidate && tutorialOpen && (
            <button
              type="button"
              className="checkin-app__exit station-tutorial-toggle"
              aria-pressed
              aria-label={t('securityGate.station.tutorial.back')}
              onClick={() => setTutorialOpen(false)}
            >
              <ArrowLeft size={16} aria-hidden />
              <span>{t('securityGate.station.tutorial.back')}</span>
            </button>
          )}
          <StationToolsMenu label={t('securityGate.station.moreTools')}>
            {!candidate && !tutorialOpen && (
              <button
                type="button"
                data-station-tools-close
                className="checkin-app__exit station-tutorial-toggle"
                aria-pressed={false}
                aria-label={t('securityGate.station.tutorial.open')}
                onClick={() => setTutorialOpen(true)}
              >
                <BookOpen size={16} aria-hidden />
                <span>{t('securityGate.station.tutorial.open')}</span>
              </button>
            )}
            {/* En el menú del teléfono cada control lleva su rótulo; en la barra,
                el rótulo no se muestra y queda el control solo, como antes. */}
            <div className="station-tools__row">
              <span className="station-tools__caption" aria-hidden>
                {t('locale.label')}
              </span>
              <LanguageToggle compact />
            </div>
            <div className="station-tools__row">
              <span className="station-tools__caption" aria-hidden>
                {t('theme.label')}
              </span>
              <ThemeToggle compact />
            </div>
            <button
              type="button"
              data-station-tools-close
              className="checkin-app__exit"
              onClick={() => setExitOpen(true)}
              aria-label={t('admin.checkinApp.exit')}
            >
              <LogOut size={16} aria-hidden />
              <span>{t('admin.checkinApp.exit')}</span>
            </button>
          </StationToolsMenu>
        </div>
        {/* La nube va última: arriba a la derecha, siempre a la vista. Sin
            señal, tachada y con la cifra; tocándola, la lista de quiénes
            esperan enviarse y quiénes se enviaron recién. */}
        <DoorPendingSync
          eventSlug={eventSlug}
          isOnline={online}
          pendingCount={offline.pending}
          syncing={stationSyncing}
          revision={offline}
          includeForced={false}
          alwaysVisible
          onSync={() => syncOffline({ reopen: true })}
        />
      </header>
      {tutorialOpen ? (
        <main className="checkin-app__station checkin-app__station--guide">
          <DoorTutorial
            chapters={STATION_TUTORIAL.chapters}
            videoBase={STATION_TUTORIAL.videoBase}
            guidePath={STATION_TUTORIAL.guidePath}
            watchedKey={STATION_TUTORIAL.watchedKey}
            results={STATION_TUTORIAL.results}
            states={null}
            onWatchedChange={onTutorialWatched}
          >
            <StationCredentialGuide />
          </DoorTutorial>
        </main>
      ) : (
      <main
        className={`checkin-app__station${candidate || showPerson ? ' checkin-app__station--verdict' : ''}`}
        // El visor toma el color del veredicto (misma tabla que la ficha):
        // verde pasa, ámbar en duda o a otra puerta, rojo no pasa.
        data-outcome={candidate || showPerson ? status : undefined}
        data-scanned={(candidate || showPerson) && scanId > 0 ? 'true' : undefined}
      >
        <h1 className="visually-hidden">
          <ShieldCheck size={22} aria-hidden />
          {t('securityGate.station.title')}
        </h1>
        {/* "Listo" lo dice el visor (punto verde y "Cámara lista"): una tarjeta
            más arriba sólo empujaba la cámara hacia abajo. */}
        {status !== 'ready' && (
        <SecurityStationResult
          ref={resultRef}
          status={status}
          Icon={StatusIcon}
          label={
            // Práctica confirmada: dice qué pasaría, sin el verde de un ingreso.
            status === 'practice_ok'
              ? t('securityGate.station.practice.admitted')
              : rejection
              ? t(`securityGate.station.rejection.${rejection}.title`)
              : t(
                  briefKey
                    ? `securityGate.station.brief.${briefKey}`
                    : customStatus
                      ? `securityGate.station.${status}`
                      : `admin.checkin.scanner.outcome.${status}`,
                  {
                    seconds: scan.agoSeconds ?? 0,
                    when: usedWhen,
                    time: scan.previous?.at ? formatScheduleTime(scan.previous.at, locale) : '',
                    gate: scan.previous?.gate ?? '',
                  },
                )
          }
          person={resultPerson}
          // El reingreso ya dice en el título a qué hora y por dónde entró.
          previous={!candidate && showPerson && status !== 'reentry' ? scan.previous : null}
          scanId={candidate || showPerson ? scanId : 0}
          clearMs={
            candidate
              ? CONFIRM_TIMEOUT_MS
              : hasAction || reentryAction
                ? ACTION_CLEAR_MS
                : showPerson
                  ? RESULT_CLEAR_MS
                  : 0
          }
          note={localNote}
          next={
            unpaidAction === 'buyer'
              ? t(`securityGate.station.unpaidNext.buyer.${scan.buyerPending.channel}`, {
                  count: scan.buyerPending.entries,
                  amount:
                    scan.buyerPending.amount != null
                      ? money(scan.buyerPending.amount, locale, scan.buyerPending.currency)
                      : '',
                })
              : rejection && unpaidAction !== 'search'
              ? t(`securityGate.station.rejection.${rejection}.${canLookup ? 'next' : 'nextDesk'}`)
              : unpaidAction
              ? t(`securityGate.station.unpaidNext.${unpaidAction}`)
              : !candidate && briefKey
              ? t(`securityGate.station.briefNext.${briefKey}`)
              : !candidate && STATION_NEXT_STEPS.has(status)
              ? t(
                  status === 'not_found' && scan.viaDni
                    ? 'securityGate.station.dni.notFoundNext'
                    : `admin.checkin.scanner.next.${status}`,
                )
              : ''
          }
        />
        )}
        {hasAction && (
          <button
            type="button"
            className="btn btn--primary station-unpaid__approve"
            onClick={() => {
              // El resultado no se borra debajo de la hoja: queda para cuando vuelve.
              clearTimeout(clearTimerRef.current)
              setApproveQuery(unpaidQuery)
            }}
          >
            {unpaidAction === 'lookup' ? <Search size={20} aria-hidden /> : <QrCode size={20} aria-hidden />}
            {t(
              unpaidAction === 'lookup'
                ? 'securityGate.station.rejection.search'
                : unpaidAction === 'search'
                ? 'securityGate.station.unpaidSearch'
                : unpaidAction === 'buyer'
                  ? 'securityGate.station.unpaidBuyer'
                  : 'securityGate.station.unpaidApprove',
            )}
          </button>
        )}
        {reentryAction && (
          <button
            type="button"
            className="btn btn--primary station-unpaid__approve"
            disabled={busy}
            onClick={() => void reenterScan()}
          >
            <RotateCcw size={20} aria-hidden />
            {t('securityGate.station.reentryAdmit')}
          </button>
        )}
        {approveQuery !== null && (
          <DoorQueueSheet
            eventSlug={eventSlug}
            eventTitle={eventTitle}
            initialQuery={approveQuery}
            onClose={() => {
              setApproveQuery(null)
              setScan(NO_SCAN)
            }}
          />
        )}
        {candidate && (
          <div
            ref={confirmGroupRef}
            className="station-confirm"
            role="group"
            aria-label={t('securityGate.station.identified')}
          >
            {candidate.typedDni && (
              <p className="station-confirm__dni" role="note">
                <IdCard size={20} aria-hidden />
                <span>{t('securityGate.station.confirm.dniCheck')}</span>
              </p>
            )}
            <div className="station-confirm__actions">
              <button
                ref={confirmRef}
                type="button"
                className="btn btn--primary station-confirm__admit"
                onClick={confirmCandidate}
              >
                <CheckCircle2 size={20} aria-hidden />
                {t('securityGate.station.confirm.admit')}
              </button>
              <button
                type="button"
                className="btn btn--ghost station-confirm__reject"
                onClick={rejectCandidate}
              >
                <X size={20} aria-hidden />
                {t('securityGate.station.confirm.reject')}
              </button>
            </div>
            <p className="station-confirm__hint">
              {t('securityGate.station.confirm.keys')}
              <span className="visually-hidden">
                {' · '}
                {t('securityGate.station.confirm.expires', { seconds: CONFIRM_TIMEOUT_MS / 1000 })}
              </span>
            </p>
          </div>
        )}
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
            paused={Boolean(candidate)}
            refocusAfterHold
            manualSubmitLabel={kiosk ? undefined : t('securityGate.station.verify')}
            compact
            holdRepeat
            rescanReady={scan.outcome === 'uncertain' || scan.outcome === 'preview_uncertain'}
            rescanKey={rescanKey}
            rescanLabel={showPerson && !candidate ? t('securityGate.station.scanAnother') : ''}
            onRescan={showPerson && !candidate ? scanAnother : null}
            privateStation
            dniLookup={!kiosk}
            onScan={handleScan}
          />
        )}
        {/* Primera vez: se va con el primer video visto o el primer escaneo del turno. */}
        {status === 'ready' && tutorialWatched === 0 && scanId === 0 && (
          <p className="station-tutorial-hint">
            <BookOpen size={18} aria-hidden />
            <span>{t('securityGate.station.tutorial.hint')}</span>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setTutorialOpen(true)}>
              {t('securityGate.station.tutorial.hintAction')}
            </button>
          </p>
        )}
        {access === 'ready' && !kiosk && !candidate && (
          <StationDoorListDownload eventSlug={eventSlug} online={online} />
        )}
      </main>
      )}
      {/* "¿Está todo OK?" cada 40 min. Nunca tapa una ficha que espera
          Pasa/No pasa; el molinete no tiene a quién preguntarle. */}
      {!kiosk && accountId ? (
        <StaffPulsePrompt
          eventSlug={eventSlug}
          accountId={accountId}
          pendingOffline={offline.pending}
          online={online}
          gate={zoneName || null}
          hidden={Boolean(candidate) || busy || exitOpen}
        />
      ) : null}
      {exitOpen ? (
        <CheckInExitDialog
          pendingCount={offline.pending}
          isOnline={online}
          onSync={() => void syncOffline({ reopen: true })}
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
