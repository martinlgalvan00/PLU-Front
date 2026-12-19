import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import '../styles/pages/admin.css'
import '../styles/pages/checkin-app.css'
import {
  Activity,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  CircleDollarSign,
  CirclePlay,
  Download,
  History,
  LogOut,
  Mail,
  Printer,
  ScanLine,
  Search,
  Share2,
  ShieldCheck,
  TicketCheck,
} from 'lucide-react'
import AdminCheckinScanHistory from '../components/admin/AdminCheckinScanHistory.jsx'
import AdminDataTable from '../components/admin/AdminDataTable.jsx'
import AdminFilterChipGroup from '../components/admin/AdminFilterChipGroup.jsx'
import AdminOfflineSyncStatus from '../components/admin/AdminOfflineSyncStatus.jsx'
import AdminQrScanner from '../components/admin/AdminQrScanner.jsx'
import CheckInExitDialog from '../components/admin/CheckInExitDialog.jsx'
import DoorPendingSync from '../components/admin/DoorPendingSync.jsx'
import CheckInScanResult from '../components/admin/CheckInScanResult.jsx'
import DoorSyncLine from '../components/admin/DoorSyncLine.jsx'
import DoorTutorial from '../components/admin/DoorTutorial.jsx'
import SecurityPdfButton from '../components/admin/SecurityPdfButton.jsx'
import StaffPulsePrompt from '../components/security/StaffPulsePrompt.jsx'
import { AdminIdentityCell } from '../components/admin/AdminTableCells.jsx'
import BrandLogo from '../components/ui/BrandLogo.jsx'
import Pill from '../components/ui/Pill.jsx'
import LanguageToggle from '../components/ui/LanguageToggle.jsx'
import ThemeToggle from '../components/ui/ThemeToggle.jsx'
import { useCheckInWorkspace } from '../hooks/useCheckInWorkspace.js'
import { loadAdminMessagesForStoredLocale } from '../i18n/adminMessages.js'
import { installCheckinAudioUnlock } from '../lib/checkinFeedback.js'
import { enterDoorSurface, setDoorBusy } from '../lib/doorActivity.js'
import { formatDocumentWithKind } from '../lib/format.js'
import { downloadCheckinListExcel, loadSecurityPdf } from '../services/checkinExport.js'
import { checkinTypeLabel, kioskAdmissionKey } from '../services/checkinScanService.js'
import {
  checkinRowDoorState,
  checkinRowStartsOn,
  formatCheckinRowDay,
  summarizeTicketControl,
} from '../services/checkinWorkspaceService.js'
import { useI18n } from '../i18n/I18nProvider.jsx'
import DoorSaleButton from '../components/admin/DoorSaleButton.jsx'
import DoorQueueButton from '../components/admin/DoorQueueButton.jsx'
import DoorQueueSheet from '../components/admin/DoorQueueSheet.jsx'
import { openTurnstile, shouldPulseTurnstile } from '../services/turnstileBridge.js'

/**
 * El avance de la puerta: cuatro cifras con su alcance escrito y una barra con
 * las tres partes de la lista (adentro, pueden entrar, no pueden). Cada cifra
 * cuenta credenciales de la lista, no escaneos: los intentos repetidos o
 * rechazados no suman. "Por entrar" es lo que falta, no el total de
 * habilitados, para que nadie lea a alguien habilitado como si ya estuviera
 * adentro.
 */
function DoorProgress({ counts, t }) {
  const {
    total = 0,
    ready = 0,
    done = 0,
    pending = 0,
    upcoming = 0,
    athletes = 0,
    spectators = 0,
  } = counts
  const share = (value) => (total > 0 ? `${(value / total) * 100}%` : '0%')
  const percent = total > 0 ? Math.round((done / total) * 100) : 0
  const enabled = done + ready
  const metrics = [
    ['done', done, 'admin.checkinApp.metric.done', t('admin.checkinApp.metric.doneHint', { total, percent })],
    ['ready', ready, 'admin.checkinApp.metric.ready', t('admin.checkinApp.metric.readyHint', { enabled })],
    [
      'pending',
      pending,
      'admin.checkinApp.metric.pending',
      upcoming > 0
        ? t('admin.checkinApp.metric.pendingHintUpcoming', { upcoming })
        : t('admin.checkinApp.metric.pendingHint'),
    ],
    ['total', total, 'admin.checkinApp.metric.total', t('admin.checkinApp.metric.totalHint', { athletes, spectators })],
  ]
  return (
    <section className="checkin-app__overview" aria-label={t('admin.checkinApp.progressAria')}>
      <div className="door-progress">
        <dl className="door-progress__metrics">
          {metrics.map(([tone, value, labelKey, hint]) => (
            <div key={tone} className={`door-metric door-metric--${tone}`}>
              {/* El rótulo corto reemplaza al largo en el teléfono (uno de
                  los dos está siempre oculto, no se leen ambos). */}
              <dt>
                <span className="door-metric__label">{t(labelKey)}</span>
                <span className="door-metric__label-short">{t(`${labelKey}Short`)}</span>
              </dt>
              <dd>
                <strong>{value}</strong>
                <span>{hint}</span>
              </dd>
            </div>
          ))}
        </dl>
        <div className="door-progress__bar" aria-hidden>
          {/* Las que valen otro día van entre "por entrar" y "no pueden":
              sin su tramo la barra quedaba con un hueco antes del torneo. */}
          {[
            ['done', done],
            ['ready', ready],
            ['upcoming', upcoming],
            ['pending', pending],
          ].map(([tone, value]) => (
            <span
              key={tone}
              className={`door-progress__seg door-progress__seg--${tone}`}
              style={{ width: share(value) }}
            />
          ))}
        </div>
      </div>
    </section>
  )
}

const DAY_TAB_PREFIX = 'day-'

