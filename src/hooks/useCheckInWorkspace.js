import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock, GraduationCap, HelpCircle, ScanLine, XCircle } from 'lucide-react'
import { parsePracticeScan } from '../lib/practiceQr.js'
import { useI18n } from '../i18n/I18nProvider.jsx'
import { useOfflineCheckinSync } from './useOfflineCheckinSync.js'
import { buildEventTicketAddonReport } from '../lib/ticketAddons.js'
import { buildCredentialUrl, parseCredentialScan } from '../lib/credentialQr.js'
import {
  checkinLookupQuery,
  needsCheckinLookup,
  parseManualCheckinCode,
} from '../lib/manualCheckinCode.js'
import { isCameraReadDni } from '../lib/scanSourceDni.js'
import { prepareCheckinScan } from '../lib/doorSpokenCode.js'
import { getFeedbackTone, playCheckinFeedback } from '../lib/checkinFeedback.js'
import { CHECKIN_SYNC, isSnapshotFresh } from '../lib/checkinSyncConfig.js'
import { doorDate } from '../lib/doorClock.js'
import {
  enqueueCheckin,
  findInAllowlist,
  findLocalAdmission,
  findMatchesInAllowlist,
  getAllowlist,
  markCheckedInLocally,
  purgeDoorAllowlists,
  ticketLocalWindowKey,
} from '../lib/offlineCheckinDb.js'
import { createCoalescer } from './useBroadcastTopic.js'
import { ApiError } from '../lib/api.js'
import { checkInTicketById, enableTicketForToday, lookupCheckinCredentials } from '../services/ticketApi.js'
import { credentialOpensZone } from '../services/securityZoneService.js'
import { WARMUP_ZONE_SCOPE } from '../lib/warmupAccess.js'
import { TICKET_VALIDITY_STATUS, ticketValidityStatus } from '../lib/ticketValidity.js'
import { competitorAccessWindowKey, ticketRequiresLiveDoor } from '../lib/ticketValidityPolicy.js'
import {
  buildTicketRow,
  admitBlockReason,
  canAdmitCheckinRow,
  findBundleGateSibling,
  checkinRejectionOutcome,
  kioskAdmissionKey,
  resolveCredentialScan,
  SCAN_HISTORY_LIMIT,
} from '../services/checkinScanService.js'
import {
  applyServerAdmissions,
  buildCheckinRows,
  filterCheckinRows,
  mapAllowlistToCheckinSources,
  sortCheckinRows,
  summarizeCheckinRows,
} from '../services/checkinWorkspaceService.js'
import { resolveDoorScan } from '../services/checkinScanBudget.js'
import { buildOfflineScanResult } from '../services/offlineScanVerdict.js'
import { downloadAllowlist as refreshCheckinAllowlist } from '../services/offlineCheckinSync.js'
import { reportScanAttempt } from '../services/checkinTelemetry.js'
import { classifyCheckinFailure, existingCheckIn, isPendingOperation, isRetryableCheckinFailure } from '../services/checkinFailure.js'
import { runDoorAdmission, runDoorAttempts } from '../services/doorRetry.js'
import { isSupabaseConfigured } from '../lib/supabaseClient.js'
import { subscribeTopic } from '../lib/realtimeTopics.js'
import { readCheckinBroadcastSlug } from '../services/checkinRealtime.js'
import { checkinZoneScope } from '../../shared/securityZoneScope.js'

const MAX_SCAN_HISTORY = SCAN_HISTORY_LIMIT
const COUNTER_REFRESH_MS = 30_000
// Un ingreso en otra puerta cambia la huella de la lista offline, así que con
// la puerta llena cada `checkin-changed` la bajaba entera en todos los
// teléfonos cada ~5 s. Por ingresos ajenos alcanza con releerla cada tanto:
// el servidor igual frena el doble ingreso en vivo (PLU06). Una cancelación,
// una inscripción o una reconexión sí la bajan al toque.
const ALLOWLIST_CHECKIN_REFRESH_MS = 20_000

// La marca local de "ya entró" vale por jornada: el día 2 de un evento de
// varias, lo que este teléfono dejó pasar ayer no puede seguir como "Ingresó".
function localAdmissionKey(rowId, at = doorDate()) {
  return `${rowId}|${competitorAccessWindowKey(at)}`
}
const FEEDBACK_STORAGE_KEY = 'plu-checkin-feedback'

export const TYPE_FILTERS = [
  ['all', 'admin.checkin.filterAllTypes'],
  ['atleta', 'admin.checkin.athlete'],
  ['espectador', 'admin.checkin.spectator'],
  ['coach', 'admin.checkin.coach'],
]

export const STATUS_FILTERS = [
  ['all', 'admin.checkin.filterAllStatuses'],
  ['ready', 'admin.checkin.filterReady'],
  ['done', 'admin.checkin.filterDone'],
  // Pagas que valen otro día: sólo aparece si hay (ver `statusOptions`).
  ['upcoming', 'admin.checkin.filterUpcoming'],
  ['unpaid', 'admin.checkin.filterUnpaid'],
  ['pending', 'admin.checkin.filterPending'],
  // Sólo aparece cuando hay algo que cobrar: ver `statusOptions`.
  ['to_validate', 'admin.checkin.filterToValidate'],
]

/** Contador de `summarizeCheckinRows` que le corresponde a cada filtro. */
const STATUS_FILTER_COUNT_KEYS = Object.freeze({
  all: 'total',
  ready: 'ready',
  done: 'done',
  upcoming: 'upcoming',
  unpaid: 'unpaid',
  pending: 'pending',
  to_validate: 'toValidate',
})

const DOOR_TIMEOUT_MS = CHECKIN_SYNC.doorRequestTimeoutMs

export const SCAN_VERDICT_META = {
  // Habilitado todavía no es "entró": falta tocar Registrar. Es una acción
  // pendiente, con su propio ícono y tono; el verde lleno es sólo el ingreso.
  ready: { Icon: ScanLine, tone: 'action' },
  checked_in: { Icon: CheckCircle2, tone: 'success' },
  // Un QR que ya entró es un rechazo, no una espera.
  already_used: { Icon: XCircle, tone: 'danger' },
  not_ready: { Icon: HelpCircle, tone: 'warning' },
  no_registration: { Icon: HelpCircle, tone: 'warning' },
  not_found: { Icon: XCircle, tone: 'danger' },
  invalid: { Icon: XCircle, tone: 'danger' },
  queued_offline: { Icon: Clock, tone: 'warning' },
  wrong_zone: { Icon: AlertTriangle, tone: 'warning' },
  other_event: { Icon: XCircle, tone: 'danger' },
  not_yet_valid: { Icon: Clock, tone: 'warning' },
  expired: { Icon: XCircle, tone: 'danger' },
  // No son veredictos sobre el QR: el servidor no pudo contestar, o la sesión
  // del puesto venció. Se muestran como lo que son, nunca como "no encontrada".
  service_unavailable: { Icon: AlertTriangle, tone: 'warning' },
  session_expired: { Icon: XCircle, tone: 'danger' },
  // La búsqueda manual con una cuenta sin permiso para este evento (403 de
  // alcance): no es un veredicto sobre el número tipeado.
  no_event_access: { Icon: XCircle, tone: 'danger' },
  door_malformed: { Icon: HelpCircle, tone: 'warning' },
  // Búsqueda por DNI con más de una credencial (entrenador, o entrada +
  // inscripción): no es un veredicto, es "elegí cuál".
  multiple_matches: { Icon: HelpCircle, tone: 'warning' },
  rate_limited: { Icon: AlertTriangle, tone: 'warning' },
  needs_online: { Icon: AlertTriangle, tone: 'warning' },
  // El ingreso no se pudo guardar en el teléfono (IndexedDB lleno o bloqueado).
  storage_failed: { Icon: XCircle, tone: 'danger' },
  // QR de la hoja de práctica de Seguridad: no es una credencial, y la mesa lo
  // dice en vez de "no encontrada".
  practice: { Icon: GraduationCap, tone: 'action' },
}

/**
 * `checkInTicketAction` (useAppData.js) devuelve el outcome que clasificó
 * `checkinRejectionOutcome` por código PLU. Acá sólo se traduce al outcome de
 * UI que ya sabe render `SCAN_VERDICT_META` — `not_paid` sigue llamándose
 * `not_ready` en la UI por compatibilidad con el resto del workspace.
 */
const CHECKIN_REJECTION_UI_OUTCOME = Object.freeze({
  wrong_zone: 'wrong_zone',
  not_paid: 'not_ready',
  expired: 'expired',
  not_yet_valid: 'not_yet_valid',
  not_found: 'not_found',
  forbidden: 'not_ready',
  // QR reemplazado por una reemisión: no vale, pedir el vigente.
  reissued: 'invalid',
  // Resultado técnico del motor (clave reusada): no es un veredicto del QR.
  uncertain: 'service_unavailable',
})

/**
 * Qué mostrar ante un rechazo del servidor al admitir. Un outcome que esta
 * versión no conoce no puede quedar en silencio con la tarjeta en "Habilitado":
 * se muestra como inválido.
 */
function rejectionUiOutcome(result) {
  return CHECKIN_REJECTION_UI_OUTCOME[result?.outcome] ?? 'invalid'
}

/**
 * Ingreso en vivo de una fila de la lista offline v2, que no trae el token del
 * QR (pasa cuando hay señal pero la lista del servidor todavía no cargó). Mismo
 * resultado que `onCheckInTicket`: `ok`, rechazo con su outcome o `not_found`.
 * Un error de red sube, y quien llama lo encola como cualquier otro ingreso.
 */
async function admitTicketRowById(row, { eventSlug, gate, timeoutMs, idempotencyKey }) {
  try {
    const { ticket, checkIn } = await checkInTicketById(row.ticketId, gate, { eventSlug, timeoutMs, idempotencyKey })
    return { outcome: 'ok', ticket: { ...ticket, checkedInAt: checkIn?.scannedAt ?? null } }
  } catch (error) {
    if (isPendingOperation(error)) throw error
    if (error instanceof ApiError && error.status === 409) {
      return { outcome: checkinRejectionOutcome(error), error: error.message, checkIn: existingCheckIn(error) }
    }
    if (error instanceof ApiError && error.status === 404) return { outcome: 'not_found' }
    throw error
  }
}

function admissionKeys(target) {
  return {
    qrToken: target?.qrToken ?? target?.row?.qrToken ?? target?.ticket?.qrToken ?? null,
    // Fila de la lista offline v2: sin token, con id de entrada.
    ticketId: target?.ticketId ?? target?.row?.ticketId ?? null,
    registrationId: target?.registrationId ?? target?.row?.registrationId ?? null,
  }
}

/** ¿El veredicto (o la entrada del historial) es de esta misma persona? */
function sameAdmissionTarget(left, right) {
  const a = admissionKeys(left)
  const b = admissionKeys(right)
  return Boolean(
    (a.qrToken && a.qrToken === b.qrToken) ||
      (a.ticketId && a.ticketId === b.ticketId) ||
      (a.registrationId && a.registrationId === b.registrationId),
  )
}

/**
 * Ids de fila que puede tener una misma persona en la lista: con la lista
 * descargada la entrada es `tkt-<qr>` y con la del servidor `tkt-<id>`.
 */
function admissionRowIds(target) {
  const { qrToken, registrationId } = admissionKeys(target)
  return [
    target?.row?.id,
    qrToken ? `tkt-${qrToken}` : null,
    registrationId ? `reg-${registrationId}` : null,
  ].filter(Boolean)
}

/** Rechequeo local previo a admitir: el backend repite esta misma barrera. */
function ticketTemporalOutcome(ticket) {
  const validity = ticketValidityStatus(ticket, doorDate())
  if (validity === TICKET_VALIDITY_STATUS.EXPIRED) return 'expired'
  if (validity === TICKET_VALIDITY_STATUS.UPCOMING) return 'not_yet_valid'
  return null
}

/**
 * El servidor dice "habilitado", pero este teléfono tiene ese mismo ingreso
 * en la cola (o ya lo dejó pasar hoy sin señal): el servidor todavía no lo
 * recibió. Se muestra "ya ingresó por este puesto" en lugar de abrir dos veces.
 */
async function guardLocalAdmission(result, eventSlug, zoneScope = null) {
  if (result?.outcome !== 'ready' || !result.canCheckIn) return result
  const ticket = result.row ?? result.ticket ?? {}
  try {
    const found = await findLocalAdmission(eventSlug, {
      kind: result.kind,
      qrToken: result.kind === 'ticket' ? (result.qrToken ?? ticket.qrToken ?? null) : null,
      registrationId: result.kind === 'registration' ? (result.registrationId ?? null) : null,
      accessUsageMode: ticket.accessUsageMode ?? result.ticket?.accessUsageMode ?? null,
      accessWindowKey: ticket.accessWindowKey ?? result.ticket?.accessWindowKey ?? null,
      credentialScopes: ticket.credentialScopes ?? result.ticket?.credentialScopes ?? null,
      zoneScope,
    })
    if (!found) return result
  } catch {
    return result
  }
  return {
    ...result,
    outcome: 'already_used',
    canCheckIn: false,
    status: 'usada',
    localPending: true,
  }
}

/** Ya ingresó: con la hora y el puesto que manda el servidor (PLU06). */
function withExistingCheckIn(row, checkIn) {
  if (!row) return row
  return {
    ...row,
    status: 'usada',
    checkedInAt: checkIn?.at ?? row.checkedInAt ?? null,
    checkedInGate: checkIn?.gate ?? row.checkedInGate ?? null,
  }
}

/** Sesión vencida o sin permiso: la lista que identifica personas se borra. */
function purgeListsOnAuth(error, onPurged) {
  if (classifyCheckinFailure(error) !== 'auth') return
  try {
    void purgeDoorAllowlists().catch(() => {})
  } catch {
    // Sin almacenamiento no hay lista que borrar.
  }
  onPurged?.()
}

/**
 * Qué veredicto mostrar ante un error NO reintentable de la puerta. Lo usan el
 * escaneo (`publishFailure`) y la búsqueda manual por DNI o número de compra.
 *
 * En la búsqueda (`lookup`) no hay ninguna credencial de la que decir "es de
 * otro evento": el 403 de alcance (`event_scope` / `event_not_assigned`) es
 * que ESTA cuenta no tiene permiso para el evento, y un 400 es un código mal
 * formado. Antes los dos salían como "no encontrada" con la pista "ninguna
 * entrada tiene ese código", y el guardia buscaba un error de tipeo que no había.
 */
function checkinFailureOutcome(error, { lookup = false } = {}) {
  const failure = classifyCheckinFailure(error)
  if (failure === 'auth') return 'session_expired'
  if (failure === 'other_event') return lookup ? 'no_event_access' : 'other_event'
  if (lookup && error instanceof ApiError && error.status === 400) return 'invalid'
  return 'not_found'
}

function readFeedbackPrefs() {
  if (typeof window === 'undefined') {
    return { soundEnabled: true, vibrateEnabled: true }
  }

  try {
    const stored = window.sessionStorage.getItem(FEEDBACK_STORAGE_KEY)
    if (!stored) return { soundEnabled: true, vibrateEnabled: true }
    return JSON.parse(stored)
  } catch {
    return { soundEnabled: true, vibrateEnabled: true }
  }
}

/** `30111222` o `30.111.222`: forma de DNI tipeado, no de socio dictado. */
function looksLikeTypedDni(raw) {
  const value = String(raw ?? '').trim()
  return /^\d{7,8}$/.test(value) || /^\d{1,2}\.\d{3}\.\d{3}$/.test(value)
}

/**
 * `2412` o `26865`: dígitos pegados, sin `TCK-` ni `#`. Es el número impreso de
 * una compra (`parseManualCheckinCode`) y a la vez un socio cantado sin espacio
 * (año 2024, serial 12). El socio con separador (`24 12`, `24-12`) no entra.
 */
function looksLikeBareTicketNumber(raw) {
  return /^\d{1,5}$/.test(String(raw ?? '').trim())
}

function buildHistoryEntry(resolved, raw) {
  const name =
    resolved.row?.name ?? resolved.athlete?.fullName ?? resolved.ticket?.attendeeName ?? null
  const document =
    resolved.row?.document ?? resolved.athlete?.documentId ?? resolved.ticket?.attendeeDni ?? null

  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    scannedAt: new Date().toISOString(),
    outcome: resolved.outcome ?? 'invalid',
    tone: getFeedbackTone(resolved.outcome ?? 'invalid'),
    name,
    document,
    type:
      resolved.row?.type ??
      (resolved.kind === 'registration'
        ? 'atleta'
        : resolved.kind === 'ticket'
          ? 'espectador'
          : null),
    credentialLabel: resolved.row?.credentialLabel ?? resolved.ticket?.credentialLabel ?? null,
    rowId: resolved.row?.id ?? null,
    checkedIn: false,
    raw,
    snapshot: resolved,
  }
}