/** Tono de cada estado de puerta (ver `checkinRowDoorState`). */
const DOOR_STATE_TONES = Object.freeze({
  done: 'info',
  ready: 'success',
  // Paga y para otro día: celeste, no gris ni rojo. No es un problema.
  upcoming: 'info',
  unpaid: 'warning',
  expired: 'neutral',
  blocked: 'neutral',
})

/** Hora del ingreso, en la del evento. `offline` o una fecha rota: nada. */
function formatAdmissionTime(value, locale, { withDate = false } = {}) {
  const date = value ? new Date(value) : null
  if (!date || Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    ...(withDate ? { day: '2-digit', month: '2-digit' } : {}),
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(date)
}

function useKioskGate({ enabled, scanResult, scanBusy, onAdmit }) {
  const admitted = useRef('')
  const pulsed = useRef('')
  const [gate, setGate] = useState('idle')

  useEffect(() => {
    if (!enabled || scanBusy) return
    if (!scanResult || scanResult.outcome !== 'ready' || !scanResult.canCheckIn || scanResult.offline) {
      if (scanResult?.outcome !== 'ready') admitted.current = ''
      return
    }
    // Entrada o credencial de atleta: las dos se registran solas en el kiosco.
    const token = kioskAdmissionKey(scanResult)
    if (!token || admitted.current === token) return
    admitted.current = token
    onAdmit()
  }, [enabled, onAdmit, scanBusy, scanResult])

  useEffect(() => {
    if (!enabled || !shouldPulseTurnstile(scanResult?.outcome)) return
    const token = kioskAdmissionKey(scanResult)
    if (!token || pulsed.current === token) return
    pulsed.current = token
    setGate('opening')
    openTurnstile().then((pulse) => setGate(pulse.opened ? 'open' : 'failed'))
  }, [enabled, scanResult])

  const retryPulse = useCallback(() => {
    setGate('opening')
    openTurnstile().then((pulse) => setGate(pulse.opened ? 'open' : 'failed'))
  }, [])

  return { gate, retryPulse }
}

function DoorClip({ children }) {
  const text = children == null || children === '' ? '—' : String(children)
  return (
    <span className="checkin-app__clip" title={text}>
      {text}
    </span>
  )
}

// Métricas (pulso del equipo + tablero del operativo) solo para quien puede
// verlas: el chunk no se baja en el teléfono de la puerta.
const SecurityMetricsPanel = lazy(() => import('../components/admin/SecurityMetricsPanel.jsx'))

export default function CheckInAppPage({
  /** Cuenta que opera: el pulso "¿Está todo OK?" se guarda por cuenta. */
  accountId = null,
  athletes,
  canCheckIn,
  canEnableTickets = false,
  canForceCheckIn = false,
  /** Administrador de Seguridad o admin: «Habilitar para hoy» en un rechazo por vigencia. */
  canEnableToday = false,
  /** Administrador o Administrador de Seguridad: pestaña Métricas. */
  canViewMetrics = false,
  eventDays = [],
  eventSlug = 'pitbull-classic-2026',
  eventTitle,
  onApproveTicketOrder,
  onCheckInRegistration,
  onCheckInTicket,
  onExit,
  onReauthenticate = null,
  onRedeemTicketAddon,
  onRefreshRegistrations,
  onRefreshTickets,
  onRejectTicketOrder,
  registrations,
  roleLabel,
  /** Puesto asignado a la cuenta: nombre y alcance. Nulo = sin zona. */
  securityZone = null,
  ticketTypes = [],
  tickets,
  kiosk = false,
  /** Venta en puerta (ver DoorSaleButton): sin `onSellAtDoor`, no se ofrece. */
  onSellAtDoor = null,
  onDiscardDoorSale = null,
  getDoorSaleDraft = null,
  /** Llegó por el link del grupo (`?venta=1`): la hoja arranca abierta. */
  openDoorSale = false,
  onDoorSaleAutoOpen = null,
  onGrantDoorCourtesy = null,
}) {
  const { locale, t, messages } = useI18n()
  const adminReady = Boolean(messages?.admin?.checkinApp?.exit)
  const [tab, setTab] = useState('scan')
  const handleScanCheckInRef = useRef(null)
  const admitKiosk = useCallback(() => {
    handleScanCheckInRef.current?.()
  }, [])

  // La ruta de la puerta ya espera estos textos. Si esta pantalla se monta
  // igual sin ellos, se piden una vez y no se pinta ninguna clave.
  useEffect(() => {
    if (adminReady) return
    loadAdminMessagesForStoredLocale().catch(() => {})
  }, [adminReady])

  const [listScannerOpen, setListScannerOpen] = useState(false)
  const [exitOpen, setExitOpen] = useState(false)
  // «Aprobar QRs» abierta desde un escaneo sin pagar, ya buscando a esa persona.
  const [approveQuery, setApproveQuery] = useState(null)
  // «Compartir» en la fila: abre «Aprobar QRs» ya armando esa entrada.
  const [shareOrderId, setShareOrderId] = useState(null)
  // Teléfono: credencial y orden plegados bajo «Más filtros».
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false)
  const [excelFailed, setExcelFailed] = useState(false)
  // Un escaneo anterior abierto desde la pestaña Escaneos. Es consulta: al
  // volver a escanear no tiene que quedar arriba de la cámara.
  const [historyReview, setHistoryReview] = useState(false)
  const historyVerdictRef = useRef(null)
  const workspace = useCheckInWorkspace({
    athletes,
    canCheckIn,
    canEnableTickets,
    canForceCheckIn,
    eventDays,
    eventSlug,
    onApproveTicketOrder,
    onCheckInRegistration,
    onCheckInTicket,
    onRedeemTicketAddon,
    onRefreshRegistrations,
    onRefreshTickets,
    onRejectTicketOrder,
    registrations,
    securityZone,
    ticketTypes,
    tickets,
  })
  const { setDay, setType, setCheckinStatus, setCredential, setOrder } = workspace
  handleScanCheckInRef.current = workspace.handleScanCheckIn
  const kioskGate = useKioskGate({
    enabled: kiosk,
    scanResult: workspace.scanResult,
    scanBusy: workspace.scanBusy,
    onAdmit: admitKiosk,
  })

  useEffect(() => {
    if (kiosk) setTab('scan')
  }, [kiosk])

  // iOS y algunos Android no suenan hasta que el operador toca algo: el primer
  // toque en la puerta habilita el audio de los escaneos siguientes.
  useEffect(() => {
    installCheckinAudioUnlock()
  }, [])

  // Un deploy nuevo espera a que no haya un ingreso en pantalla ni en vuelo.
  const unsentCount = workspace.offlineSync.pendingCount + workspace.offlineSync.failedCount
  const doorBusy = Boolean(workspace.scanResult) || workspace.scanBusy || exitOpen
  useEffect(() => {
    setDoorBusy(doorBusy)
  }, [doorBusy])
  useEffect(() => () => setDoorBusy(false), [])
  // Con la puerta abierta una versión nueva se aplica sola, con el puesto libre.
  useEffect(() => enterDoorSurface(), [])

  // Se sincronizó todo con el aviso abierto: no queda nada que perder.
  useEffect(() => {
    if (exitOpen && unsentCount === 0) setExitOpen(false)
  }, [exitOpen, unsentCount])

  useEffect(() => {
    if (tab === 'scan' || !workspace.highlightRowId) return
    document
      .querySelector('.checkin-app__list .data-table__row--selected')
      ?.scrollIntoView({ block: 'nearest' })
  }, [tab, workspace.highlightRowId])

  const eventLabel = useMemo(
    () =>
      eventTitle || eventSlug.replace(/-/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()),
    [eventSlug, eventTitle],
  )

  const tabs = useMemo(
    () => [
      { id: 'scan', Icon: ScanLine, label: t('admin.checkinApp.scanTab') },
      ...eventDays.map((eventDay) => ({
        id: `${DAY_TAB_PREFIX}${eventDay.dayIndex}`,
        Icon: CalendarDays,
        label: eventDay.label,
        count: workspace.statusCounts.byDay?.[eventDay.dayIndex],
      })),
      {
        id: 'tickets',
        Icon: TicketCheck,
        label: t('admin.checkinApp.ticketsTab'),
        count: workspace.statusCounts.spectators,
      },
      // Consulta, apartada de la operación: lo leído en este teléfono y el
      // tutorial. El historial vivía debajo de la cámara y cada escaneo lo
      // estiraba; acá no empuja nada.
      {
        id: 'history',
        Icon: History,
        label: t('admin.checkinApp.historyTab'),
        count: workspace.scanHistory.length,
        consult: true,
      },
      { id: 'guide', Icon: CirclePlay, label: t('admin.checkinApp.guideTab'), consult: true },
      // Seguimiento del operativo: quién contestó el pulso, problemas
      // abiertos, ingresos, ritmo y puestos. No es operación de puerta.
      ...(canViewMetrics
        ? [{ id: 'metrics', Icon: Activity, label: t('admin.checkinApp.metricsTab'), consult: true }]
        : []),
    ],
    [
      canViewMetrics,
      eventDays,
      t,
      workspace.scanHistory.length,
      workspace.statusCounts.byDay,
      workspace.statusCounts.spectators,
    ],
  )

  useEffect(() => {
    setCredential('all')
    // "Últimas vendidas" es de la pestaña Entradas: los días vuelven al A–Z.
    setOrder('name')
    if (tab.startsWith(DAY_TAB_PREFIX)) {
      setType('all')
      setDay(Number(tab.slice(DAY_TAB_PREFIX.length)))
      setCheckinStatus('all')
    } else if (tab === 'tickets') {
      setType('espectador')
      setDay('all')
      setCheckinStatus('all')
    }
  }, [setCheckinStatus, setCredential, setDay, setOrder, setType, tab])

  // Cerrada la ficha (o reemplazada por un escaneo nuevo), ya no se revisa.
  useEffect(() => {
    if (!workspace.scanResult) setHistoryReview(false)
  }, [workspace.scanResult])

  // Al tocar un escaneo de la lista, su ficha se abre arriba: se lleva a la
  // vista para no tener que buscarla.
  useEffect(() => {
    if (tab !== 'history' || !historyReview) return
    historyVerdictRef.current?.scrollIntoView({ block: 'start' })
  }, [historyReview, tab, workspace.activeHistoryId])

  const historyItems = useMemo(
    () =>
      workspace.scanHistory.map((item) => ({
        ...item,
        active: historyReview && item.id === workspace.activeHistoryId,
      })),
    [historyReview, workspace.activeHistoryId, workspace.scanHistory],
  )

  const showPurchaseTime = tab === 'tickets' && workspace.order === 'recent'

  const ticketControl = useMemo(
    () => summarizeTicketControl(workspace.allRows),
    [workspace.allRows],
  )

  const activeDayLabel = tab.startsWith(DAY_TAB_PREFIX)
    ? tabs.find((item) => item.id === tab)?.label
    : null
  const listTitle =
    tab === 'tickets'
      ? t('admin.checkinApp.ticketsTitle')
      : t('admin.checkinApp.dayTitle', { day: activeDayLabel ?? '' })

  function handleTabChange(event, nextTab) {
    if (tab === 'history' && nextTab !== 'history' && historyReview) {
      workspace.dismissScanResult()
      setHistoryReview(false)
    }
    setTab(nextTab)
    event.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
  }

  const queueIsWork =
    !workspace.offlineSync.isOnline ||
    workspace.offlineSync.pendingCount > 0 ||
    workspace.offlineSync.failedCount > 0 ||
    Boolean(workspace.offlineSync.syncIssue)

  const hasLocalList = Boolean(workspace.offlineSync.lastDownloadedAt)

  // Salir borra la cola del teléfono: con ingresos sin enviar se pregunta antes.
  function handleExit() {
    if (unsentCount > 0) {
      setExitOpen(true)
      return
    }
    onExit?.()
  }
  useEffect(() => {
    if (canCheckIn && hasLocalList && workspace.offlineSync.isOnline) {
      void loadSecurityPdf().catch(() => {})
    }
  }, [canCheckIn, hasLocalList, workspace.offlineSync.isOnline])

  // Todo en orden (en línea, lista guardada, nada por enviar): una línea. El
  // bloque completo vuelve apenas hay algo que hacer.
  const syncQuiet = !queueIsWork && hasLocalList
  const offlineStatus = syncQuiet ? (
    <DoorSyncLine
      lastDownloadedAt={workspace.offlineSync.lastDownloadedAt}
      onRefresh={workspace.reloadAndSync}
    />
  ) : (
    <AdminOfflineSyncStatus
      compact
      conflictCount={workspace.offlineSync.conflictCount}
      conflicts={workspace.offlineSync.conflicts}
      downloadAllowlist={workspace.downloadWorkspaceAllowlist}
      failedCount={workspace.offlineSync.failedCount}
      isOnline={workspace.offlineSync.isOnline}
      lastDownloadedAt={workspace.offlineSync.lastDownloadedAt}
      lastSyncedAt={workspace.offlineSync.lastSyncedAt}
      onReloadAndSync={workspace.reloadAndSync}
      pendingCount={workspace.offlineSync.pendingCount}
      queueLog={workspace.offlineSync.queueLog}
      onReauthenticate={onReauthenticate ? () => onReauthenticate(eventSlug) : null}
      onRetryExhausted={workspace.offlineSync.continueExhausted}
      syncIssue={workspace.offlineSync.syncIssue}
      syncNow={workspace.offlineSync.syncNow}
      syncing={workspace.offlineSync.syncing}
      workList={queueIsWork}
    />
  )

  // Habilitar una compra o reenviar su QR pasa por «Aprobar QRs»: necesita
  // señal y una cuenta que venda en la puerta. El molinete no.
  const canResolvePurchases = Boolean(!kiosk && onSellAtDoor && workspace.offlineSync.isOnline)
  const searchingEmail = workspace.query.includes('@')
  const secondaryFilterCount =
    (workspace.credential !== 'all' ? 1 : 0) + (workspace.order !== 'name' ? 1 : 0)
  // La compra se busca por su referencia: abre esa y no otra del mismo nombre.
  const purchaseQuery = (row) => row.orderReference || row.buyerName || row.name || ''

  const scanResultPanel = (
    <CheckInScanResult
      canCheckIn={canCheckIn}
      canEnableTickets={canEnableTickets}
      canForceCheckIn={canForceCheckIn}
      canEnableToday={canEnableToday}
      locale={locale}
      onDismiss={workspace.dismissScanResult}
      onEnableTicket={workspace.handleEnableTicket}
      onEnableToday={workspace.handleEnableToday}
      // Toda cuenta de puerta aprueba: sin permiso de Finanzas, por «Aprobar
      // QRs» (necesita señal, como en el puesto).
      onOpenDoorQueue={canResolvePurchases ? setApproveQuery : null}
      onForceCheckIn={workspace.handleForceCheckIn}
      onRedeemAddon={workspace.handleRedeemAddon}
      onRejectTicket={workspace.handleRejectTicket}
      onScanCheckIn={workspace.handleScanCheckIn}
      onSelectMatch={workspace.selectScanMatch}
      redeemBusyId={workspace.redeemBusyId}
      redeemError={workspace.redeemError}
      scanBusy={workspace.scanBusy}
      scanPersonDoc={workspace.scanPersonDoc}
      scanPersonName={workspace.scanPersonName}
      scanResult={workspace.scanResult}
      scanTicketPaid={workspace.scanTicketPaid}
      scanVerdict={workspace.scanVerdict}
      kiosk={kiosk}
      turnstileGate={kioskGate.gate}
      onRetryTurnstile={kioskGate.retryPulse}
    />
  )

  if (!adminReady) {
    return (
      <div className="checkin-app checkin-app--pending" role="status">
        {locale === 'en' ? 'Loading gate…' : 'Cargando puesto…'}
      </div>
    )
  }

  const verdictOnScan = tab === 'scan' && Boolean(workspace.scanResult)

  return (
    <div
      className={`checkin-app${tab === 'scan' ? ' checkin-app--scan' : ''}${
        verdictOnScan ? ' checkin-app--verdict' : ''
      }${kiosk ? ' checkin-app--kiosk' : ''}`}
    >
      <header className="checkin-app__top">
        <div className="checkin-app__brand">
          <BrandLogo variant="argentina" height={28} />
          <div className="checkin-app__brand-copy">
            <span className="checkin-app__eyebrow">
              <ShieldCheck size={12} aria-hidden />
              {t('admin.checkinApp.operation')}
            </span>
            <strong>{eventLabel}</strong>
            {/* El puesto reemplaza al rol cuando la cuenta tiene uno: para
                quien está en la puerta, "Calentamiento" dice mucho más que
                "Seguridad" -- es el sector al que está habilitado y lo que
                decide qué credenciales le van a abrir. */}
            <span>{securityZone?.name ?? roleLabel}</span>
          </div>
        </div>
        <div className="checkin-app__top-actions">
          {/* También en el molinete: vender y habilitar desde cualquier puesto. */}
          <div className="checkin-app__door-actions">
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
            />
          </div>
          <DoorPendingSync
            eventSlug={eventSlug}
            isOnline={workspace.offlineSync.isOnline}
            pendingCount={unsentCount}
            syncing={workspace.offlineSync.syncing}
            revision={workspace.offlineSync.queueLog}
            onSync={workspace.offlineSync.syncNow}
          />
          <LanguageToggle compact />
          <ThemeToggle compact />
          <button
            type="button"
            className="checkin-app__exit"
            aria-label={t('admin.checkinApp.exit')}
            onClick={handleExit}
          >
            <LogOut size={16} aria-hidden />
            <span>{t('admin.checkinApp.exit')}</span>
          </button>
        </div>
      </header>

      <div className="checkin-app__ops">
        <DoorProgress counts={workspace.statusCounts} t={t} />

        {!kiosk && (
        <nav className="checkin-app__tabs" aria-label={t('admin.checkinApp.title')}>
          {tabs.map(({ id, Icon, label, count, consult }) => (
            <button
              key={id}
              type="button"
              className={`checkin-app__tab${consult ? ' checkin-app__tab--consult' : ''}${
                id === 'guide' ? ' checkin-app__tab--guide' : ''
              }${tab === id ? ' is-active' : ''}`}
              aria-current={tab === id ? 'page' : undefined}
              onClick={(event) => handleTabChange(event, id)}
            >
              <Icon size={15} aria-hidden />
              <span className="checkin-app__tab-label">{label}</span>
              {Number.isFinite(count) && (count > 0 || !consult) && (
                <span className="checkin-app__tab-count">{count}</span>
              )}
            </button>
          ))}
        </nav>
        )}
      </div>

      <main className="checkin-app__main">
        {tab === 'scan' ? (
          <div
            className={`checkin-app__scan-layout${
              workspace.scanResult ? ' checkin-app__scan-layout--verdict' : ''
            }`}
          >
            <section className="checkin-app__scan-primary">
              <h1 className="visually-hidden">{t('admin.checkinApp.title')}</h1>
              {/* Qué abre este puesto, dicho antes de escanear y no después de
                  un rechazo. El alcance es la MISMA regla que aplica el canje
                  en el servidor, así que esto no es una etiqueta decorativa:
                  es lo que va a pasar cuando pase un QR. */}
              {securityZone ? (
                <p
                  className="checkin-app__zone-notice"
                  title={`${securityZone.name}. ${t(`admin.eventZones.scopeHint.${securityZone.scope}`)}`}
                >
                  <ShieldCheck size={14} aria-hidden />
                  <span>
                    <strong>{securityZone.name}</strong>
                    {t(`admin.eventZones.scopeHint.${securityZone.scope}`)}
                  </span>
                </p>
              ) : null}

              {queueIsWork ? offlineStatus : null}

              {workspace.scanResult ? scanResultPanel : null}

              <AdminQrScanner
                busy={workspace.scanBusy}
                compact
                disabled={!canCheckIn}
                feedbackPrefs={workspace.feedbackPrefs}
                holdRepeat={Boolean(workspace.scanResult)}
                onFeedbackPrefsChange={workspace.persistFeedbackPrefs}
                onScan={workspace.handleScan}
              />
            </section>

            <aside className="checkin-app__scan-aside">
              {queueIsWork ? null : offlineStatus}

              {/* El PDF es el respaldo en papel de la lista offline: va junto
                  al estado offline, no suelto al final de la columna. */}
              {canCheckIn && eventSlug && (
                <section
                  className="checkin-app__aside-export"
                  aria-labelledby="checkin-aside-paper-title"
                >
                  <div className="checkin-app__aside-head">
                    <h2 id="checkin-aside-paper-title">{t('admin.checkinApp.paperTitle')}</h2>
                    <p>{t('admin.checkinApp.paperHint')}</p>
                  </div>
                  <SecurityPdfButton
                    kind="entry"
                    disabled={!hasLocalList && !workspace.allRows.length}
                    options={{
                      rows: workspace.allRows,
                      eventDays,
                      eventSlug,
                      eventTitle,
                      snapshot: workspace.offlineSync.isOnline
                        ? null
                        : workspace.offlineSync.lastDownloadedAt,
                      offline: !workspace.offlineSync.isOnline,
                      pendingCount:
                        workspace.offlineSync.pendingCount + workspace.offlineSync.failedCount,
                    }}
                  />
                </section>
              )}
            </aside>
          </div>
        ) : tab === 'history' ? (
          <section className="checkin-app__history" aria-labelledby="checkin-history-title">
            <h1 id="checkin-history-title" className="visually-hidden">
              {t('admin.checkinApp.historyTab')}
            </h1>
            {historyReview && workspace.scanResult ? (
              <div ref={historyVerdictRef} className="checkin-app__history-verdict">
                {scanResultPanel}
              </div>
            ) : null}
            <AdminCheckinScanHistory
              collapsedCount={Infinity}
              items={historyItems}
              onClear={() => {
                if (historyReview) workspace.dismissScanResult()
                workspace.setScanHistory([])
                workspace.setActiveHistoryId(null)
              }}
              onSelect={(item) => {
                workspace.handleHistorySelect(item)
                if (item.snapshot) setHistoryReview(true)
              }}
            />
          </section>
        ) : tab === 'guide' ? (
          <DoorTutorial />
        ) : tab === 'metrics' && canViewMetrics ? (
          <section className="checkin-app__metrics-tab" aria-labelledby="checkin-metrics-title">
            <h1 id="checkin-metrics-title" className="visually-hidden">
              {t('admin.checkinApp.metricsTab')}
            </h1>
            <Suspense
              fallback={
                <p className="admin-event-security__empty" role="status">
                  {t('admin.pulseBoard.loading')}
                </p>
              }
            >
              <SecurityMetricsPanel eventSlug={eventSlug} />
            </Suspense>
          </section>
        ) : (
          <section className="checkin-app__list" aria-labelledby="checkin-list-title">
            {/* Una sola cabecera: dónde estoy y cuántos veo a la izquierda, las
                descargas a la derecha y en chico. Con la lista guardada, su
                línea va acá mismo en vez de ocupar una franja propia. Debajo,
                la búsqueda y el escáner juntos: las dos formas de encontrar a
                alguien. */}
            <header className="checkin-app__list-head">
              <div className="checkin-app__list-title">
                <h1 id="checkin-list-title">
                  {listTitle}
                  <span className="checkin-app__result-count">
                    {t(
                      workspace.rows.length === 1
                        ? 'admin.checkinApp.visiblePerson'
                        : 'admin.checkinApp.visiblePeople',
                      { count: workspace.rows.length },
                    )}
                  </span>
                </h1>
                {syncQuiet ? offlineStatus : null}
              </div>
              {canCheckIn && eventSlug ? (
                // Papel y descargas son el respaldo, no la tarea: plegados, así en
                // el teléfono la búsqueda queda arriba y no debajo de cuatro
                // renglones de controles de impresión.
                <details className="checkin-app__paper">
                  <summary className="checkin-app__paper-toggle">
                    <Printer size={16} aria-hidden />
                    {t('admin.checkinApp.paperAndExport')}
                    <ChevronDown size={16} aria-hidden className="checkin-app__paper-chevron" />
                  </summary>
                    <div
                      className="checkin-app__list-exports"
                      role="group"
                      aria-label={t('admin.checkinApp.exports')}
                    >
                      <SecurityPdfButton
                        kind="entry"
                        disabled={!hasLocalList && !workspace.allRows.length}
                        options={{
                          rows: workspace.allRows,
                          eventDays,
                          eventSlug,
                          eventTitle,
                          snapshot: workspace.offlineSync.isOnline
                            ? null
                            : workspace.offlineSync.lastDownloadedAt,
                          offline: !workspace.offlineSync.isOnline,
                          pendingCount:
                            workspace.offlineSync.pendingCount + workspace.offlineSync.failedCount,
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn--ghost btn--small"
                        disabled={!workspace.allRows.length}
                        onClick={() => {
                          setExcelFailed(false)
                          void downloadCheckinListExcel({
                            rows: workspace.allRows,
                            eventDays,
                            eventSlug,
                            eventTitle,
                            t,
                            locale,
                          }).catch(() => setExcelFailed(true))
                        }}
                      >
                        <Download size={16} aria-hidden />
                        {t('admin.securityPdf.excel')}
                      </button>
                      {excelFailed ? (
                        <small role="alert" className="checkin-app__block-reason">
                          {t('admin.checkinApp.exportFailed')}
                        </small>
                      ) : null}
                    </div>
                </details>
              ) : null}
            </header>

            <div className="checkin-app__list-toolbar">
              <div className="checkin-app__find">
                <label className="checkin-app__search">
                  <Search size={16} aria-hidden />
                  <input
                    type="search"
                    value={workspace.query}
                    placeholder={t('admin.checkinApp.searchPlaceholder')}
                    aria-label={t('admin.checkinApp.searchPlaceholder')}
                    onChange={(event) => workspace.setQuery(event.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className={`checkin-app__scan-toggle${listScannerOpen ? ' is-active' : ''}`}
                  aria-expanded={listScannerOpen}
                  aria-controls="checkin-list-scanner"
                  onClick={() => setListScannerOpen((open) => !open)}
                >
                  <ScanLine size={16} aria-hidden />
                  <span>
                    {listScannerOpen
                      ? t('admin.checkinApp.hideScanOnList')
                      : t('admin.checkinApp.scanOnList')}
                  </span>
                </button>
              </div>
              <div className="checkin-app__filters">
                {tab === 'tickets' ? (
                  <>
                    {/* El estado de las entradas es el filtro: antes había una
                        fila de cifras arriba y otra de chips abajo que hacían
                        lo mismo. */}
                    <AdminFilterChipGroup
                      compact
                      id="checkin-ticket-status"
                      label={t('admin.checkin.statusLabelShort')}
                      value={workspace.checkinStatus}
                      onChange={workspace.setCheckinStatus}
                      options={[
                        ['all', t('admin.checkin.filterAllStatuses'), ticketControl.total],
                        ['ready', t('admin.checkinApp.ticketReady'), ticketControl.ready],
                        ['done', t('admin.checkinApp.ticketInside'), ticketControl.inside],
                        ['upcoming', t('admin.checkinApp.ticketUpcoming'), ticketControl.upcoming],
                        ['unpaid', t('admin.checkinApp.ticketUnpaid'), ticketControl.unpaid],
                        ['blocked', t('admin.checkinApp.ticketBlocked'), ticketControl.blocked],
                      ]}
                      omitNeutral
                      allLabel={t('admin.filters.showingAll')}
                      clearable
                      hideEmpty
                    />
                    {workspace.credentialOptions.length > 0 || workspace.hasPurchaseTimes ? (
                      <button
                        type="button"
                        className="checkin-app__more-toggle"
                        aria-expanded={moreFiltersOpen}
                        aria-controls="checkin-more-filters"
                        onClick={() => setMoreFiltersOpen((open) => !open)}
                      >
                        {t('admin.checkinApp.moreFilters')}
                        {secondaryFilterCount > 0 ? (
                          <span className="checkin-app__more-count">{secondaryFilterCount}</span>
                        ) : null}
                        <ChevronDown size={16} aria-hidden className="checkin-app__more-chevron" />
                      </button>
                    ) : null}
                    <div
                      id="checkin-more-filters"
                      className={`checkin-app__more-filters${moreFiltersOpen ? ' is-open' : ''}`}
                    >
                    {workspace.credentialOptions.length > 0 ? (
                      <AdminFilterChipGroup
                        compact
                        id="checkin-credential"
                        label={t('admin.checkin.credentialFilter')}
                        value={workspace.credential}
                        onChange={workspace.setCredential}
                        options={workspace.credentialOptions}
                        omitNeutral
                        allLabel={t('admin.checkin.filterAllCredentials')}
                        clearable
                        hideEmpty
                      />
                    ) : null}
                    {workspace.hasPurchaseTimes ? (
                      <AdminFilterChipGroup
                        compact
                        id="checkin-ticket-order"
                        label={t('admin.checkinApp.orderLabel')}
                        value={workspace.order}
                        onChange={workspace.setOrder}
                        defaultValue="name"
                        options={[
                          ['name', t('admin.checkinApp.orderName')],
                          ['recent', t('admin.checkinApp.orderRecent')],
                        ]}
                      />
                    ) : null}
                    </div>
                  </>
                ) : (
                  <>
                    <AdminFilterChipGroup
                      compact
                      id="checkin-status"
                      label={t('admin.checkin.statusLabelShort')}
                      value={workspace.checkinStatus}
                      onChange={workspace.setCheckinStatus}
                      options={workspace.statusOptions}
                      omitNeutral
                      allLabel={t('admin.filters.showingAll')}
                      clearable
                      hideEmpty
                    />
                    <AdminFilterChipGroup
                      compact
                      id="checkin-type"
                      label={t('admin.checkin.type')}
                      value={workspace.type}
                      onChange={workspace.setType}
                      options={workspace.typeOptions}
                      omitNeutral
                      allLabel={t('admin.filters.showingAll')}
                      clearable
                      hideEmpty
                    />
                  </>
                )}
              </div>
            </div>

            {/* Guardar la lista sin señal: importante, pero después de la
                búsqueda, que es lo que el guardia usa en cada persona. */}
            {syncQuiet ? null : <div className="checkin-app__scan-bar">{offlineStatus}</div>}

            {listScannerOpen || workspace.scanResult ? (
              <div id="checkin-list-scanner" className="checkin-app__list-scan">
                {workspace.scanResult ? scanResultPanel : null}
                {listScannerOpen ? (
                  <AdminQrScanner
                    busy={workspace.scanBusy}
                    compact
                    disabled={!canCheckIn}
                    feedbackPrefs={workspace.feedbackPrefs}
                    holdRepeat={Boolean(workspace.scanResult)}
                    onFeedbackPrefsChange={workspace.persistFeedbackPrefs}
                    onScan={workspace.handleScan}
                  />
                ) : null}
              </div>
            ) : null}

            <AdminDataTable
              ariaLabel={listTitle}
              // En celular, tarjetas: la tabla con nombre y acción fijos no
              // entraba en 390px y el botón de ingreso quedaba cortado.
              layout="auto"
              pageResetKey={[
                tab,
                workspace.query,
                workspace.type,
                workspace.day,
                workspace.checkinStatus,
                workspace.credential,
              ].join('|')}
              getRowClassName={(row) =>
                row.id === workspace.highlightRowId ? 'data-table__row--selected' : ''
              }
              columns={[
                {
                  key: 'name',
                  label: t('admin.columns.attendee'),
                  mobile: 'primary',
                  fixed: 'left',
                  width: 220,
                  render: (row) => (
                    <AdminIdentityCell
                      name={row.name}
                      sub={[
                        formatDocumentWithKind(row.document),
                        // Guion que no corta: «TCK-» quedaba solo al final del renglón.
                        row.ticketCode ? row.ticketCode.replace(/-/g, '\u2011') : null,
                        // Buscando por mail: se ve con qué mail compró.
                        searchingEmail ? row.buyerEmail : null,
                        // Ordenada por "Últimas vendidas", la fila dice cuándo.
                        showPurchaseTime && row.purchasedAt
                          ? t('admin.checkinApp.purchasedAt', {
                              time: formatAdmissionTime(row.purchasedAt, locale, { withDate: true }),
                            })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                      subMono
                    />
                  ),
                },
                {
                  // Tipo y categoría en una sola columna de dos renglones: por
                  // separado, la categoría quedaba en 160 px y se cortaba.
                  key: 'type',
                  label: t('admin.columns.category'),
                  className: 'data-table__column--clip',
                  // En el teléfono también: competidor, entrenador o espectador
                  // es lo primero que pregunta seguridad.
                  mobile: 'default',
                  mobileLabel: '',
                  width: 240,
                  render: (row) => (
                    <span className="checkin-app__kind">
                      <DoorClip>{checkinTypeLabel(row, t)}</DoorClip>
                      {row.meta ? (
                        <span className="checkin-app__kind-meta">
                          <DoorClip>{row.meta}</DoorClip>
                        </span>
                      ) : null}
                    </span>
                  ),
                },
                {
                  key: 'day',
                  label: t('admin.checkin.dayLabel'),
                  className: 'data-table__column--clip',
                  mobile: tab === 'tickets' ? 'default' : 'hidden',
                  width: 120,
                  render: (row) => <DoorClip>{formatCheckinRowDay(row, eventDays, t)}</DoorClip>,
                },
                ...(tab === 'tickets'
                  ? [
                      {
                        key: 'validity',
                        label: t('admin.checkin.validUntil'),
                        className: 'data-table__column--clip',
                        mobile: 'hidden',
                        width: 120,
                        render: (row) => (
                          <DoorClip>
                            {row.validUntil
                              ? new Date(row.validUntil).toLocaleString(
                                  locale === 'en' ? 'en-US' : 'es-AR',
                                  {
                                    day: '2-digit',
                                    month: '2-digit',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    hour12: false,
                                  },
                                )
                              : '—'}
                          </DoorClip>
                        ),
                      },
                    ]
                  : []),
                {
                  key: 'status',
                  label: t('admin.columns.status'),
                  mobile: 'badge',
                  mobileLabel: '',
                  // "Pendiente de pago" entero: a 108 px se cortaba.
                  width: 140,
                  render: (row) => {
                    const state = checkinRowDoorState(row)
                    return (
                      // "Habilitado" a secas: desde qué día vale va debajo del
                      // botón (la columna es angosta y la pastilla se cortaba).
                      <Pill tone={DOOR_STATE_TONES[state]} className="checkin-app__state">
                        {t(`admin.checkinApp.rowState.${state}`)}
                      </Pill>
                    )
                  },
                },
                {
                  key: 'action',
                  label: t('admin.columns.action'),
                  mobile: 'action',
                  fixed: 'right',
                  width: 176,
                  render: (row) => {
                    // 12/12: el ENTRENADOR que pasó por el calor sigue
                    // pudiendo entrar por la general con su Espectador.
                    if (row.status === 'usada' && workspace.admitBlockReason(row) !== null) {
                      // La pastilla ya dice "Ingresó": acá solo la hora, que
                      // es lo que se pregunta ante un reclamo.
                      const at = formatAdmissionTime(row.checkedInAt, locale)
                      if (!at) return null
                      return (
                        <span className="checkin-app__admitted">
                          <CheckCircle2 size={14} aria-hidden />
                          <span aria-hidden>{at}</span>
                          <span className="visually-hidden">
                            {t('admin.checkinApp.admittedAt', { time: at })}
                          </span>
                        </span>
                      )
                    }
                    // Pagado pero cerrado para este puesto o esta fecha: el
                    // motivo va debajo del botón. Sin pagar, la pastilla de
                    // estado ya lo dice y no se repite.
                    const reason = workspace.admitBlockReason(row)
                    const startsOn = reason === 'not_yet' ? checkinRowStartsOn(row, { locale }) : null
                    const reasonText = startsOn
                      ? t('admin.checkinApp.blockReason.notYetFrom', { date: startsOn })
                      : reason && reason !== 'status' && reason !== 'permission'
                        ? t(`admin.checkinApp.blockReason.${reason}`)
                        : null
                    const reasonId = reasonText ? `checkin-block-${row.id}` : undefined
                    const isTicketRow = row.type === 'espectador' && Boolean(row.orderId)
                    // Sin pagar: se habilita acá (comprobante a la vista, QR por mail).
                    if (isTicketRow && canResolvePurchases && row.status === 'pendiente_pago') {
                      return (
                        <span className="checkin-app__action">
                          <button
                            type="button"
                            className="checkin-app__resolve-btn"
                            onClick={() => setApproveQuery(purchaseQuery(row))}
                          >
                            <CircleDollarSign size={14} aria-hidden />
                            {t('securityGate.station.unpaidApprove')}
                          </button>
                        </span>
                      )
                    }
                    const canResend = isTicketRow && canResolvePurchases && row.status === 'pagada'
                    return (
                      <span className="checkin-app__action">
                        <button
                          type="button"
                          className="checkin-app__admit-btn"
                          disabled={reason !== null}
                          aria-describedby={reasonId}
                          onClick={() => workspace.handleCheckIn(row)}
                        >
                          <ShieldCheck size={14} aria-hidden />
                          {t('admin.checkin.markEntry')}
                        </button>
                        {reasonText ? (
                          <small id={reasonId} className="checkin-app__block-reason">
                            {reasonText}
                          </small>
                        ) : null}
                        {canResend ? (
                          <span className="checkin-app__resend-row">
                            <button
                              type="button"
                              className="checkin-app__resend-btn"
                              onClick={() => setApproveQuery(purchaseQuery(row))}
                            >
                              <Mail size={14} aria-hidden />
                              {t('admin.checkinApp.resendShort')}
                            </button>
                            <button
                              type="button"
                              className="checkin-app__resend-btn"
                              aria-label={t('admin.checkinApp.shareFor', { name: row.name })}
                              onClick={() => {
                                setShareOrderId(row.orderId)
                                setApproveQuery(purchaseQuery(row))
                              }}
                            >
                              <Share2 size={14} aria-hidden />
                              {t('admin.checkinApp.share')}
                            </button>
                          </span>
                        ) : null}
                      </span>
                    )
                  },
                },
              ]}
              rows={workspace.rows}
              emptyMessage={t('admin.checkin.empty')}
            />
          </section>
        )}
      </main>

      {/* "¿Está todo OK?" cada 40 min. El molinete no tiene a quién preguntarle. */}
      {!kiosk && accountId ? (
        <StaffPulsePrompt
          eventSlug={eventSlug}
          accountId={accountId}
          pendingOffline={unsentCount}
          online={workspace.offlineSync.isOnline}
          gate={securityZone?.name ?? null}
        />
      ) : null}

      {approveQuery !== null ? (
        <DoorQueueSheet
          eventSlug={eventSlug}
          eventTitle={eventTitle}
          initialQuery={approveQuery}
          initialShareOrderId={shareOrderId}
          onClose={() => {
            setApproveQuery(null)
            setShareOrderId(null)
            workspace.dismissScanResult()
          }}
        />
      ) : null}

      {exitOpen && unsentCount > 0 ? (
        <CheckInExitDialog
          isOnline={workspace.offlineSync.isOnline}
          pendingCount={unsentCount}
          syncing={workspace.offlineSync.syncing}
          onCancel={() => setExitOpen(false)}
          onConfirm={() => {
            setExitOpen(false)
            onExit?.()
          }}
          onSync={() => void workspace.offlineSync.syncNow()}
        />
      ) : null}
    </div>
  )
}