export function useCheckInWorkspace({
  athletes,
  canCheckIn,
  canEnableTickets = false,
  canForceCheckIn = false,
  eventDays = [],
  eventSlug = 'pitbull-classic-2026',
  onApproveTicketOrder,
  onCheckInRegistration,
  onCheckInTicket,
  onRedeemTicketAddon,
  onRefreshTickets,
  /**
   * Relee el padrón del panel (`refreshAthleteData`). Sólo se usa si las filas
   * de atletas salen de ahí y no de la lista offline, ante un aviso de
   * inscripción: sin esto un admin en la puerta veía el cambio a los 2 min.
   */
  onRefreshRegistrations,
  onRejectTicketOrder,
  memberships = [],
  payments = [],
  registrations,
  /** Puesto de quien opera. Nulo = no filtra zona (misma regla que el API). */
  securityZone = null,
  ticketTypes = [],
  tickets,
}) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [type, setType] = useState('all')
  const [day, setDay] = useState('all')
  const [checkinStatus, setCheckinStatus] = useState('all')
  const [credential, setCredential] = useState('all')
  // A–Z o "Últimas vendidas" (ver sortCheckinRows).
  const [order, setOrder] = useState('name')
  const [scanResult, setScanResult] = useState(null)
  const [scanBusy, setScanBusy] = useState(false)
  const checkInLockRef = useRef(false)
  // Un QR lento no puede pisar el resultado de uno más nuevo: con dos
  // escaneos seguidos la respuesta tardía mostraba la persona equivocada.
  const scanSeqRef = useRef(0)
  // El ingreso ya se encoló o se confirmó: una respuesta tardía no lo reabre.
  const scanSettledRef = useRef(false)
  // A quién se le mostró "no se pudo guardar". Si la escritura igual terminó
  // (se pasó del plazo, no falló), el reintento la encuentra en la cola: es
  // ese mismo ingreso, no un "ya ingresó".
  const storageFailedRef = useRef(null)
  // Veredicto del servidor que todavía no llegó cuando se mostró la lista
  // local: "Registrar" lo espera antes de decidir si encola.
  const pendingNetworkRef = useRef(null)
  const [highlightRowId, setHighlightRowId] = useState(null)
  const [scanHistory, setScanHistory] = useState([])
  const [activeHistoryId, setActiveHistoryId] = useState(null)
  const [feedbackPrefs, setFeedbackPrefs] = useState(readFeedbackPrefs)
  const [redeemBusyId, setRedeemBusyId] = useState(null)
  const [redeemError, setRedeemError] = useState('')
  const [allowlistSources, setAllowlistSources] = useState(null)
  const [localAdmittedIds, setLocalAdmittedIds] = useState(() => new Set())
  const offlineSync = useOfflineCheckinSync(eventSlug, canCheckIn)
  const noteSnapshot = offlineSync.noteSnapshot
  const pullAllowlist = offlineSync.downloadAllowlist
  const drainAndPull = offlineSync.reloadAndSync
  const admissionBaselineSlug = useRef(null)
  const admissionPullGen = useRef(0)
  // El control de ingreso (segunda puerta) valida como la puerta general.
  const zoneScope = checkinZoneScope(securityZone?.scope ?? null)
  const liveRegistrations = useMemo(
    () => (registrations ?? []).filter((row) => !eventSlug || row.eventSlug === eventSlug),
    [eventSlug, registrations],
  )
  const liveTickets = useMemo(
    () => (tickets ?? []).filter((row) => !eventSlug || row.eventSlug === eventSlug),
    [eventSlug, tickets],
  )
  const hasLiveRegistrations = liveRegistrations.length > 0 && (athletes?.length ?? 0) > 0
  const hasLiveList = hasLiveRegistrations || liveTickets.length > 0

  function persistFeedbackPrefs(next) {
    setFeedbackPrefs(next)
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify(next))
    }
  }

  function prependHistoryEntry(entry) {
    setScanHistory((current) => [entry, ...current].slice(0, MAX_SCAN_HISTORY))
    setActiveHistoryId(entry.id)
  }

  /**
   * Anota en el historial lo que respondió el servidor, solo si el último
   * escaneo es de la misma persona: admitir a otro desde la lista no puede
   * marcar "Ingresó" al que se escaneó antes, ni un "ya ingresó" de otra
   * puerta contar como ingreso de este puesto.
   */
  function markHistoryAdmission(target, serverOutcome) {
    if (!activeHistoryId) return
    setScanHistory((current) =>
      current.map((item) => {
        if (item.id !== activeHistoryId || !sameAdmissionTarget(item.snapshot, target)) return item
        return serverOutcome === 'ok'
          ? { ...item, checkedIn: true, outcome: 'checked_in', tone: getFeedbackTone('checkin_ok') }
          : { ...item, outcome: 'already_used', tone: getFeedbackTone('already_used') }
      }),
    )
  }

  useEffect(() => {
    onRefreshTickets?.(eventSlug)
  }, [eventSlug, onRefreshTickets])

  useEffect(() => {
    if (hasLiveRegistrations || !eventSlug) return undefined
    let live = true

    async function hydrate() {
      let cached = null
      try {
        cached = await getAllowlist(eventSlug)
      } catch {
        cached = null
      }
      if (!live) return
      if (cached) {
        setAllowlistSources(mapAllowlistToCheckinSources(cached, eventSlug))
        noteSnapshot?.(cached.downloadedAt)
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      if (isSnapshotFresh(cached?.downloadedAt)) return
      try {
        const saved = await refreshCheckinAllowlist(eventSlug)
        if (!live || !saved) return
        setAllowlistSources(mapAllowlistToCheckinSources(saved, eventSlug))
        noteSnapshot?.(saved.downloadedAt)
      } catch {
        // Sin red o sin permiso de bajarla: queda la foto que ya estaba.
      }
    }

    hydrate()
    return () => {
      live = false
    }
  }, [eventSlug, hasLiveRegistrations, noteSnapshot])

  const applyAllowlist = useCallback(
    (saved) => {
      if (!saved || !eventSlug) return
      setAllowlistSources(mapAllowlistToCheckinSources(saved, eventSlug))
      noteSnapshot?.(saved.downloadedAt)
    },
    [eventSlug, noteSnapshot],
  )

  useEffect(() => {
    if (!offlineSync.lastDownloadedAt || !canCheckIn) return undefined
    let active = true
    void getAllowlist(eventSlug).then((saved) => {
      if (active) applyAllowlist(saved)
    }).catch(() => {})
    return () => { active = false }
  }, [applyAllowlist, canCheckIn, eventSlug, offlineSync.lastDownloadedAt])

  const reloadAndSync = useCallback(async () => {
    if (!drainAndPull) return null
    const saved = await drainAndPull()
    applyAllowlist(saved)
    return saved
  }, [applyAllowlist, drainAndPull])

  const downloadWorkspaceAllowlist = useCallback(async () => {
    const saved = await pullAllowlist()
    applyAllowlist(saved)
    return saved
  }, [applyAllowlist, pullAllowlist])

  // Única puerta de entrada a "releer entradas + foto de ingresos". Un ingreso
  // propio y su eco en vivo (`tickets-changed`, ~400 ms después) caen en la
  // misma ventana y bajan la lista una sola vez: antes cada escaneo la bajaba
  // dos veces completa, y con cientos de entradas eso era tráfico por ingreso.
  // Con la puerta llena los avisos no paran: el coalescer agrupa la ráfaga y
  // relee como mucho una vez por `maxWaitMs`, y nunca dos relecturas juntas.
  const runLiveRefreshRef = useRef(() => {})
  const registrationNoticeRef = useRef(false)
  const allowlistNoticeRef = useRef(true)
  const lastAllowlistPullRef = useRef(0)
  runLiveRefreshRef.current = () => {
    onRefreshTickets?.(eventSlug)
    if (registrationNoticeRef.current) {
      registrationNoticeRef.current = false
      if (hasLiveRegistrations) onRefreshRegistrations?.({ silent: true })
    }
    const now = Date.now()
    if (!allowlistNoticeRef.current && now - lastAllowlistPullRef.current < ALLOWLIST_CHECKIN_REFRESH_MS) {
      return Promise.resolve()
    }
    allowlistNoticeRef.current = false
    lastAllowlistPullRef.current = now
    return Promise.resolve()
      .then(() => pullAllowlist?.())
      .then(applyAllowlist)
      .catch(() => {
        // Falló: la próxima relectura la vuelve a intentar sin esperar los 20 s.
        allowlistNoticeRef.current = true
      })
  }
  const liveRefreshRef = useRef(null)
  if (!liveRefreshRef.current) {
    let inFlight = false
    let again = false
    const coalescer = createCoalescer(
      () => {
        if (inFlight) {
          again = true
          return
        }
        inFlight = true
        Promise.resolve(runLiveRefreshRef.current()).finally(() => {
          inFlight = false
          if (again) {
            again = false
            coalescer.trigger()
          }
        })
      },
      { debounceMs: 1_000, maxWaitMs: 5_000 },
    )
    liveRefreshRef.current = coalescer
  }
  const refreshLiveCheckins = useCallback(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    liveRefreshRef.current?.trigger()
  }, [])

  useEffect(() => {
    if (!(offlineSync.syncRevision > 0)) return
    allowlistNoticeRef.current = true
    refreshLiveCheckins()
  }, [offlineSync.syncRevision, refreshLiveCheckins])

  // Al despertar el teléfono se relee enseguida: si el socket no llegó a
  // reportar la caída, la puerta mostraba datos viejos hasta el próximo sondeo.
  useEffect(() => {
    if (!eventSlug) return undefined
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') return
      allowlistNoticeRef.current = true
      refreshLiveCheckins()
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [eventSlug, refreshLiveCheckins])

  useEffect(() => {
    if (!canCheckIn || !eventSlug || !onRefreshTickets) return undefined
    const refreshTickets = () => onRefreshTickets(eventSlug)
    window.addEventListener('online', refreshTickets)
    return () => window.removeEventListener('online', refreshTickets)
  }, [canCheckIn, eventSlug, onRefreshTickets])

  // Con varias puertas abiertas los contadores sólo se movían con los ingresos
  // de ESTE equipo. Cada tanto se piden de nuevo las entradas y la foto de
  // ingresos, y sólo con la pestaña a la vista: de fondo o sin señal no aporta.
  useEffect(() => {
    if (!eventSlug || !onRefreshTickets) return undefined
    const intervalId = window.setInterval(() => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return
      refreshLiveCheckins()
    }, COUNTER_REFRESH_MS)
    return () => window.clearInterval(intervalId)
  }, [eventSlug, onRefreshTickets, refreshLiveCheckins])

  useEffect(() => () => liveRefreshRef.current?.cancel(), [])

  useEffect(() => {
    if (!eventSlug || !hasLiveList || admissionBaselineSlug.current === eventSlug) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    admissionBaselineSlug.current = eventSlug
    const generation = ++admissionPullGen.current
    Promise.resolve()
      .then(() => pullAllowlist?.())
      .then((saved) => {
        if (admissionPullGen.current !== generation) return
        applyAllowlist(saved)
      })
      .catch(() => {
        if (admissionPullGen.current === generation) admissionBaselineSlug.current = null
      })
  }, [applyAllowlist, eventSlug, hasLiveList, pullAllowlist])

  useEffect(() => {
    if (!eventSlug || !isSupabaseConfigured) return undefined
    let disposed = false
    let lostConnection = false

    // Canal compartido por tópico (lib/realtimeTopics.js): Métricas escucha el
    // mismo `event-checkin:` y, al cerrarse, ya no le apaga el vivo a la puerta.
    const leave = subscribeTopic(`event-checkin:${eventSlug}`, {
      onEvent: (event, message) => {
        if (disposed || readCheckinBroadcastSlug(message) !== eventSlug) return
        if (event === 'checkin-changed') {
          void refreshLiveCheckins()
        } else if (event === 'tickets-changed') {
          // Una entrada cancelada, aprobada o una invitación nueva
          // (20271124110000): mismo tópico y mismo contrato sin datos. La
          // relectura refresca la lista viva y la offline, así una
          // cancelación llega a la puerta que después se quede sin señal.
          allowlistNoticeRef.current = true
          void refreshLiveCheckins()
        } else if (event === 'registrations-changed') {
          // Una inscripción aprobada o dada de baja, una tanda que se movió o
          // un QR regenerado (20271209100000): la lista offline suelta el QR
          // viejo y la entrada en calor usa la tanda nueva.
          registrationNoticeRef.current = true
          allowlistNoticeRef.current = true
          void refreshLiveCheckins()
        }
      },
      // Lo que pasó con el socket caído no se vuelve a anunciar: al reconectar
      // se relee una vez, sin esperar el sondeo de 30 s.
      onStatus: (status) => {
        if (disposed) return
        if (status === 'SUBSCRIBED') {
          if (lostConnection) {
            registrationNoticeRef.current = true
            allowlistNoticeRef.current = true
            void refreshLiveCheckins()
          }
          lostConnection = false
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          lostConnection = true
        }
      },
    })

    return () => {
      disposed = true
      leave()
    }
  }, [eventSlug, refreshLiveCheckins])

  const allRows = useMemo(() => {
    const rows = applyServerAdmissions(
      buildCheckinRows({
        athletes: hasLiveRegistrations ? athletes : (allowlistSources?.athletes ?? []),
        memberships,
        payments,
        registrations: hasLiveRegistrations
          ? liveRegistrations
          : (allowlistSources?.registrations ?? []),
        tickets: liveTickets.length ? liveTickets : (allowlistSources?.tickets ?? []),
        eventSlug,
        ticketTypes,
      }),
      allowlistSources,
    )
    // Fechas del torneo de la lista: la fila de un competidor no se ofrece
    // para ingresar fuera de ellas, tampoco sin señal (canAdmitCheckinRow).
    const doorWindow = allowlistSources?.doorWindow ?? null
    if (localAdmittedIds.size === 0 && !doorWindow) return rows
    const today = doorDate()
    return rows.map((row) => {
      const withWindow =
        doorWindow && row.type === 'atleta' && !row.doorWindow ? { ...row, doorWindow } : row
      return localAdmittedIds.has(localAdmissionKey(row.id, today))
        ? { ...withWindow, status: 'usada' }
        : withWindow
    })
  }, [
    allowlistSources,
    athletes,
    eventSlug,
    hasLiveRegistrations,
    liveRegistrations,
    liveTickets,
    memberships,
    localAdmittedIds,
    payments,
    ticketTypes,
  ])

  useEffect(() => {
    setScanResult((current) => {
      if (!current?.canCheckIn) return current
      const match = allRows.find((row) => {
        if (current.kind === 'registration') return row.registrationId === current.registrationId
        if (current.kind === 'ticket') return sameAdmissionTarget(row, current)
        return false
      })
      if (!match || match.status !== 'usada' || !match.checkedInAt || match.checkedInAt === 'offline') {
        return current
      }
      return {
        ...current,
        outcome: 'already_used',
        canCheckIn: false,
        status: 'usada',
      }
    })
  }, [allRows])

  const statusCounts = useMemo(() => summarizeCheckinRows(allRows, eventDays), [allRows, eventDays])

  const addonReport = useMemo(
    () => buildEventTicketAddonReport(tickets, eventSlug),
    [eventSlug, tickets],
  )

  const typeOptions = useMemo(() => TYPE_FILTERS.map(([value, key]) => [value, t(key)]), [t])
  const credentialOptions = useMemo(() => {
    const labels = [...new Set(allRows.map((row) => row.credentialLabel).filter(Boolean))].sort(
      (left, right) => left.localeCompare(right, 'es'),
    )
    if (!labels.length) return []
    return [
      ['all', t('admin.checkin.filterAllCredentials')],
      ...labels.map((label) => [label, label]),
    ]
  }, [allRows, t])
  const dayOptions = useMemo(
    () => [
      ['all', t('admin.checkin.filterAllDays')],
      ...eventDays.map((eventDay) => [eventDay.dayIndex, eventDay.label]),
    ],
    [eventDays, t],
  )
  const filteredScopeCounts = useMemo(
    () => summarizeCheckinRows(filterCheckinRows(allRows, { type, day }), eventDays),
    [allRows, day, eventDays, type],
  )
  const statusOptions = useMemo(
    () =>
      STATUS_FILTERS
        // "Por cobrar" no es un estado permanente de la puerta: sin órdenes
        // abiertas el filtro sería una opción que siempre da cero.
        .filter(([value]) => {
          if (value === 'to_validate') return filteredScopeCounts.toValidate > 0
          if (value === 'unpaid') return filteredScopeCounts.unpaid > 0
          if (value === 'upcoming') return filteredScopeCounts.upcoming > 0
          return true
        })
        .map(([value, key]) => [
          value,
          t(key),
          filteredScopeCounts[STATUS_FILTER_COUNT_KEYS[value] ?? 'pending'],
        ]),
    [filteredScopeCounts, t],
  )

  const rows = useMemo(
    () =>
      sortCheckinRows(
        filterCheckinRows(allRows, { query, type, day, status: checkinStatus, credential }),
        order,
      ),
    [allRows, checkinStatus, credential, day, order, query, type],
  )
  // Sin fechas de compra (lista vieja del teléfono) no se ofrece el orden.
  const hasPurchaseTimes = useMemo(() => allRows.some((row) => row.purchasedAt), [allRows])

  // El carril del escaneo: la búsqueda por DNI elige una credencial y la manda
  // por acá como si hubiera sido el QR. Ref para no depender del orden de las
  // declaraciones (handleScan se declara después).
  const handleScanRef = useRef(null)

  const showLookupOutcome = useCallback(
    (result, raw) => {
      setScanResult(result)
      setRedeemError('')
      prependHistoryEntry(buildHistoryEntry(result, raw))
      playCheckinFeedback(result.outcome ?? 'invalid', feedbackPrefs)
    },
    // prependHistoryEntry sólo usa setters estables.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [feedbackPrefs],
  )

  /**
   * El guardia eligió una credencial (o la búsqueda dio una sola): sigue por
   * el escaneo con el token que hubiera traído el QR. Online u offline lo
   * resuelve el mismo handleScan (reintentos, lista descargada, anuncio).
   */
  const selectScanMatch = useCallback(
    async (match) => {
      // Lista offline nueva: la inscripción no trae token ni número de socio.
      // Se decide con la fila que ya se encontró.
      if (!match?.code && match?.entry) {
        const local = buildOfflineScanResult(
          { kind: match.kind, entry: match.entry, doorWindow: match.doorWindow },
          zoneScope,
        )
        showLookupOutcome(local, match.name ?? '')
        return
      }
      if (!match?.code) return
      const url = buildCredentialUrl({
        code: match.code,
        eventSlug: match.kind === 'ticket' ? eventSlug : null,
        type: match.kind === 'ticket' ? 'ticket' : null,
      })
      await handleScanRef.current?.(url)
    },
    [eventSlug, showLookupOutcome, zoneScope],
  )

  /**
   * DNI o número impreso de la compra -> credencial(es) de este evento. Una
   * sola sigue directo; varias se muestran para elegir; ninguna es "no
   * encontrada" con la pista de qué se buscó. Sin red, la misma búsqueda contra
   * la lista descargada.
   */
  const runManualLookup = useCallback(
    async (manual, raw, { fallbackOnEmpty = false } = {}) => {
      const scanSeq = ++scanSeqRef.current
      const isStale = () => scanSeq !== scanSeqRef.current
      const query = checkinLookupQuery(manual)
      setScanBusy(true)
      setScanResult(null)
      try {
        let matches
        try {
          matches = await lookupCheckinCredentials(eventSlug, query, { timeoutMs: DOOR_TIMEOUT_MS })
        } catch (error) {
          if (isStale()) return true
          if (classifyCheckinFailure(error) === 'auth') {
            purgeListsOnAuth(error, () => setAllowlistSources(null))
            showLookupOutcome({ outcome: 'session_expired' }, raw)
            return true
          }
          if (!isRetryableCheckinFailure(error)) throw error
          matches = await findMatchesInAllowlist(eventSlug, query)
          if (isStale()) return true
          if (!matches) {
            if (fallbackOnEmpty) return false
            showLookupOutcome({ outcome: 'service_unavailable', offline: true }, raw)
            return true
          }
        }
        if (isStale()) return true
        if (matches.length === 1) {
          setScanBusy(false)
          await selectScanMatch(matches[0])
          return true
        }
        if (matches.length === 0) {
          // Un DNI que también podría ser un número de socio cantado: si no es
          // ninguna entrada ni inscripción, sigue por el camino del socio.
          if (fallbackOnEmpty) return false
          showLookupOutcome({ outcome: 'not_found', manualQuery: manual }, raw)
          reportScanAttempt({ eventSlug, kind: 'unknown', outcome: 'not_found' })
          return true
        }
        showLookupOutcome({ outcome: 'multiple_matches', matches, manualQuery: manual }, raw)
        return true
      } catch (error) {
        if (isStale()) return true
        console.error('checkin manual lookup:', error)
        // Mismo criterio que el escaneo: un 403 o un 400 no son "no encontrada".
        const outcome = checkinFailureOutcome(error, { lookup: true })
        // Sin permiso para el evento no depende de cómo se lea el número:
        // probarlo como socio chocaría con el mismo 403, leído como "otro evento".
        if (fallbackOnEmpty && outcome !== 'no_event_access') return false
        showLookupOutcome(outcome === 'not_found' ? { outcome, manualQuery: manual } : { outcome }, raw)
        return true
      } finally {
        if (!isStale()) setScanBusy(false)
      }
    },
    [eventSlug, selectScanMatch, showLookupOutcome],
  )

  const handleScan = useCallback(
    async (raw, _feedback, { source = 'camera' } = {}) => {
      // Hoja de práctica: ni servidor, ni lista sin señal, ni auditoría.
      if (parsePracticeScan(raw)) {
        const practiceResult = { outcome: 'practice' }
        setScanResult(practiceResult)
        prependHistoryEntry(buildHistoryEntry(practiceResult, String(raw ?? '').trim()))
        playCheckinFeedback('identified', feedbackPrefs)
        return
      }
      // Un QR impreso con un número de documento no es una credencial: el DNI
      // se busca tipeado, con el documento en la mano. Leído por la cámara
      // abriría la entrada de esa persona a quien lo muestre. No se busca ni
      // queda el número en el historial.
      if (isCameraReadDni(raw, source)) {
        const invalidResult = { outcome: 'invalid' }
        setScanResult(invalidResult)
        prependHistoryEntry(buildHistoryEntry(invalidResult, '—'))
        playCheckinFeedback('invalid', feedbackPrefs)
        reportScanAttempt({ eventSlug, kind: 'unknown', outcome: 'invalid' })
        return
      }
      const prepared = prepareCheckinScan(raw)
      const scanRaw =
        prepared.kind === 'door' || prepared.kind === 'member'
          ? prepared.display
          : prepared.raw || String(raw ?? '')

      if (prepared.kind === 'malformed') {
        const invalidResult = {
          outcome: 'door_malformed',
          reason: prepared.reason ?? 'length',
          heard: prepared.heard ?? 0,
          repairs: prepared.repairs ?? ['speech'],
        }
        setScanResult(invalidResult)
        prependHistoryEntry(buildHistoryEntry(invalidResult, scanRaw))
        playCheckinFeedback('door_malformed', feedbackPrefs)
        reportScanAttempt({ eventSlug, kind: 'unknown', outcome: 'door_malformed' })
        return
      }

      // DNI o número impreso de la compra: puede ser más de una credencial.
      // El código de puerta (XXX-XXX) y el de socio ya los resolvió arriba
      // `prepareCheckinScan`; esto es sólo lo que cayó como texto suelto.
      if (prepared.kind === 'credential' && !prepared.parsed?.type) {
        const manual = parseManualCheckinCode(scanRaw)
        if (needsCheckinLookup(manual)) {
          await runManualLookup(manual, scanRaw)
          return
        }
      }
      // Un DNI tipeado (7-8 dígitos pegados o con puntos) también se lee como
      // número de socio cantado (`30111222` = año 2030, serial 111222). Primero
      // se busca como DNI; si no es nadie, sigue como socio. El socio dictado
      // con espacio (`26 865`) no pasa por acá.
      if (prepared.kind === 'member' && looksLikeTypedDni(raw)) {
        const manual = parseManualCheckinCode(raw)
        if (manual?.kind === 'dni') {
          const handled = await runManualLookup(manual, scanRaw, { fallbackOnEmpty: true })
          if (handled) return
          setScanBusy(false)
        }
      }
      // Lo mismo con el número de compra tipeado sin `TCK-` (`2412`): también
      // es un socio pegado ("24 12"), y se tomaba siempre como socio, así que
      // la entrada 2412 no aparecía nunca. Primero la entrada de ESTE evento
      // (coincidencia exacta, con nombre y DNI para cotejar); si no hay
      // ninguna, sigue como socio. Al revés no alcanza: un socio 24 12 que
      // existe pero no está inscripto contesta "sin inscripción", no "no
      // encontrado", y la entrada no se buscaría nunca.
      if (prepared.kind === 'member' && looksLikeBareTicketNumber(prepared.raw)) {
        const manual = parseManualCheckinCode(prepared.raw)
        if (manual?.kind === 'ticket_code') {
          const handled = await runManualLookup(manual, prepared.raw, { fallbackOnEmpty: true })
          if (handled) return
          setScanBusy(false)
        }
      }

      // El código de puerta (XXX-XXX) va primero a la entrada: es el caso de
      // casi toda la fila. Sin tipo, la puerta preguntaba primero si era la
      // credencial de un atleta y comía un 404 en cada código tipeado. Si no
      // es de ninguna entrada, `door` deja probar el XXX-XXX del atleta.
      const parsed =
        prepared.kind === 'credential' || prepared.kind === 'member'
          ? prepared.parsed
          : prepared.kind === 'door'
            ? { code: prepared.display, eventSlug: null, type: 'ticket', door: true }
            : parseCredentialScan(scanRaw)
      if (!parsed?.code) {
        const invalidResult = { outcome: 'invalid' }
        setScanResult(invalidResult)
        prependHistoryEntry(buildHistoryEntry(invalidResult, scanRaw))
        playCheckinFeedback('invalid', feedbackPrefs)
        reportScanAttempt({ eventSlug, kind: 'unknown', outcome: 'invalid' })
        return
      }

      const scanSeq = ++scanSeqRef.current
      scanSettledRef.current = false
      pendingNetworkRef.current = null
      const isStale = () => scanSeq !== scanSeqRef.current
      setScanBusy(true)
      setScanResult(null)

      const decorate = (result) =>
        prepared.kind === 'door' && result
          ? {
              ...result,
              gateCode: result.gateCode || result.ticket?.gateCode || result.row?.gateCode || prepared.display,
              repairs: result.repairs ?? prepared.repairs,
            }
          : result

      let shownOutcome = null
      const publish = (result, { correct = false } = {}) => {
        if (isStale() || scanSettledRef.current) return
        const next = decorate(result)
        const nextOutcome = next.outcome ?? 'invalid'
        const sameVerdict = correct && shownOutcome === nextOutcome
        shownOutcome = nextOutcome
        setScanResult(next)
        setRedeemError('')
        if (sameVerdict) return
        if (correct) {
          setScanHistory((current) => {
            const [latest, ...rest] = current
            if (!latest || latest.raw !== scanRaw) return current
            if (latest.outcome === 'queued_offline' || latest.outcome === 'checked_in') return current
            const entry = buildHistoryEntry(next, scanRaw)
            return [{ ...entry, id: latest.id, scannedAt: latest.scannedAt }, ...rest]
          })
        } else {
          prependHistoryEntry(buildHistoryEntry(next, scanRaw))
        }
        // Solo sonido y vibración: una voz tarda segundos y se pisa en la fila.
        playCheckinFeedback(nextOutcome, feedbackPrefs)
        if (result.row?.id) setHighlightRowId(result.row.id)
        if (result.outcome !== 'session_expired') {
          reportScanAttempt({
            eventSlug,
            kind: result.kind ?? 'unknown',
            outcome: result.outcome ?? 'invalid',
            qrToken: result.qrToken ?? null,
            offline: Boolean(result.offline),
          })
        }
      }

      const publishFailure = (error) => {
        if (isRetryableCheckinFailure(error)) return false
        console.error('checkin scan:', error)
        purgeListsOnAuth(error, () => setAllowlistSources(null))
        publish({ outcome: checkinFailureOutcome(error) })
        return true
      }

      try {
        // `staff` pide la proyección con documento: el workspace solo se
        // renderiza detrás de admin.checkin.execute, que es el mismo permiso
        // que exige el endpoint. Si la red no contesta enseguida, se muestra
        // la foto local y el servidor corrige después.
        const decision = await resolveDoorScan({
          online: typeof navigator === 'undefined' || navigator.onLine !== false,
          readLocal: () => findInAllowlist(eventSlug, parsed.code),
          readNetwork: () =>
            resolveCredentialScan(parsed, {
              defaultEventSlug: eventSlug,
              staff: canCheckIn,
              zoneScope,
              timeoutMs: DOOR_TIMEOUT_MS,
              gateSiblingFor: (row) => findBundleGateSibling(allRows, row),
            }),
          onNetwork: (late) => {
            if (isStale() || checkInLockRef.current || scanSettledRef.current) return
            if (late.source === 'network') {
              void guardLocalAdmission(late.value, eventSlug, zoneScope).then((value) => {
                if (isStale() || checkInLockRef.current || scanSettledRef.current) return
                publish(value, { correct: true })
              })
              return
            }
            publishFailure(late.error)
          },
        })
        if (isStale()) return
        if (decision.source === 'network') {
          const value = await guardLocalAdmission(decision.value, eventSlug, zoneScope)
          if (isStale()) return
          publish(value)
          return
        }
        if (decision.source === 'network-error') {
          if (publishFailure(decision.error)) return
          const found = await findInAllowlist(eventSlug, parsed.code)
          if (isStale()) return
          if (found) {
            publish(buildOfflineScanResult(found, zoneScope))
            return
          }
          const lockedDoorCode =
            classifyCheckinFailure(decision.error) === 'rate_limited' &&
            /códigos incorrectos/i.test(String(decision.error?.message ?? ''))
          publish(
            lockedDoorCode
              ? { outcome: 'rate_limited', gateCode: prepared.display ?? null }
              : { outcome: 'service_unavailable', offline: true },
          )
          return
        }
        const localResult = decision.local
          ? buildOfflineScanResult(decision.local, zoneScope)
          : { outcome: 'service_unavailable', offline: true }
        if (decision.pending) {
          pendingNetworkRef.current = {
            seq: scanSeq,
            key: kioskAdmissionKey(localResult),
            task: decision.pending,
            decorate,
          }
        }
        publish(localResult)
      } catch (error) {
        if (isStale()) return
        publishFailure(error)
      } finally {
        if (!isStale()) setScanBusy(false)
      }
    },
    [allRows, canCheckIn, eventSlug, feedbackPrefs, runManualLookup, zoneScope],
  )
  handleScanRef.current = handleScan

  function handleHistorySelect(item) {
    setActiveHistoryId(item.id)
    if (item.snapshot) {
      setScanResult(item.snapshot)
      if (item.rowId) {
        setHighlightRowId(item.rowId)
      }
    }
  }

  /**
   * Ingreso confirmado en vivo: queda anotado en la lista del teléfono. Si la
   * señal se corta enseguida, la misma captura del QR ya sale "ya ingresó"
   * contra la lista local, en vez de pasar de nuevo y llegar al servidor como
   * si fuera la respuesta perdida del primero.
   */
  function persistLiveAdmission(target) {
    if (!eventSlug || !target) return
    const registration = target.kind === 'registration' || target.type === 'atleta'
    const row = target.row ?? target
    const marker = registration
      ? { registrationId: target.registrationId ?? row.registrationId ?? null, zoneScope }
      : {
          qrToken: target.qrToken ?? row.qrToken ?? null,
          qrHash: row.qrHash ?? null,
          windowKey: ticketLocalWindowKey(
            {
              accessUsageMode: row.accessUsageMode ?? target.ticket?.accessUsageMode ?? null,
              accessWindowKey: row.accessWindowKey ?? target.ticket?.accessWindowKey ?? null,
              credentialScopes: row.credentialScopes ?? target.ticket?.credentialScopes ?? null,
            },
            undefined,
            zoneScope,
          ),
        }
    if (!marker.registrationId && !marker.qrToken && !marker.qrHash) return
    void markCheckedInLocally(eventSlug, marker).catch(() => {})
  }

  function rememberAdmitted(rowId) {
    const keys = (Array.isArray(rowId) ? rowId : [rowId]).filter(Boolean).map((id) =>
      localAdmissionKey(id),
    )
    if (!keys.length) return
    setLocalAdmittedIds((current) => {
      if (keys.every((key) => current.has(key))) return current
      const next = new Set(current)
      keys.forEach((key) => next.add(key))
      return next
    })
  }

  /**
   * Un error no reintentable al admitir (sesión vencida, sin permiso, otro
   * evento) se muestra y suena: antes solo quedaba en la consola y el guardia
   * no sabía si la persona había entrado.
   */
  function showAdmissionFailure(target, error) {
    purgeListsOnAuth(error, () => setAllowlistSources(null))
    const failure = classifyCheckinFailure(error)
    const outcome =
      failure === 'auth' ? 'session_expired' : failure === 'other_event' ? 'other_event' : 'invalid'
    playCheckinFeedback(outcome, feedbackPrefs)
    setScanResult({ ...target, outcome, canCheckIn: false })
  }

  /** Descartar anula también el veredicto que todavía estaba en camino. */
  function dismissScanResult() {
    scanSeqRef.current += 1
    pendingNetworkRef.current = null
    setScanResult(null)
  }

  /**
   * El ingreso no quedó guardado en ningún lado (IndexedDB lleno, Safari
   * privado, almacenamiento trabado). No es "QR inválido": la persona tiene
   * su entrada, lo que falló es este teléfono.
   */
  function showStorageFailure(target, error) {
    console.error('checkin queue:', error)
    storageFailedRef.current = target
    playCheckinFeedback('storage_failed', feedbackPrefs)
    setScanResult({
      ...(target ?? {}),
      outcome: 'storage_failed',
      canCheckIn: false,
    })
  }

  function admissionTicketFields(row) {
    return {
      accessUsageMode: row?.accessUsageMode ?? null,
      accessWindowKey: row?.accessWindowKey ?? null,
      credentialScopes: row?.credentialScopes ?? null,
    }
  }

  /**
   * La cola ya tenía a esta persona hoy: entró antes por este teléfono, sin
   * señal. Se muestra "ya ingresó" (rojo), no un ingreso nuevo en cola.
   */
  /** ¿La cola ya lo tenía porque el intento anterior "falló" por demora? */
  function isRetryAfterStorageFailure(target) {
    const failed = storageFailedRef.current
    storageFailedRef.current = null
    return Boolean(failed && sameAdmissionTarget(failed, target))
  }

  function showQueuedDuplicate(target) {
    rememberAdmitted(admissionRowIds(target))
    playCheckinFeedback('already_used', feedbackPrefs)
    setScanResult({
      ...target,
      outcome: 'already_used',
      localPending: true,
      canCheckIn: false,
      status: 'usada',
    })
  }

  async function queueAdmission(row) {
    let queued
    try {
      queued = await enqueueCheckin({
        eventSlug,
        kind: row.type === 'atleta' ? 'registration' : 'ticket',
        qrToken: row.type === 'atleta' ? null : (row.qrToken ?? null),
        // Lista v2: la fila no trae token; se identifica por su huella y se
        // sincroniza por id.
        qrHash: row.type === 'atleta' ? null : (row.qrHash ?? null),
        ticketId: row.type === 'atleta' ? null : (row.ticketId ?? null),
        registrationId: row.type === 'atleta' ? row.registrationId : null,
        zoneScope,
        gate: securityZone?.name ?? null,
        label: row.ticketCode || null,
        ...(row.type === 'atleta' ? {} : admissionTicketFields(row)),
      })
    } catch (error) {
      showStorageFailure(
        {
          kind: row.type === 'atleta' ? 'registration' : 'ticket',
          qrToken: row.qrToken ?? null,
          registrationId: row.registrationId ?? null,
          status: row.status,
          row,
        },
        error,
      )
      return false
    }
    scanSettledRef.current = true
    const queuedTarget = {
      kind: row.type === 'atleta' ? 'registration' : 'ticket',
      qrToken: row.qrToken ?? null,
      registrationId: row.registrationId ?? null,
      row,
    }
    if (queued?.duplicate && !isRetryAfterStorageFailure(queuedTarget)) {
      showQueuedDuplicate(queuedTarget)
      return false
    }
    rememberAdmitted(row.id)
    playCheckinFeedback('queued_offline', feedbackPrefs)
    offlineSync.refreshCounts?.()
    return true
  }

  async function handleCheckIn(row) {
    if (!canCheckIn || checkInLockRef.current) return
    checkInLockRef.current = true
    setScanBusy(true)
    setHighlightRowId(row.id)

    try {
      await admitFromList(row)
    } finally {
      checkInLockRef.current = false
      setScanBusy(false)
    }
  }

  /**
   * La entrada en calor de un competidor depende de quién compite hoy y a quién
   * entrena: eso lo decide el servidor, nunca la lista offline ni la cola. Sin
   * respuesta del servidor (sin señal, o con señal pero el pedido caído) no se
   * deja pasar: encolarlo lo daba por admitido y recién al sincronizar llegaba
   * el PLU16.
   */
  function blockWarmupWithoutServer(row, registrationId = row?.registrationId) {
    playCheckinFeedback('needs_online', feedbackPrefs)
    setScanResult({
      kind: 'registration',
      outcome: 'needs_online',
      offline: true,
      canCheckIn: false,
      registrationId,
      status: row?.status,
      row,
    })
  }

  async function admitFromList(row) {
    if (row.type === 'atleta') {
      if (!offlineSync.isOnline) {
        if (zoneScope === WARMUP_ZONE_SCOPE) {
          blockWarmupWithoutServer(row)
          return
        }
        await queueAdmission(row)
        return
      }
      try {
        const result = await runDoorAdmission((_attempt, { idempotencyKey }) =>
          onCheckInRegistration(row.registrationId, securityZone?.name, {
            eventSlug,
            timeoutMs: DOOR_TIMEOUT_MS,
            idempotencyKey,
          }),
        )
        if (result?.outcome === 'ok' || result?.outcome === 'already_used') {
          rememberAdmitted(row.id)
          if (result.outcome === 'ok') persistLiveAdmission({ ...row, kind: 'registration' })
          playCheckinFeedback(
            result.outcome === 'ok' ? 'checkin_ok' : 'already_used',
            feedbackPrefs,
          )
          markHistoryAdmission(row, result.outcome)
          if (result.outcome === 'ok') {
            setScanResult((current) =>
              sameAdmissionTarget(current, row)
                ? { ...current, outcome: 'checked_in', canCheckIn: false, status: 'usada' }
                : current,
            )
          }
          if (result.outcome === 'already_used') {
            setScanResult({
              kind: 'registration',
              outcome: 'already_used',
              canCheckIn: false,
              registrationId: row.registrationId,
              status: 'usada',
              row: withExistingCheckIn(row, result.checkIn),
            })
          }
          return
        }
        const rejected = rejectionUiOutcome(result)
        playCheckinFeedback(rejected, feedbackPrefs)
        setScanResult({
          kind: 'registration',
          outcome: rejected,
          canCheckIn: false,
          registrationId: row.registrationId,
          status: row.status,
          row,
        })
      } catch (error) {
        if (isRetryableCheckinFailure(error)) {
          if (zoneScope === WARMUP_ZONE_SCOPE) {
            blockWarmupWithoutServer(row)
            return
          }
          await queueAdmission(row)
          return
        }
        console.error('checkin registration:', error)
        showAdmissionFailure(
          { kind: 'registration', registrationId: row.registrationId, status: row.status, row },
          error,
        )
      }
      return
    }

    if (row.type !== 'atleta' && !credentialOpensZone(row.credentialScopes, zoneScope)) {
      // 12/12 (20280130): en la puerta general el ENTRENADOR entra con el
      // Espectador de su juego. Se registra esa fila: así el teléfono y la
      // lista la marcan usada, con o sin señal.
      const gateSibling = zoneScope === 'gate_tickets' ? findBundleGateSibling(allRows, row) : null
      if (gateSibling) {
        await admitFromList(gateSibling)
        return
      }
      playCheckinFeedback('wrong_zone', feedbackPrefs)
      setScanResult({
        kind: 'ticket',
        outcome: 'wrong_zone',
        canCheckIn: false,
        qrToken: row.qrToken,
        status: row.status,
        row,
      })
      return
    }

    const temporalOutcome = ticketTemporalOutcome(row)
    if (temporalOutcome) {
      const temporalResult = {
        kind: 'ticket',
        outcome: temporalOutcome,
        canCheckIn: false,
        qrToken: row.qrToken,
        status: row.status,
        row,
      }
      playCheckinFeedback(temporalOutcome, feedbackPrefs)
      setScanResult(temporalResult)
      prependHistoryEntry(buildHistoryEntry(temporalResult, row.qrToken ?? ''))
      reportScanAttempt({
        eventSlug,
        kind: 'ticket',
        outcome: temporalOutcome,
        qrToken: row.qrToken,
      })
      return
    }

    if (!offlineSync.isOnline) {
      if (ticketRequiresLiveDoor(row)) {
        blockLiveDoorOffline(row)
        return
      }
      await queueAdmission(row)
      return
    }

    try {
      const result = await runDoorAdmission((_attempt, { idempotencyKey }) =>
        row.qrToken
          ? onCheckInTicket(row.qrToken, { eventSlug, timeoutMs: DOOR_TIMEOUT_MS, idempotencyKey })
          : admitTicketRowById(row, {
              eventSlug,
              gate: securityZone?.name,
              timeoutMs: DOOR_TIMEOUT_MS,
              idempotencyKey,
            }),
      )
      refreshLiveCheckins()

      if (result?.outcome === 'ok') {
        rememberAdmitted(row.id)
        persistLiveAdmission({ ...row, kind: 'ticket' })
        playCheckinFeedback('checkin_ok', feedbackPrefs)
        markHistoryAdmission(row, 'ok')
        setScanResult((current) =>
          sameAdmissionTarget(current, row)
            ? { ...current, outcome: 'checked_in', canCheckIn: false, status: 'usada' }
            : current,
        )
        return
      }

      if (result?.outcome === 'already_used') {
        rememberAdmitted(row.id)
        playCheckinFeedback('already_used', feedbackPrefs)
        markHistoryAdmission(row, 'already_used')
        setScanResult({
          kind: 'ticket',
          outcome: 'already_used',
          canCheckIn: false,
          qrToken: row.qrToken,
          status: 'usada',
          row: withExistingCheckIn(row, result.checkIn),
        })
        return
      }

      const uiOutcome = rejectionUiOutcome(result)
      playCheckinFeedback(uiOutcome, feedbackPrefs)
      setScanResult({
        kind: 'ticket',
        outcome: uiOutcome,
        canCheckIn: false,
        qrToken: row.qrToken,
        status: row.status,
        row,
      })
    } catch (error) {
      if (isRetryableCheckinFailure(error)) {
        if (ticketRequiresLiveDoor(row)) {
          blockLiveDoorOffline(row)
          return
        }
        await queueAdmission(row)
        return
      }
      console.error('checkin ticket:', error)
      showAdmissionFailure(
        { kind: 'ticket', qrToken: row.qrToken, status: row.status, row },
        error,
      )
    }
  }

  async function handleScanCheckIn() {
    if (!scanResult?.canCheckIn || !canCheckIn || checkInLockRef.current) return

    // Recién habilitada para hoy: la vigencia que trae la ficha es la de antes
    // (vencida, otro día). Decide el servidor con la excepción ya grabada.
    if (scanResult.kind === 'ticket' && !scanResult.enabledToday) {
      const temporalOutcome = ticketTemporalOutcome(scanResult.row ?? scanResult.ticket)
      if (temporalOutcome) {
        const temporalResult = { ...scanResult, outcome: temporalOutcome, canCheckIn: false }
        playCheckinFeedback(temporalOutcome, feedbackPrefs)
        setScanResult(temporalResult)
        prependHistoryEntry(buildHistoryEntry(temporalResult, scanResult.qrToken ?? ''))
        reportScanAttempt({
          eventSlug,
          kind: 'ticket',
          outcome: temporalOutcome,
          qrToken: scanResult.qrToken,
        })
        return
      }
    }

    checkInLockRef.current = true
    setScanBusy(true)
    const target = scanResult
    try {
      await runScanCheckIn(target)
    } catch (error) {
      console.error('checkin:', error)
      const hasTarget = Boolean(target.qrToken || target.row?.ticketId || target.registrationId)
      if (
        isRetryableCheckinFailure(error) &&
        target.kind === 'registration' &&
        zoneScope === WARMUP_ZONE_SCOPE
      ) {
        blockWarmupWithoutServer(target.row, target.registrationId)
        return
      }
      // Con `navigator.onLine` en true pero el pedido caído (señal de un solo
      // palito, 5xx, 429, o el tope de 4 s) el guardia quedaba con "inválido"
      // y la persona sin entrar. Se encola: si el servidor sí lo registró, la
      // sincronización recibe PLU06 de esta misma cuenta y lo da por hecho.
      if (
        isRetryableCheckinFailure(error) &&
        hasTarget &&
        !ticketRequiresLiveDoor(target.ticket ?? target.row)
      ) {
        await queueScanOffline({ target })
        return
      }
      if (ticketRequiresLiveDoor(target.ticket ?? target.row) && isRetryableCheckinFailure(error)) {
        blockLiveDoorOffline(target.row ?? target.ticket)
        return
      }
      purgeListsOnAuth(error, () => setAllowlistSources(null))
      const failure = classifyCheckinFailure(error)
      const failedOutcome =
        failure === 'auth' ? 'session_expired' : failure === 'other_event' ? 'other_event' : 'invalid'
      playCheckinFeedback(failedOutcome, feedbackPrefs)
      setScanResult((current) =>
        current ? { ...current, outcome: failedOutcome, canCheckIn: false } : current,
      )
    } finally {
      checkInLockRef.current = false
      setScanBusy(false)
    }
  }

  /** Encola el ingreso. Devuelve false si el teléfono no lo pudo guardar. */
  async function queueScanOffline({ force = null, reason = null, target = scanResult } = {}) {
    const ticket = target.row ?? target.ticket
    let queued
    try {
      queued = await enqueueCheckin({
        eventSlug,
        kind: target.kind,
        qrToken: target.kind === 'ticket' ? target.qrToken : null,
        // Fila de la lista v2 encontrada por DNI: sin token, se sincroniza por id.
        qrHash: target.kind === 'ticket' ? (target.row?.qrHash ?? null) : null,
        ticketId: target.kind === 'ticket' ? (target.row?.ticketId ?? null) : null,
        registrationId: target.kind === 'registration' ? target.registrationId : null,
        zoneScope,
        gate: securityZone?.name ?? null,
        label: target.row?.ticketCode || null,
        force,
        reason,
        ...(target.kind === 'ticket'
          ? {
              accessUsageMode: ticket?.accessUsageMode ?? target.ticket?.accessUsageMode ?? null,
              accessWindowKey: ticket?.accessWindowKey ?? target.ticket?.accessWindowKey ?? null,
              credentialScopes: ticket?.credentialScopes ?? target.ticket?.credentialScopes ?? null,
            }
          : {}),
      })
    } catch (error) {
      showStorageFailure(target, error)
      return false
    }
    scanSettledRef.current = true
    if (queued?.duplicate && !force && !isRetryAfterStorageFailure(target)) {
      showQueuedDuplicate(target)
      return false
    }
    rememberAdmitted(admissionRowIds(target))
    playCheckinFeedback('queued_offline', feedbackPrefs)
    if (activeHistoryId) {
      setScanHistory((current) =>
        current.map((item) =>
          item.id === activeHistoryId
            ? {
                ...item,
                checkedIn: true,
                outcome: 'queued_offline',
                tone: getFeedbackTone('queued_offline'),
              }
            : item,
        ),
      )
    }
    setScanResult({
      ...target,
      outcome: 'queued_offline',
      canCheckIn: false,
      status: 'usada',
    })
    offlineSync.refreshCounts()
    return true
  }

  function blockLiveDoorOffline(row) {
    playCheckinFeedback('needs_online', feedbackPrefs)
    setScanResult({
      kind: 'ticket',
      outcome: 'needs_online',
      offline: true,
      canCheckIn: false,
      qrToken: row?.qrToken ?? null,
      status: row?.status,
      row,
    })
  }

  function networkLooksAvailable() {
    return (
      offlineSync.isOnline && (typeof navigator === 'undefined' || navigator.onLine !== false)
    )
  }

  /**
   * Veredicto de la lista local con señal: antes de encolar se espera la
   * respuesta del servidor que ya estaba en vuelo (con su tope de 4 s). Si
   * llegó, manda ella; si la red de verdad falló, se encola.
   */
  async function awaitPendingVerdict(target) {
    const pending = pendingNetworkRef.current
    if (
      !target.offline ||
      !pending ||
      pending.seq !== scanSeqRef.current ||
      pending.key !== kioskAdmissionKey(target)
    ) {
      return { target, networkFailed: false }
    }
    const late = await pending.task
    if (late.source === 'network') {
      const verdict = await guardLocalAdmission(pending.decorate(late.value), eventSlug, zoneScope)
      return { target: verdict, networkFailed: false, fromNetwork: true }
    }
    if (!isRetryableCheckinFailure(late.error)) throw late.error
    return { target, networkFailed: true }
  }

  async function runScanCheckIn(initial) {
    let current = initial
    let networkFailed = !networkLooksAvailable()
    if (!networkFailed) {
      const settled = await awaitPendingVerdict(current)
      networkFailed = settled.networkFailed
      if (settled.fromNetwork) {
        current = settled.target
        if (current.outcome !== 'ready' || !current.canCheckIn) {
          // El servidor no lo habilita: se muestra su veredicto, no se encola.
          playCheckinFeedback(current.outcome ?? 'invalid', feedbackPrefs)
          setScanResult(current)
          return
        }
        setScanResult(current)
      }
    }

    const liveDoorTicket = current.ticket ?? current.row
    if (current.kind === 'registration' && zoneScope === WARMUP_ZONE_SCOPE && networkFailed) {
      blockWarmupWithoutServer(current.row, current.registrationId)
      return
    }
    if (
      networkFailed &&
      (current.outcome === 'needs_online' || ticketRequiresLiveDoor(liveDoorTicket))
    ) {
      blockLiveDoorOffline(current.row ?? liveDoorTicket)
      return
    }
    if (networkFailed) {
      await queueScanOffline({ target: current })
      return
    }

    if (current.kind === 'ticket') {
      const result = await runDoorAdmission((_attempt, { idempotencyKey }) =>
        current.qrToken
          ? onCheckInTicket(current.qrToken, { eventSlug, timeoutMs: DOOR_TIMEOUT_MS, idempotencyKey })
          : admitTicketRowById(current.row, {
              eventSlug,
              gate: securityZone?.name,
              timeoutMs: DOOR_TIMEOUT_MS,
              idempotencyKey,
            }),
      )
      refreshLiveCheckins()
      if (result?.outcome === 'ok' || result?.outcome === 'already_used') {
        playCheckinFeedback(result.outcome === 'ok' ? 'checkin_ok' : 'already_used', feedbackPrefs)
        rememberAdmitted(admissionRowIds(current))
        if (result.outcome === 'ok') persistLiveAdmission(current)
        markHistoryAdmission(current, result.outcome)
        const nextTicket = result.ticket ?? current.ticket
        const nextRow = nextTicket ? buildTicketRow(nextTicket) : current.row
        setScanResult({
          ...current,
          offline: false,
          localList: false,
          outcome: result.outcome === 'ok' ? 'checked_in' : 'already_used',
          canCheckIn: false,
          status: 'usada',
          ticket: nextTicket,
          row: result.outcome === 'ok' ? nextRow : withExistingCheckIn(nextRow, result.checkIn),
        })
        return
      }
      const uiOutcome = rejectionUiOutcome(result)
      playCheckinFeedback(uiOutcome, feedbackPrefs)
      setScanResult({
        ...current,
        outcome: uiOutcome,
        canCheckIn: false,
      })
      return
    }

    if (current.kind === 'registration') {
      const result = await runDoorAdmission((_attempt, { idempotencyKey }) =>
        onCheckInRegistration(current.registrationId, securityZone?.name, {
          eventSlug,
          timeoutMs: DOOR_TIMEOUT_MS,
          idempotencyKey,
        }),
      )
      if (result?.outcome === 'ok' || result?.outcome === 'already_used') {
        const outcome = result.outcome === 'ok' ? 'checked_in' : 'already_used'
        playCheckinFeedback(result.outcome === 'ok' ? 'checkin_ok' : 'already_used', feedbackPrefs)
        rememberAdmitted(admissionRowIds(current))
        if (result.outcome === 'ok') persistLiveAdmission(current)
        markHistoryAdmission(current, result.outcome)
        setScanResult({
          ...current,
          offline: false,
          localList: false,
          outcome,
          canCheckIn: false,
          status: 'usada',
          row:
            outcome === 'already_used'
              ? withExistingCheckIn(current.row, result.checkIn)
              : current.row,
        })
        refreshLiveCheckins()
        return
      }
      const rejected = rejectionUiOutcome(result)
      playCheckinFeedback(rejected, feedbackPrefs)
      setScanResult({ ...current, outcome: rejected, canCheckIn: false })
    }
  }

  async function handleRedeemAddon(addonId) {
    if (!scanResult?.qrToken || !onRedeemTicketAddon) return
    setRedeemBusyId(addonId)
    setRedeemError('')
    try {
      const result = await runDoorAttempts(() => onRedeemTicketAddon(scanResult.qrToken, addonId))
      if (result?.error) {
        setRedeemError(result.error)
        return
      }
      if (result?.ticket) {
        const nextTicket = result.ticket
        setScanResult((current) =>
          current?.kind === 'ticket' && current.qrToken === scanResult.qrToken
            ? {
                ...current,
                ticket: nextTicket,
                row: buildTicketRow(nextTicket),
              }
            : current,
        )
        refreshLiveCheckins()
        playCheckinFeedback('checkin_ok', feedbackPrefs)
      }
    } catch (error) {
      console.error('redeem addon:', error)
      setRedeemError(error.message ?? 'No se pudo canjear el beneficio.')
    } finally {
      setRedeemBusyId(null)
    }
  }

  const scanVerdict = scanResult
    ? (SCAN_VERDICT_META[scanResult.outcome] ?? SCAN_VERDICT_META.invalid)
    : null
  const scanPersonName =
    scanResult?.row?.name ?? scanResult?.athlete?.fullName ?? scanResult?.ticket?.attendeeName
  const scanPersonDoc =
    scanResult?.row?.document ?? scanResult?.athlete?.documentId ?? scanResult?.ticket?.attendeeDni
  const scanTicketPaid =
    scanResult?.kind === 'ticket' &&
    (['pagada', 'usada'].includes(scanResult.ticket?.status) ||
      ['pagada', 'usada'].includes(scanResult.row?.status) ||
      scanResult.status === 'usada' ||
      Boolean(scanResult.ticket?.checkedInAt))

  /**
   * «Habilitar para hoy»: entrada pagada rechazada por vigencia (vencida, otro
   * día, todavía no). Deja la vigencia individual hasta el final de la jornada
   * (misma excepción que el informe de escaneos; no reemite el QR) y la ficha
   * queda lista para reintentar el ingreso con un toque. Sólo con señal: la
   * excepción la graba el servidor. El error lo muestra la ficha.
   */
  async function handleEnableToday(reason) {
    const ticketId = scanResult?.ticket?.id ?? scanResult?.row?.ticketId ?? null
    if (scanResult?.kind !== 'ticket' || !ticketId || checkInLockRef.current) return
    checkInLockRef.current = true
    setScanBusy(true)
    try {
      await enableTicketForToday(ticketId, reason)
      setScanResult((current) =>
        current && (current.ticket?.id ?? current.row?.ticketId) === ticketId
          ? { ...current, enabledToday: true, canCheckIn: true }
          : current,
      )
    } finally {
      checkInLockRef.current = false
      setScanBusy(false)
    }
  }

  async function handleForceCheckIn(force, reason) {
    // Ref y no estado: dos toques seguidos llegan antes de que `scanBusy`
    // se vea en el render y mandaban dos excepciones.
    if (!canForceCheckIn || !scanResult?.qrToken || checkInLockRef.current) return
    checkInLockRef.current = true
    setScanBusy(true)
    try {
      if (!offlineSync.isOnline) {
        if (ticketRequiresLiveDoor(scanResult.ticket ?? scanResult.row)) {
          blockLiveDoorOffline(scanResult.row ?? scanResult.ticket)
          return
        }
        await queueScanOffline({ force, reason })
        return
      }
      let result
      try {
        result = await runDoorAdmission((_attempt, { idempotencyKey }) =>
          onCheckInTicket(scanResult.qrToken, {
            eventSlug,
            force,
            reason,
            timeoutMs: DOOR_TIMEOUT_MS,
            idempotencyKey,
          }),
        )
      } catch (error) {
        if (isRetryableCheckinFailure(error)) {
          if (ticketRequiresLiveDoor(scanResult.ticket ?? scanResult.row)) {
            blockLiveDoorOffline(scanResult.row ?? scanResult.ticket)
            return
          }
          await queueScanOffline({ force, reason })
          return
        }
        throw error
      }
      refreshLiveCheckins()
      if (result?.outcome === 'ok') {
        playCheckinFeedback('checkin_ok', feedbackPrefs)
        // Igual que un ingreso normal: si después se corta la señal, la misma
        // captura no vuelve a salir "encolada" contra la lista de este teléfono.
        rememberAdmitted(admissionRowIds(scanResult))
        persistLiveAdmission(scanResult)
        markHistoryAdmission(scanResult, 'ok')
        setScanResult({
          ...scanResult,
          outcome: 'checked_in',
          canCheckIn: false,
          status: 'usada',
        })
        return
      }
      if (result?.outcome === 'forbidden') {
        throw new Error(t('admin.checkin.scanner.outcome.not_ready'))
      }
      throw new Error(result?.error || t('admin.checkin.scanner.outcome.invalid'))
    } finally {
      checkInLockRef.current = false
      setScanBusy(false)
    }
  }

  async function handleEnableTicket(orderId, reason) {
    if (!canEnableTickets || !onApproveTicketOrder) return
    setScanBusy(true)
    try {
      const result = await runDoorAttempts(() =>
        onApproveTicketOrder(orderId, { overrideReason: reason }),
      )
      if (result?.error) throw new Error(result.error)
      refreshLiveCheckins()
      setScanResult((current) =>
        current
          ? {
              ...current,
              outcome: 'ready',
              canCheckIn: true,
              status: 'pagada',
              row: current.row ? { ...current.row, status: 'pagada' } : current.row,
            }
          : current,
      )
    } finally {
      setScanBusy(false)
    }
  }

  async function handleRejectTicket(orderId, reason) {
    if (!canEnableTickets || !onRejectTicketOrder) return
    setScanBusy(true)
    try {
      const result = await runDoorAttempts(() => onRejectTicketOrder(orderId, reason))
      if (result?.error) throw new Error(result.error)
      onRefreshTickets?.(eventSlug)
      setScanResult((current) =>
        current
          ? {
              ...current,
              outcome: 'not_ready',
              canCheckIn: false,
              status: 'cancelada',
              row: current.row ? { ...current.row, status: 'cancelada' } : current.row,
            }
          : current,
      )
    } finally {
      setScanBusy(false)
    }
  }

  return {
    activeHistoryId,
    addonReport,
    allRows,
    downloadWorkspaceAllowlist,
    canAdmitRow: (row) =>
      canAdmitCheckinRow(row, { canCheckIn, zoneScope, gateSibling: findBundleGateSibling(allRows, row) }),
    admitBlockReason: (row) =>
      admitBlockReason(row, { canCheckIn, zoneScope, gateSibling: findBundleGateSibling(allRows, row) }),
    canCheckIn,
    checkinStatus,
    credential,
    credentialOptions,
    hasPurchaseTimes,
    order,
    day,
    dayOptions,
    feedbackPrefs,
    handleCheckIn,
    handleEnableTicket,
    handleEnableToday,
    handleForceCheckIn,
    handleHistorySelect,
    handleRejectTicket,
    handleRedeemAddon,
    handleScan,
    selectScanMatch,
    handleScanCheckIn,
    highlightRowId,
    offlineSync,
    persistFeedbackPrefs,
    query,
    redeemBusyId,
    redeemError,
    reloadAndSync,
    rows,
    scanBusy,
    scanHistory,
    scanPersonDoc,
    scanPersonName,
    scanResult,
    scanTicketPaid,
    scanVerdict,
    setCheckinStatus,
    setCredential,
    setOrder,
    setDay,
    setQuery,
    setScanHistory,
    setScanResult,
    dismissScanResult,
    setActiveHistoryId,
    setType,
    statusCounts,
    statusOptions,
    type,
    typeOptions,
  }
}
