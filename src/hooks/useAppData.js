import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import useLiveState from './useLiveState.js'
import {
  ApiError,
  acceptStaffInvitationRequest,
  createAccessRoleRequest,
  createSecurityAccessLinkRequest,
  getSecurityAccessLinkRequest,
  createSecurityUserRequest,
  createSecurityUsersBulkRequest,
  changeOwnPasswordRequest,
  createStaffUserRequest,
  requestEmailChangeRequest,
  resetStaffPasswordRequest,
  updateStaffUserProfileRequest,
  updateSecurityUserProfileRequest,
  deleteStaffUserRequest,
  deactivateAllSecurityUsersRequest,
  listAccessRolesRequest,
  listSecurityUsersRequest,
  listSecurityZonesRequest,
  createSecurityZoneRequest,
  updateSecurityZoneRequest,
  deleteSecurityZoneRequest,
  presetSecurityZonesRequest,
  assignSecurityZoneRequest,
  listStaffUsersRequest,
  loginRequest,
  logoutRequest,
  meRequest,
  createStaffAthleteSessionRequest,
  oauthSessionRequest,
  securityGateRequest,
  updateSecurityUserStatusRequest,
  updateAccessRolePermissionsRequest,
  updateAccessRoleStatusRequest,
  bulkUpdateStaffUserRoleRequest,
  updateStaffUserRoleRequest,
  updateStaffUserStatusRequest,
  setStaffUserEventAccessRequest,
  setStaffUserEventSecurityTitleRequest,
} from '../lib/api.js'
import { existingCheckIn, isPendingOperation, isRetryableCheckinFailure } from '../services/checkinFailure.js'
import { shouldTryAthleteLogin } from '../lib/loginFallback.js'
import { DEFAULT_FORM } from '../lib/constants.js'
import { normalizeAdminFacetValue, registrationMatchesDivision } from '../lib/adminPeopleFilters.js'
import { env } from '../config/env.js'
import { ADMIN_RESOURCE_PREFIX } from '../lib/adminResources.js'
import { clearResources } from '../lib/resourceCache.js'
import { sessionDisplayName, tidyPersonName } from '../lib/format.js'
import { markSignedOut, markSignedIn } from '../lib/sessionNotice.js'
import {
  applyAthletePhotoUrls,
  missingAthletePhotoPaths,
  preserveAthletePhotoUrls,
} from '../lib/signedPhotoUrls.js'
import {
  FEATURE_KEYS,
  getFeatureAvailability,
  isFeatureEnabled,
} from '../lib/featureAvailability.js'
import {
  ACCESS_ROLE_TEMPLATES,
  getDefaultPermissionsForRole,
  hasAnyPermission,
  isEventScopedSession,
  hasPermission,
  PERMISSION_CATALOG,
} from '../lib/permissions.js'
import { checkinRejectionOutcome } from '../services/checkinScanService.js'
import { withDoorDeadline } from '../services/doorRetry.js'
import { usePluOAuth } from '../providers/oauthContext.js'
import { getSupabaseClient, isSupabaseConfigured } from '../lib/supabaseClient.js'
import {
  approveAthletePaymentOrder as approveAthletePaymentOrderRequest,
  checkInRegistration as checkInRegistrationRequest,
  createCompetitionRegistration as createCompetitionRegistrationRequest,
  createCompetitionRegistrationCombo as createCompetitionRegistrationComboRequest,
  bulkUpdateAthletesRequest,
  updateAthleteAdminRequest,
  createMembershipOrder as createMembershipOrderRequest,
  deleteAthleteRequest,
  deleteMembershipRequest,
  deleteRegistrationRequest,
  downloadAdminExport,
  fetchAdminAthleteData,
  fetchAdminPhotoUrls,
  fetchLiftersExportReadiness,
  fetchAthleteSession,
  fetchAthleteSnapshot,
  forceSettleAthletePaymentOrder as forceSettleAthletePaymentOrderRequest,
  logoutAthleteSession,
  loginAthleteSession,
  verifyAthleteLoginCode,
  registerAthlete as registerAthleteRequest,
  mergeAthleteUpdate,
  registerAthletePhoto as registerAthletePhotoRequest,
  rejectAthletePaymentOrder as rejectAthletePaymentOrderRequest,
  setEventRegistrationStatus as setRegistrationStatusRequest,
  bulkSetEventRegistrationStatus as bulkSetRegistrationStatusRequest,
  notifyEventRegistrations as notifyEventRegistrationsRequest,
  previewRegistrationNotification as previewRegistrationNotificationRequest,
  setMembershipStatus as setMembershipStatusRequest,
  setRegistrationPublicVisibility as setRegistrationPublicVisibilityRequest,
  saveMembershipFile as saveMembershipFileRequest,
  updateAthleteProfile as updateAthleteProfileRequest,
  saveMyCoach as saveMyCoachRequest,
  sendAthleteProfileNotice as sendAthleteProfileNoticeRequest,
  sendAthleteProfileNoticesBulk as sendAthleteProfileNoticesBulkRequest,
  markAthleteProfileNoticeRead as markAthleteProfileNoticeReadRequest,
  dismissAthleteProfileNotice as dismissAthleteProfileNoticeRequest,
} from '../services/athleteApi.js'
import { uploadAthletePhoto } from '../services/athletePhotoService.js'
import { reportClientError } from '../lib/clientErrorReporter.js'
import { uploadAthleteDocument } from '../services/athleteDocumentService.js'
import { ATHLETE_DOCUMENT_KIND_LABELS, documentPackGate } from '../lib/athleteDocuments.js'
import { membershipFileStatus } from '../../shared/membershipFile.js'
import {
  invalidateEventLiveData,
  invalidateEventRegistrationSummary,
  invalidateTicketAvailability,
} from '../services/eventLiveStore.js'
import {
  publishAthleteSnapshotInvalidation,
  subscribeLiveSync,
} from '../services/liveSyncService.js'
import {
  demoAthletes,
  demoMemberships,
  demoPayments,
  demoRegistrations,
  isDemoSession,
} from '../services/demoAthleteSeed.js'
import {
  applyPaymentUpdate,
  clearMembershipPlansCache,
  createPreference as createPreferenceRequest,
  reconcileCreatedOrder,
} from '../services/paymentService.js'
import {
  buildCompetitionCreatedOrder,
  findOpenPaymentForRegistration,
  findPendingEventRegistration,
} from '../services/competitionCheckoutService.js'
import { readStorage, writeCurrentOrder, writeStorage } from '../services/storageService.js'
import {
  TICKET_PASS_CLOSED_STATUSES,
  TICKET_PASS_SETTLE_ATTEMPTS,
  TICKET_PASS_SETTLE_MS,
  TICKET_PASS_WATCH_MS,
  ticketPassWatchMode,
} from '../services/ticketPassWatch.js'
import {
  abandonTicketOrder as abandonTicketOrderRequest,
  approveDoorSale as approveDoorSaleRequest,
  approveTicketOrder as approveTicketOrderRequest,
  checkInTicket as checkInTicketRequest,
  createManualTicketOrder as createManualTicketOrderRequest,
  createTicketOrder as createTicketOrderRequest,
  discardDoorSale as discardDoorSaleRequest,
  issueDoorCourtesy as issueDoorCourtesyRequest,
  getEventScanReport,
  listPendingTicketOrders as listPendingTicketOrdersRequest,
  listTicketsForEvent as listTicketsForEventRequest,
  fetchTicketOrderPass,
  lookupTicketOrder as lookupTicketOrderRequest,
  mapApiTicket,
  redeemTicketAddon as redeemTicketAddonRequest,
  registerTicketPaymentProof as registerTicketPaymentProofRequest,
  rejectTicketOrder as rejectTicketOrderRequest,
  reopenTicketOrder as reopenTicketOrderRequest,
  settleCancelledTicketOrder as settleCancelledTicketOrderRequest,
  setTicketAccessOverride as setTicketAccessOverrideRequest,
} from '../services/ticketApi.js'
import {
  prepareDoorSaleProof,
  uploadDoorSaleProof,
  uploadTicketPaymentProof,
  uploadTicketPaymentProofByLink,
} from '../services/ticketProofService.js'
import {
  discardDoorSale as discardDoorSaleFlow,
  getDoorSaleDraft as readDoorSaleDraft,
  runDoorSale,
} from '../services/doorSaleService.js'
import {
  bulkUpdateUserRole,
  deleteUser,
  getInitialUsers,
  mergeBulkRoleResults,
  updateUserRole,
  updateUserStatus,
} from '../services/userService.js'
import { matchPublicViewPath } from '../lib/publicViewPaths.js'
import { resolveRestoredSession } from '../lib/sessionRestore.js'
import {
  canDeleteAthletes,
  canDeleteEvents,
  canDeleteUsers,
  canSellAtDoor,
  isStaffSession,
} from '../lib/roles.js'
import {
  buildAdminExportRows,
  buildPluUsaExportRows,
  createCsv,
  downloadBlob,
} from '../services/exportService.js'
import { notifyError, notifySuccess } from '../lib/adminToast.js'
import {
  buildPendingActions,
  buildDashboardOverview,
  getAdminNavBadges,
} from '../services/adminService.js'
import {
  createAdminEvent,
  deleteAdminEventRequest,
  fetchAdminEvents,
  fetchEventDeleteImpact,
  fetchPublishedEvents,
  getInitialAdminEvents,
  isEventFull,
  OPEN_REGISTRATION_STATUSES,
  removeAdminEvent,
  saveAdminEventRequest,
  setEventLogoRequest,
  setEventStateRequest,
  updateAdminEvent,
} from '../services/eventAdminService.js'
import { enrichMemberships } from '../services/membershipService.js'
import { matchesRegistrationStatusFilter } from '../services/registrationAdminService.js'
import { matchesDateRange } from '../lib/adminDateRangeFilter.js'
import {
  cancelBillingSubscriptionRequest,
  clearEventRegistrationPriceScheduleRequest,
  createMembershipPlanVersionRequest,
  fetchBillingSubscriptionsRequest,
  deleteDiscountCodeRequest,
  deleteMembershipPlanRequest,
  discountCodeStatePayload,
  fetchDiscountCodeRedemptionsRequest,
  fetchPricingConfigurationRequest,
  setEventRegistrationPriceRequest,
  setMembershipPlanWisePriceRequest,
  setEventRegistrationWisePriceRequest,
  simulatePromotionCodeRequest,
  setDiscountCodeStateRequest,
  setMembershipPlanActiveRequest,
  setMembershipPlanRetirementRequest,
  upsertDiscountCodeRequest,
} from '../services/pricingAdminService.js'
import {
  deleteRegistrationAccessGate as deleteRegistrationAccessGateRequest,
  fetchRegistrationAccessConfiguration,
  saveRegistrationAccessGate as saveRegistrationAccessGateRequest,
} from '../services/registrationAccessAdminService.js'
import {
  dismissQueueItem as dismissQueueItemRequest,
  fetchDismissedQueueItems,
  undismissQueueItem as undismissQueueItemRequest,
} from '../services/adminQueueService.js'
import { establishSupabaseSession } from '../services/supabaseSessionService.js'
import { useBroadcastTopic } from './useBroadcastTopic.js'
import {
  DEFAULT_PUBLIC_CHECKOUT_AVAILABILITY,
  fetchPublicCheckoutAvailability,
} from '../services/platformSettingsService.js'
import { findGatePendingRegistrations } from '../lib/gateAccess.js'
import { checkRequiredRegistrationFields } from '../../shared/registrationRequirements.js'
import { selectionFromForm } from '../../shared/registrationSelection.js'
import { matchesRegistrationEventFilter } from '../lib/athleteEventStatus.js'
import { clearOfflinePassCopy } from '../lib/offlinePassCopy.js'
import { setOfflineCheckinOwner } from '../lib/offlineCheckinOwner.js'
import { readStationSessionSnapshot, rememberStationSession } from '../lib/stationSessionSnapshot.js'
import { matchSecurityGateRoute } from '../lib/securityGateRoute.js'
import { fetchResource } from '../lib/resourceCache.js'
import { PUBLIC_RESOURCE_KEYS } from '../services/publicResourceKeys.js'

// Los derechos de una persona se confirman en el backend (webhook de Mercado
// Pago, validación manual o staff). Esta frecuencia es el respaldo seguro para
// cambios que llegaron desde otra sesión: el browser sólo relee su proyección
// autorizada, nunca intenta confirmar una afiliación o inscripción localmente.
// Los cambios propios y entre pestañas disparan una invalidación inmediata.
// Estos intervalos son sólo red de seguridad para cambios de otro dispositivo
// o un webhook que no llegó al browser; son deliberadamente conservadores
// para no convertir cada sesión activa en una lectura continua de Supabase.
const LIVE_ATHLETE_SYNC_MS = 60_000
// Con el aviso en vivo de la cuenta conectado (`account-sync:<clave>`), el
// sondeo pasa a ser sólo red de seguridad: los cambios llegan en segundos.
const LIVE_ATHLETE_PUSH_SYNC_MS = 300_000
const LIVE_STAFF_SYNC_MS = 120_000
const ACCOUNT_LIVE_EVENTS = ['account-changed']
// Umbral antes de anunciar una sincronización en background: si el refetch
// resuelve más rápido, el aviso ni aparece. Evita un parpadeo por cada ciclo
// de polling cuando la red responde bien.
const LIVE_REFRESH_HINT_DELAY_MS = 600
// El cambio de estado hecho por un staff en otra sesión debe alcanzar la
// landing sin requerir una recarga manual. La misma sesión se actualiza en el
// acto desde `setAdminEventState`; este sondeo corto cubre las demás pestañas
// y dispositivos sin exponer acceso directo del navegador a Supabase.
const LIVE_PUBLIC_CATALOG_SYNC_MS = 30_000
// Varios cambios seguidos (guardar un evento toca varias filas) se leen juntos.
const CATALOG_NOTICE_DEBOUNCE_MS = 400
// Un guardado propio dispara varios avisos `catalog-changed` (cada RPC del
// upsert toca `events`). La respuesta del guardado ya trae la lista completa:
// mientras dura y unos segundos después, el aviso no vuelve a pedirla.
const LOCAL_EVENTS_WRITE_ECHO_MS = 3_000

function missingDocumentsMessage(missing, purpose) {
  const labels = missing.map((kind) => ATHLETE_DOCUMENT_KIND_LABELS[kind] ?? kind)
  const list =
    labels.length <= 1
      ? (labels[0] ?? 'el DNI frente y dorso')
      : labels.length === 2
        ? `${labels[0]} y ${labels[1]}`
        : `${labels.slice(0, -1).join(', ')} y ${labels.at(-1)}`
  if (purpose === 'membership') return `Subí ${list} antes de pagar la afiliación.`
  if (purpose === 'combo') return `Subí ${list} antes de pagar.`
  return `Subí ${list} antes de inscribirte.`
}

/**
 * Precio de inscripción de UN evento. `admin.pricing.write` está reservado a Super Admin
 * y Administrador y no se delega; un organizador (cuenta por evento) lo programa para SU
 * evento con `admin.events.write`, y el servidor verifica que el evento sea suyo.
 */
function canWriteEventPrice(session) {
  return (
    hasPermission(session, 'admin.pricing.write') ||
    (isEventScopedSession(session) && hasPermission(session, 'admin.events.write'))
  )
}

/** Quién es la sesión, para saber si cambió la cuenta (no solo un dato suyo). */
function sessionIdentity(session) {
  return session ? String(session.id ?? session.email ?? session.athleteId ?? '') : ''
}

export function useAppData() {
  const oauth = usePluOAuth()
  const storedData = useMemo(() => readStorage(), [])
  const [session, setSessionState] = useState(null)
  // Restauración de sesión en vuelo (cookie httpOnly: no se puede saber de
  // forma síncrona si el visitante tiene sesión). En demo no hay probe.
  const [sessionPending, setSessionPending] = useState(() => !env.demoMode)
  // La primera lectura del catálogo público ya respondió (bien o mal): recién
  // ahí un slug que no aparece es "no existe" y no "todavía no llegó".
  const [publicCatalogSettled, setPublicCatalogSettled] = useState(() => env.demoMode)
  const sessionRef = useRef(null)
  // Cada logout (o descarte de sesión inválida) sube el epoch. Una
  // restauración que arrancó antes no puede volver a pintar al usuario.
  const logoutEpochRef = useRef(0)
  const logoutInFlightRef = useRef(false)
  // Cada setSession cuenta. El probe en vuelo no pisa un login o logout
  // que ocurrió mientras las cookies se estaban leyendo.
  const sessionWriteRef = useRef(0)
  const setSession = useCallback((next) => {
    sessionWriteRef.current += 1
    // Otra cuenta (o ninguna): las lecturas del panel en caché no le pasan.
    if (typeof next !== 'function' && sessionIdentity(next) !== sessionIdentity(sessionRef.current)) {
      clearResources(ADMIN_RESOURCE_PREFIX)
    }
    sessionRef.current = next
    // La cola de ingresos sin señal sabe quién está (H9): cada ingreso sale
    // con la sesión de quien lo registró. Un updater no cambia la cuenta.
    if (typeof next !== 'function') {
      setOfflineCheckinOwner(next)
      // El puesto de Seguridad tiene que poder reabrir sin señal (ver
      // stationSessionSnapshot.js): se recuerda la cuenta confirmada.
      rememberStationSession(next)
    }
    setSessionState(next)
  }, [])
  const getSession = useCallback(() => sessionRef.current, [])
  // Atletas/membresías/inscripciones/pagos viven en Supabase (ver
  // athleteApi.js) -- estos arrays son un cache de lo último fetcheado.
  // Arrancan con el seed de demo porque las 4 cuentas de acceso rápido de
  // la pantalla de login nunca pasan por el backend real (ver
  // demoAthleteSeed.js); una sesión real los reemplaza por datos remotos
  // en el efecto de refreshAthleteData de más abajo.
  const [athletes, setAthletes] = useState(() => (env.demoMode ? demoAthletes : []))
  const [memberships, setMemberships] = useState(() => (env.demoMode ? demoMemberships : []))
  const [registrations, setRegistrations] = useState(() => (env.demoMode ? demoRegistrations : []))
  const [payments, setPayments] = useState(() => (env.demoMode ? demoPayments : []))
  const [athleteDataLoading, setAthleteDataLoading] = useState(false)
  const [athleteDataRefreshing, setAthleteDataRefreshing] = useState(false)
  const [athleteDataSyncedAt, setAthleteDataSyncedAt] = useState(null)
  const [athleteDataError, setAthleteDataError] = useState(null)
  // Totales reales por segmento y agregados del dashboard contados en la
  // base: el snapshot operativo viene acotado por ventana, así que contar el
  // array que viajó deja de ser el total pasado el recorte. El dashboard lee
  // de acá; los arrays siguen alimentando las tablas y las acciones.
  const [athleteDataTotals, setAthleteDataTotals] = useState(null)
  const [adminDataSummary, setAdminDataSummary] = useState(null)
  // Las entradas viven en Postgres. Este array es cache de lo último que se
  // creó o consultó. Si hay una orden en curso, se rehidrata desde
  // sessionStorage para que un reload no deje la confirmación sin QR.
  const storedOrder = storedData?.createdOrder ?? null
  const [tickets, setTickets] = useState(() =>
    Array.isArray(storedOrder?.tickets) ? storedOrder.tickets : [],
  )
  const [pendingTicketOrders, setPendingTicketOrders] = useState([])
  const [pendingTicketOrdersLoading, setPendingTicketOrdersLoading] = useState(false)
  const [pendingTicketOrdersError, setPendingTicketOrdersError] = useState(null)
  const [createdOrder, setCreatedOrder] = useState(() => storedOrder)
  const [adminEvents, setAdminEvents, adminEventsRef] = useLiveState(() =>
    getInitialAdminEvents(storedData?.adminEvents, { allowStoredEvents: env.demoMode }),
  )
  const [adminEventsLoading, setAdminEventsLoading] = useState(false)
  const [adminEventsError, setAdminEventsError] = useState(null)
  const [pricingConfiguration, setPricingConfiguration] = useState(() => {
    const pricingAvailability = getFeatureAvailability(FEATURE_KEYS.pricingWrites)
    return {
      plans: [],
      events: [],
      availability: {
        editable: pricingAvailability.enabled,
        reason: pricingAvailability.reason,
      },
    }
  })
  const [pricingLoading, setPricingLoading] = useState(false)
  const [pricingError, setPricingError] = useState(null)
  const [registrationAccessConfiguration, setRegistrationAccessConfiguration] = useState({
    membershipGate: null,
    eventGates: [],
  })
  const [registrationAccessLoading, setRegistrationAccessLoading] = useState(false)
  const [registrationAccessError, setRegistrationAccessError] = useState(null)
  const [dismissedQueueItems, setDismissedQueueItems] = useState([])
  const [dismissedQueueItemsLoading, setDismissedQueueItemsLoading] = useState(false)
  const [checkoutAvailability, setCheckoutAvailability] = useState(
    DEFAULT_PUBLIC_CHECKOUT_AVAILABILITY,
  )
  const [billingSubscriptions, setBillingSubscriptions] = useState([])
  const [billingSubscriptionsLoading, setBillingSubscriptionsLoading] = useState(false)
  const [billingSubscriptionsError, setBillingSubscriptionsError] = useState(null)
  const [users, setUsers] = useState(() => getInitialUsers(storedData?.users))
  const [accessRoles, setAccessRoles] = useState(() =>
    ACCESS_ROLE_TEMPLATES.map((role) => ({
      id: role.key,
      ...role,
      permissions: getDefaultPermissionsForRole(role.key),
      canAssign: role.assignableByAdmin,
      userCount: 0,
    })),
  )
  const [roleActivity, setRoleActivity] = useState([])
  const [permissionCatalog, setPermissionCatalog] = useState(PERMISSION_CATALOG)
  const [form, setForm] = useState(DEFAULT_FORM)
  const [filters, setFilters] = useState({
    status: 'all',
    event: 'all',
    affiliationStatus: 'all',
    gym: 'all',
    division: 'all',
    query: '',
    createdAtRange: { from: '', to: '' },
  })
  const membershipAttemptRef = useRef(null)
  const registrationAttemptRef = useRef(null)
  const ticketAttemptRef = useRef(null)
  const manualSaleAttemptRef = useRef(null)
  const liveRefreshInFlightRef = useRef(false)
  // Clave del tópico en vivo de la cuenta, atada al atleta que la recibió:
  // si cambia la sesión, la clave anterior no se usa ni un render.
  const [athleteLiveSync, setAthleteLiveSync] = useState(null)
  const athleteDataLoadedRef = useRef(false)
  // Huellas del último payload aplicado de cada poll: sin esto, cada ciclo
  // pisaba el estado con un array idéntico pero de identidad nueva, y la app
  // entera se re-renderizaba cada 60-120 s aunque nada hubiera cambiado.
  const publicCatalogFingerprintRef = useRef(null)
  const adminEventsFingerprintRef = useRef(null)
  const staffUsersFingerprintRef = useRef(null)
  const accessRolesFingerprintRef = useRef(null)
  // Última escritura efectiva del persist: evita serializar y escribir el
  // mismo payload en localStorage en cada ciclo de polling.
  const lastPersistedPayloadRef = useRef(null)
  // Anti-rebote del manejo de 401 y del re-probe de sesión al recuperar foco.
  const authExpiredHandledAtRef = useRef(0)
  const sessionReprobeAtRef = useRef(0)
  // ETags del último snapshot 200: el poll manda If-None-Match y en 304
  // retiene el estado local (cero bytes de body, menos egress a Supabase).
  const adminSnapshotEtagRef = useRef(null)
  const athleteSnapshotEtagRef = useRef(null)
  // Búsqueda activa del padrón, leída al momento de armar cada request: el
  // poll de 120 s y las invalidaciones tienen que respetarla para no reponer
  // la ventana completa encima de un resultado acotado.
  const adminSearchRef = useRef('')
  adminSearchRef.current = filters.query.trim()
  // Última búsqueda que viajó al servidor: evita refetchear en el mount y
  // cuando el efecto de debounce se re-arma sin cambios reales.
  const lastAdminSearchRef = useRef('')

  useEffect(() => {
    const onPaymentUpdated = (event) => {
      const status = String(event?.detail?.status ?? '')
      if (status === 'approved' || status === 'aprobado') {
        membershipAttemptRef.current = null
        registrationAttemptRef.current = null
      }
    }
    window.addEventListener('plu:payment-updated', onPaymentUpdated)
    return () => window.removeEventListener('plu:payment-updated', onPaymentUpdated)
  }, [])

  const role = session?.role || null

  // athletes/memberships/registrations/payments ya no se persisten acá --
  // viven en Supabase (athleteApi.js); las cuentas de demo (que sí siguen
  // siendo locales) tampoco necesitan persistirse entre recargas.
  useEffect(() => {
    const payload = JSON.stringify({
      createdOrder,
      // En modo real se elimina también cualquier snapshot legacy que haya
      // quedado en el navegador: el próximo arranque nace del catálogo vigente.
      ...(env.demoMode ? { adminEvents } : {}),
      users,
    })
    // El efecto corre en cada ciclo de polling aunque no persista nada de eso
    // en modo real: serializar y escribir lo mismo cada 60 s sólo compra
    // re-renders y desgaste de localStorage.
    if (lastPersistedPayloadRef.current === payload) return
    lastPersistedPayloadRef.current = payload
    writeStorage({
      createdOrder,
      ...(env.demoMode ? { adminEvents } : {}),
      users,
    })
  }, [createdOrder, adminEvents, users])

  // Cambia con cada escritura de `adminEvents` (acción del panel, poll del
  // panel o del catálogo). Una respuesta del catálogo público pedida antes de
  // un cambio y recibida después es vieja: aplicarla pisaría, por ejemplo, el
  // "cerrado" que el staff acaba de guardar con el "abierto" de antes.
  const eventsEpochRef = useRef(0)
  const publicCatalogRefreshRef = useRef(null)
  // Escrituras de eventos de esta pestaña: en curso y cuándo terminó la última.
  const localEventsWriteRef = useRef({ pending: 0, finishedAt: 0 })
  useEffect(() => {
    eventsEpochRef.current += 1
  }, [adminEvents])

  useEffect(() => {
    let active = true
    let timerId = null
    let refreshInFlight = null
    let rerunRequested = false

    // El timer, el foco de la pestaña y la carga inicial pueden coincidir.
    // Una sola petición alcanza: las tres fuentes necesitan el mismo catálogo.
    // `fresh` es para un aviso en vivo: la que está en vuelo se pidió antes del
    // cambio, así que al terminar se vuelve a pedir una vez.
    const refreshPublicCatalog = (retriesLeft = 1, { fresh = false } = {}) => {
      if (refreshInFlight) {
        if (fresh) rerunRequested = true
        return refreshInFlight
      }
      // Con permiso de lectura, la lista es la del panel (incluye lo no
      // publicado y su estado guardado): el catálogo público, que es un
      // subconjunto, no puede reemplazarla. Se decide antes de pedirlo: antes
      // el staff bajaba el catálogo cada 30 s (y al volver a la pestaña) para
      // descartarlo al llegar.
      // Un organizador NO tiene la lista del panel completa (solo sus eventos): para él el
      // catálogo público sigue siendo la fuente de las páginas públicas.
      const staff = sessionRef.current
      if (
        staff &&
        !isDemoSession(staff) &&
        !isEventScopedSession(staff) &&
        hasPermission(staff, 'admin.events.read')
      ) {
        if (active) setPublicCatalogSettled(true)
        return Promise.resolve()
      }
      const epoch = eventsEpochRef.current
      // Por la caché de la visita: la página de Eventos lee esta misma respuesta
      // y no repite el pedido al entrar.
      const request = fetchResource(
        PUBLIC_RESOURCE_KEYS.eventsCatalog,
        fresh ? () => fetchPublishedEvents({ fresh: true }) : fetchPublishedEvents,
        { force: true },
      )
        .then((remoteEvents) => {
          if (!active) return
          if (eventsEpochRef.current !== epoch) {
            // Respuesta vieja: se descarta y se pide de nuevo una vez.
            if (retriesLeft > 0) {
              refreshInFlight = null
              void refreshPublicCatalog(retriesLeft - 1, { fresh })
            }
            return
          }
          // Catálogo público sin cambios: conservar el estado actual evita
          // que cada tick de 60 s re-renderice toda la app (incluye a los
          // visitantes anónimos de la home) por un array con nueva identidad.
          const fingerprint = JSON.stringify(remoteEvents)
          if (publicCatalogFingerprintRef.current === fingerprint) return
          publicCatalogFingerprintRef.current = fingerprint
          setAdminEvents((current) => {
            const bySlug = new Map(current.map((event) => [event.slug, event]))
            return remoteEvents.map((event) => ({
              ...bySlug.get(event.slug),
              ...event,
              // Fecha del panel (`registration_opens_at`): nunca conservar seed local.
              registrationOpensAt: event.registrationOpensAt ?? null,
            }))
          })
        })
        .catch((error) => console.warn('No se pudieron cargar los eventos publicados.', error))
        .finally(() => {
          if (active) setPublicCatalogSettled(true)
          // Solo se libera si nadie la reemplazó (el reintento de arriba).
          if (refreshInFlight === request) refreshInFlight = null
          if (rerunRequested && refreshInFlight == null) {
            rerunRequested = false
            // Lo pidió un aviso en vivo: tampoco sirve la copia del CDN.
            void refreshPublicCatalog(1, { fresh: true })
          }
        })
      refreshInFlight = request
      return request
    }

    const start = () => {
      if (timerId != null) return
      timerId = window.setInterval(() => {
        void refreshPublicCatalog()
      }, LIVE_PUBLIC_CATALOG_SYNC_MS)
    }
    const stop = () => {
      if (timerId == null) return
      window.clearInterval(timerId)
      timerId = null
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void refreshPublicCatalog()
        start()
        return
      }
      stop()
    }

    publicCatalogRefreshRef.current = () => refreshPublicCatalog(1, { fresh: true })
    void refreshPublicCatalog()
    if (document.visibilityState === 'visible') start()
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      active = false
      publicCatalogRefreshRef.current = null
      stop()
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [setAdminEvents])

  // Pública y sin sesión: la lee cualquier visitante para saber si el checkout
  // de afiliación/inscripción/entradas está habilitado antes de tocar un botón.
  const refreshCheckoutAvailability = useCallback(async () => {
    try {
      const availability = await fetchPublicCheckoutAvailability()
      setCheckoutAvailability(availability)
      return availability
    } catch (error) {
      console.warn('No se pudo cargar la disponibilidad de checkout.', error)
      return null
    }
  }, [])

  useEffect(() => {
    void refreshCheckoutAvailability()
  }, [refreshCheckoutAvailability])

  const refreshAdminEvents = useCallback(async ({ silent = false } = {}) => {
    const currentSession = sessionRef.current
    if (
      !currentSession ||
      isDemoSession(currentSession) ||
      !hasPermission(currentSession, 'admin.events.read')
    ) {
      return null
    }

    if (!silent) {
      setAdminEventsLoading(true)
      setAdminEventsError(null)
    }
    try {
      const remoteEvents = await fetchAdminEvents()
      // Huella del último catálogo administrativo aplicado: el poll del panel
      // no debe re-renderizar todo porque sí cuando el catálogo no cambió.
      const fingerprint = JSON.stringify(remoteEvents)
      if (adminEventsFingerprintRef.current !== fingerprint) {
        adminEventsFingerprintRef.current = fingerprint
        setAdminEvents(remoteEvents)
      }
      setAdminEventsError(null)
      return remoteEvents
    } catch (error) {
      if (!silent) {
        setAdminEventsError(error?.message ?? 'No se pudieron cargar los eventos.')
      }
      console.warn('No se pudieron cargar los eventos del panel.', error)
      return null
    } finally {
      if (!silent) setAdminEventsLoading(false)
    }
  }, [setAdminEvents])

  // Aviso en vivo: cuando el staff cambia un evento o un interruptor operativo,
  // la base emite `catalog-changed` en el tópico `public-catalog` (sin datos) y
  // acá se relee todo al instante, en vez de esperar el sondeo de 30 s. Si
  // Realtime no conecta, el sondeo sigue cubriendo.
  useEffect(() => {
    if (!isSupabaseConfigured) return undefined

    let disposed = false
    let client = null
    let channel = null
    let timerId = null

    const onCatalogChanged = () => {
      if (timerId != null) return
      timerId = window.setTimeout(() => {
        timerId = null
        void publicCatalogRefreshRef.current?.()
        void refreshCheckoutAvailability()
        // La disponibilidad de entradas cachea el interruptor del evento.
        // Sin esto, apagar la venta en el panel deja la página abierta hasta
        // que vence el TTL.
        invalidateEventLiveData()
        const write = localEventsWriteRef.current
        const ownEcho =
          write.pending > 0 || Date.now() - write.finishedAt < LOCAL_EVENTS_WRITE_ECHO_MS
        if (!ownEcho) void refreshAdminEvents({ silent: true })
      }, CATALOG_NOTICE_DEBOUNCE_MS)
    }

    void getSupabaseClient({ whenIdle: true })
      .then((supabase) => {
        if (disposed || !supabase) return
        client = supabase
        channel = supabase
          .channel('public-catalog', { config: { broadcast: { self: false } } })
          .on('broadcast', { event: 'catalog-changed' }, onCatalogChanged)
          .subscribe()
      })
      .catch(() => {
        // El sondeo sigue siendo el respaldo si Realtime no puede conectar.
      })

    return () => {
      disposed = true
      if (timerId != null) window.clearTimeout(timerId)
      if (client && channel) void client.removeChannel(channel)
    }
  }, [refreshCheckoutAvailability, refreshAdminEvents])

  const refreshDismissedQueueItems = useCallback(async () => {
    const currentSession = sessionRef.current
    if (
      !currentSession ||
      isDemoSession(currentSession) ||
      !hasPermission(currentSession, 'admin.dashboard.read')
    ) {
      return null
    }

    setDismissedQueueItemsLoading(true)
    try {
      const dismissals = await fetchDismissedQueueItems()
      setDismissedQueueItems(dismissals)
      return dismissals
    } catch (error) {
      console.warn('No se pudieron cargar los descartes de la cola de trabajo.', error)
      return null
    } finally {
      setDismissedQueueItemsLoading(false)
    }
  }, [])

  const refreshAthleteData = useCallback(
    async ({ silent = false, onlyAdminData = false } = {}) => {
      if (!session || isDemoSession(session)) return

      if (session.role === 'athlete_plu') {
        try {
          const snapshot = await fetchAthleteSnapshot({
            etag: silent ? athleteSnapshotEtagRef.current : null,
          })
          if (snapshot.notModified) {
            if (snapshot.etag) athleteSnapshotEtagRef.current = snapshot.etag
            return
          }
          if (snapshot.etag) athleteSnapshotEtagRef.current = snapshot.etag
          setAthleteLiveSync((current) => {
            const key = snapshot.liveSyncKey ?? null
            return current?.athleteId === session.athleteId && current?.key === key
              ? current
              : { athleteId: session.athleteId, key }
          })
          setAthletes((current) =>
            preserveAthletePhotoUrls(current, snapshot.athlete ? [snapshot.athlete] : []),
          )
          setMemberships(snapshot.memberships)
          setRegistrations(snapshot.registrations)
          setPayments(snapshot.payments)
          // El snapshot es la fuente autoritativa del estado de la orden y ya
          // viajó: sin esto la confirmación de afiliación seguía anunciando
          // "pendiente de pago" después de que Mercado Pago acreditara.
          setCreatedOrder((current) => reconcileCreatedOrder(current, snapshot.payments))
        } catch (error) {
          console.error('refreshAthleteData:', error)
        }
        return
      }

      const tasks = []
      // Un organizador tiene `registrations.read` y `payments.read`, pero este listado trae
      // los atletas y pagos de TODOS los eventos y el servidor se lo niega: no se pide (los
      // cobros de su evento salen de `GET /api/events/:slug/payments`).
      const canReadAthleteData =
        !isEventScopedSession(session) &&
        hasAnyPermission(session, [
          'admin.athletes.read',
          'admin.memberships.read',
          'admin.registrations.read',
          'admin.payments.read',
        ])

      if (canReadAthleteData) {
        // Loader bloqueante solo en la primera carga: las sincronizaciones
        // periódicas (polling de 15s) actualizan en background sin descartar
        // la pantalla que el staff ya está viendo. El aviso de "sincronizando"
        // es diferido: refetch rápidos no lo muestran.
        const isInitialLoad = !athleteDataLoadedRef.current
        // Término con el que sale esta lectura: la respuesta sólo se aplica
        // si nadie buscó otra cosa mientras tanto (ver el then).
        const requestSearch = adminSearchRef.current
        let hintTimerId = null
        if (isInitialLoad) {
          setAthleteDataLoading(true)
          setAthleteDataError(null)
        } else {
          hintTimerId = window.setTimeout(
            () => setAthleteDataRefreshing(true),
            LIVE_REFRESH_HINT_DELAY_MS,
          )
        }
        tasks.push(
          fetchAdminAthleteData({
            photos: isInitialLoad,
            etag: silent && !isInitialLoad ? adminSnapshotEtagRef.current : null,
            // La búsqueda viaja en cada lectura —poll incluido— para que el
            // snapshot en pantalla siga siendo el resultado acotado y no la
            // ventana completa pisándolo a mitad de búsqueda.
            q: adminSearchRef.current || undefined,
          })
            .then((data) => {
              // Si la búsqueda cambió mientras esta respuesta viajaba, ya es
              // historia: la lectura que viene con el término nuevo la pisa.
              // Aplicarla igual mostraría la ventana anterior sobre la
              // búsqueda actual (y su ETag, que dejaría ciega a la siguiente).
              if (adminSearchRef.current !== requestSearch) return
              if (data.notModified) {
                if (data.etag) adminSnapshotEtagRef.current = data.etag
                setAthleteDataSyncedAt(Date.now())
                return
              }
              if (data.etag) adminSnapshotEtagRef.current = data.etag
              athleteDataLoadedRef.current = true
              lastAdminSearchRef.current = adminSearchRef.current
              setAthleteDataSyncedAt(Date.now())
              setAthleteDataTotals(data.totals ?? null)
              setAdminDataSummary(data.summary ?? null)
              setAthletes((current) => {
                const merged = preserveAthletePhotoUrls(current, data.athletes)
                const missing = missingAthletePhotoPaths(merged)
                if (missing.length) {
                  void fetchAdminPhotoUrls(missing).then((urls) => {
                    setAthletes((latest) => applyAthletePhotoUrls(latest, urls))
                  })
                }
                return merged
              })
              setMemberships(data.memberships)
              setRegistrations(data.registrations)
              setPayments(data.payments)
              setAthleteDataError(null)
            })
            .catch((error) => {
              // En background un fallo puntual no debe reemplazar la pantalla
              // por un error: se retiene el último snapshot válido.
              if (isInitialLoad) {
                setAthleteDataError(
                  error?.message ?? 'No se pudieron cargar atletas, afiliaciones e inscripciones.',
                )
              }
              console.error('refreshAthleteData:', error)
            })
            .finally(() => {
              if (hintTimerId != null) window.clearTimeout(hintTimerId)
              if (isInitialLoad) setAthleteDataLoading(false)
              setAthleteDataRefreshing(false)
            }),
        )
      } else {
        setAthleteDataLoading(false)
        setAthleteDataError(null)
        setAthletes([])
        setMemberships([])
        setRegistrations([])
        setPayments([])
      }

      // La búsqueda del padrón sólo refresca su propio snapshot: releer
      // eventos, staff y cola de trabajo en cada tipeo era trabajo que ninguna
      // pantalla pedía.
      if (onlyAdminData) {
        await Promise.all(tasks)
        return
      }

      if (hasPermission(session, 'admin.events.read')) {
        tasks.push(refreshAdminEvents({ silent }))
      }

      if (hasPermission(session, 'admin.dashboard.read')) {
        tasks.push(refreshDismissedQueueItems())
      }

      if (hasPermission(session, 'admin.users.read')) {
        tasks.push(
          listStaffUsersRequest()
            .then(({ users: staffUsers }) => {
              const fingerprint = JSON.stringify(staffUsers)
              if (staffUsersFingerprintRef.current !== fingerprint) {
                staffUsersFingerprintRef.current = fingerprint
                setUsers(staffUsers)
              }
            })
            .catch((error) => {
              if (!(error instanceof ApiError && error.status === 403)) {
                console.warn('No se pudo cargar el listado de staff.', error)
              }
            }),
        )
      }

      if (hasPermission(session, 'admin.roles.read')) {
        tasks.push(
          listAccessRolesRequest()
            .then(({ activity = [], permissions, roles: remoteRoles }) => {
              const fingerprint = JSON.stringify({ activity, permissions, roles: remoteRoles })
              if (accessRolesFingerprintRef.current !== fingerprint) {
                accessRolesFingerprintRef.current = fingerprint
                setAccessRoles(remoteRoles)
                setRoleActivity(activity)
                setPermissionCatalog(permissions)
              }
            })
            .catch((error) => {
              if (!(error instanceof ApiError && error.status === 403)) {
                console.warn('No se pudo cargar la matriz de roles.', error)
              }
            }),
        )
      }

      await Promise.all(tasks)
    },
    [refreshAdminEvents, refreshDismissedQueueItems, session],
  )

  useEffect(() => {
    refreshAthleteData()
  }, [refreshAthleteData])

  // La búsqueda del padrón viaja al servidor: el snapshot está acotado por
  // ventana, así que el filtro del navegador sólo encontraba a quien ya
  // hubiera entrado en ella. Debounce para no convertir cada tecla en una
  // lectura; `lastAdminSearchRef` evita el refetch en el mount y en los
  // re-armados del efecto sin cambio real.
  useEffect(() => {
    if (!session || isDemoSession(session) || session.role === 'athlete_plu') return undefined
    if (adminSearchRef.current === lastAdminSearchRef.current) return undefined
    const timerId = window.setTimeout(() => {
      void refreshAthleteData({ silent: true, onlyAdminData: true })
    }, 400)
    return () => window.clearTimeout(timerId)
  }, [filters.query, refreshAthleteData, session])

  // Aviso en vivo de la cuenta: la base emite `account-changed` cuando cambia
  // algo del atleta (afiliación, inscripción, cobro, ingreso por puerta, su
  // tanda). El mensaje no trae datos: se relee el snapshot propio con ETag, así
  // que un aviso sin cambios visibles cuesta un 304. Un aviso que llega con
  // una lectura en curso la repite al terminar: esa lectura pudo salir antes
  // del cambio.
  const liveRefreshAgainRef = useRef(false)
  const refreshAthleteLive = useCallback(() => {
    if (liveRefreshInFlightRef.current) {
      liveRefreshAgainRef.current = true
      return
    }
    liveRefreshInFlightRef.current = true
    void refreshAthleteData({ silent: true }).finally(() => {
      liveRefreshInFlightRef.current = false
      if (liveRefreshAgainRef.current) {
        liveRefreshAgainRef.current = false
        refreshAthleteLive()
      }
    })
  }, [refreshAthleteData])
  const athleteLiveTopic =
    session?.role === 'athlete_plu' &&
    !isDemoSession(session) &&
    athleteLiveSync?.key &&
    athleteLiveSync.athleteId === session.athleteId
      ? `account-sync:${athleteLiveSync.key}`
      : null
  // Volver a la pestaña ya relee en el sondeo de abajo: el tópico no repite.
  const { connected: athleteLiveConnected } = useBroadcastTopic(
    athleteLiveTopic,
    ACCOUNT_LIVE_EVENTS,
    refreshAthleteLive,
    { refreshOnVisible: false },
  )

  // Sincronización continua, pero consciente de visibilidad. Cubre los
  // webhooks y las acciones de staff que no disparan `plu:payment-updated` en
  // esta pestaña. Al recuperar foco se refresca enseguida; en background no
  // consume red ni deja timers compitiendo con el navegador.
  useEffect(() => {
    if (!session || isDemoSession(session)) return undefined

    const pollMs =
      session.role === 'athlete_plu'
        ? athleteLiveConnected
          ? LIVE_ATHLETE_PUSH_SYNC_MS
          : LIVE_ATHLETE_SYNC_MS
        : LIVE_STAFF_SYNC_MS
    let timerId = null

    const refresh = () => {
      if (liveRefreshInFlightRef.current) return
      liveRefreshInFlightRef.current = true
      void refreshAthleteData({ silent: true }).finally(() => {
        liveRefreshInFlightRef.current = false
      })
    }
    const start = () => {
      if (timerId != null) return
      timerId = window.setInterval(refresh, pollMs)
    }
    const stop = () => {
      if (timerId == null) return
      window.clearInterval(timerId)
      timerId = null
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh()
        start()
        return
      }
      stop()
    }

    if (document.visibilityState === 'visible') start()
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [athleteLiveConnected, refreshAthleteData, session])

  useEffect(() => {
    if (!session?.athleteId || session.role !== 'athlete_plu') return
    const athlete = athletes.find((item) => item.id === session.athleteId)
    const nextPhoto = athlete?.photoUrl ?? null
    if ((session.photoUrl ?? null) === nextPhoto) return
    setSession({ ...session, photoUrl: nextPhoto })
  }, [athletes, session, setSession])

  // `plu:email-verified` lo dispara EmailVerificationNotice al consumir el
  // deep link del mail. Sin esto el cache local seguía con emailVerifiedAt en
  // null y el aviso de "confirmá tu correo" quedaba pegado hasta recargar,
  // aunque el gate del servidor ya estuviera abierto.
  useEffect(() => {
    const refreshFromServer = (event) => {
      if (event.type === 'plu:payment-updated') {
        setCreatedOrder((current) => {
          const updated = applyPaymentUpdate(current, [], event.detail)
          return updated.createdOrder
        })
        setTickets((current) => applyPaymentUpdate(null, current, event.detail).tickets)
        // El pago puede haber pasado a aprobado o rechazado: el detalle no
        // trae el evento, así que se vencen las dos caches públicas y el
        // próximo lector vuelve a preguntarle al servidor.
        invalidateEventLiveData()
        publishAthleteSnapshotInvalidation()
      }
      void refreshAthleteData({ silent: true })
    }
    window.addEventListener('plu:payment-updated', refreshFromServer)
    window.addEventListener('plu:email-verified', refreshFromServer)
    // El atleta regeneró su QR: el viejo ya no abre nada, así que la card y
    // Mi QR tienen que releer el snapshot ya, no en el próximo sondeo.
    window.addEventListener('plu:credential-rotated', refreshFromServer)
    return () => {
      window.removeEventListener('plu:payment-updated', refreshFromServer)
      window.removeEventListener('plu:email-verified', refreshFromServer)
      window.removeEventListener('plu:credential-rotated', refreshFromServer)
    }
  }, [refreshAthleteData])

  // Una pestaña hermana puede haber creado una orden o el staff pudo cambiar
  // un derecho desde este mismo navegador. La señal es opaca: cada sesión
  // relee únicamente su propio snapshot o los datos autorizados del panel.
  useEffect(
    () =>
      subscribeLiveSync((message) => {
        if (message.type === 'athlete-snapshot-invalidated') {
          void refreshAthleteData({ silent: true })
        }
      }),
    [refreshAthleteData],
  )

  useEffect(() => {
    if (env.demoMode) return undefined

    let active = true
    const epochAtStart = logoutEpochRef.current
    const writeAtStart = sessionWriteRef.current
    const startedDuringLogout = logoutInFlightRef.current

    function superseded() {
      return (
        !active ||
        startedDuringLogout ||
        logoutEpochRef.current !== epochAtStart ||
        sessionWriteRef.current !== writeAtStart
      )
    }

    function isProbeUncertain(error) {
      if (!error) return false
      return !error.status || error.status === 0 || error.status !== 401
    }

    // El servidor no pudo contestar (sin red, 5xx) y la pestaña es el puesto
    // de Seguridad: se abre con la cuenta que el servidor confirmó la última
    // vez, para que la lista y la cola del teléfono sigan a mano. El primer
    // pedido con señal la vuelve a juzgar (401 = sesión vencida).
    function restoreStationWithoutServer() {
      if (superseded() || sessionRef.current) return
      const route = matchSecurityGateRoute()
      const snapshot = route ? readStationSessionSnapshot(route.eventSlug) : null
      if (snapshot) setSession(snapshot)
    }

    function isConfirmedAbsent(user, error) {
      if (user) return false
      if (!error) return true
      return error.status === 401
    }

    function dropStaleSession() {
      if (superseded() || !sessionRef.current) return
      setSession(null)
    }

    async function applyAthleteSession(athleteSession, { staffAvailable = false } = {}) {
      if (superseded()) return
      setSession({
        ...athleteSession.user,
        staffAvailable: Boolean(athleteSession.user.staffAvailable || staffAvailable),
      })
      setAthletes(athleteSession.athlete ? [athleteSession.athlete] : [])
      setMemberships(athleteSession.memberships)
      setRegistrations(athleteSession.registrations)
      setPayments(athleteSession.payments)
    }

    async function restoreSession() {
      // Staff y atleta pueden coexistir (puente). Se leen en paralelo y
      // `resolveRestoredSession` decide modo perfil vs panel según el path.
      const pathView = matchPublicViewPath()
      const [staffOutcome, athleteOutcome] = await Promise.all([
        meRequest()
          .then((me) => ({ user: me?.user ?? null, error: null }))
          .catch((error) => ({ user: null, error })),
        fetchAthleteSession()
          .then((session) => ({ session, error: null }))
          .catch((error) => ({ session: null, error })),
      ])

      if (superseded()) return

      const staffError = staffOutcome.error
      if (staffError && (!staffError.status || staffError.status === 0)) {
        if (import.meta.env.DEV) {
          console.info(
            'Sesión no restaurada: API no disponible en',
            staffError?.message ?? staffError,
          )
        }
        restoreStationWithoutServer()
        return
      }
      if (staffError && staffError.status !== 401) {
        console.warn('No se pudo restaurar la sesion de staff.', staffError)
      }

      const athleteError = athleteOutcome.error
      if (athleteError && athleteError.status !== 401) {
        console.warn('No se pudo restaurar la sesion de atleta.', athleteError)
      }

      const staffUser = staffOutcome.user
      const athleteSession = athleteOutcome.session
      const { mode, session: restored } = resolveRestoredSession({
        staffUser,
        athleteUser: athleteSession?.user ?? null,
        pathView,
      })

      if (mode === 'athlete' && athleteSession?.user) {
        await applyAthleteSession(
          {
            ...athleteSession,
            user: restored,
          },
          { staffAvailable: Boolean(restored?.staffAvailable) },
        )
        return
      }

      if (mode === 'staff' && restored) {
        if (superseded()) return
        setSession(restored)
        return
      }

      // 5xx o red: la cookie puede seguir viva. No borrar la sesión en memoria.
      if (isProbeUncertain(staffError) || isProbeUncertain(athleteError)) {
        if (isProbeUncertain(staffError)) restoreStationWithoutServer()
        return
      }

      const bothCookiesGone =
        isConfirmedAbsent(staffUser, staffError) &&
        isConfirmedAbsent(athleteSession?.user, athleteError)

      if (!bothCookiesGone) return
      if (!oauth.configured || !oauth.isAuthenticated || oauth.isLoading) {
        dropStaleSession()
        return
      }

      try {
        const accessToken = await oauth.getAccessToken()
        if (superseded() || !accessToken) {
          dropStaleSession()
          return
        }

        const { user: oauthUser, supabaseAuth } = await oauthSessionRequest(accessToken)
        if (superseded()) return
        if (oauthUser?.role || oauthUser?.id) setSession(oauthUser)
        else dropStaleSession()
        await establishSupabaseSession(supabaseAuth)
      } catch (oauthError) {
        console.warn('No se pudo iniciar sesion con OAuth.', oauthError)
        dropStaleSession()
      }
    }

    restoreSession().finally(() => {
      // Si el SDK de Auth0 sigue inicializando, el efecto se re-ejecuta al
      // cambiar `oauth` y este finally vuelve a correr en ese momento.
      if (active && !(oauth.configured && oauth.isLoading)) setSessionPending(false)
    })

    return () => {
      active = false
    }
  }, [oauth, setSession])

  // Un 401 en un endpoint de sesión activa significa que la cookie murió a
  // mitad de camino (expiración, revocación desde otro dispositivo). Sin esto
  // los polls fallaban en silencio y la persona quedaba mirando datos
  // congelados hasta recargar: la UI nunca se enteraba de que ya no había
  // sesión.
  useEffect(() => {
    function onAuthExpired(event) {
      const path = String(event?.detail?.path ?? '')
      const currentSession = sessionRef.current
      if (!currentSession || isDemoSession(currentSession)) return

      const athleteScoped = path.startsWith('/api/athletes') || path.startsWith('/api/tickets')
      const isAthleteSession = currentSession.role === 'athlete_plu'

      // Con el puente staff→atleta conviven dos cookies: un 401 en superficie
      // de atleta sólo mata esa cookie, no el panel; y a la inversa, la caída
      // del panel puede dejar viva la de atleta, que acá se recupera sola.
      if (isAthleteSession && !athleteScoped) return
      if (!isAthleteSession && athleteScoped) return

      const now = Date.now()
      if (now - authExpiredHandledAtRef.current < 15_000) return
      authExpiredHandledAtRef.current = now

      if (isAthleteSession) {
        setSession(null)
        return
      }

      // Cookie de staff muerta: intentar caer a la de atleta antes de bajar la
      // sesión por completo.
      fetchAthleteSession()
        .then((athleteSession) => {
          if (sessionRef.current !== currentSession) return
          setSession(athleteSession?.user ?? null)
        })
        .catch(() => {
          if (sessionRef.current !== currentSession) return
          setSession(null)
        })
    }

    window.addEventListener('plu:auth-expired', onAuthExpired)
    return () => window.removeEventListener('plu:auth-expired', onAuthExpired)
  }, [setSession])

  // Recuperar sesión al volver a la pestaña: la cookie puede seguir viva
  // (atleta: 30 días) aunque el arranque de esta pestaña no la encontrara —
  // pestaña que durmió toda la noche, login hecho en otra ventana, o la
  // restauración inicial cayó con la API momentáneamente abajo. Con cooldown
  // para que el foco de un visitante anónimo no lo convierta en un poll.
  useEffect(() => {
    if (env.demoMode || sessionPending) return undefined

    function onVisible() {
      if (document.visibilityState !== 'visible') return
      if (sessionRef.current) return
      const now = Date.now()
      if (now - sessionReprobeAtRef.current < 5 * 60_000) return
      sessionReprobeAtRef.current = now
      const epoch = logoutEpochRef.current
      const write = sessionWriteRef.current

      meRequest()
        .then(({ user }) => {
          if (logoutEpochRef.current !== epoch || sessionWriteRef.current !== write) return
          if (user?.role || user?.id) {
            if (!sessionRef.current) setSession(user)
          }
        })
        .catch(() => {})
    }

    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [sessionPending, setSession])

  const dashboardOverview = useMemo(
    () =>
      buildDashboardOverview({
        athletes,
        memberships,
        registrations,
        payments,
        events: adminEvents,
        pendingTicketOrders,
        // Agregados contados en la base sobre la tabla entera: el snapshot
        // acotado no puede alimentar los números del dashboard, o deja de ser
        // total pasado el primer recorte sin que ninguna pantalla lo diga.
        serverSummary: adminDataSummary,
      }),
    [
      athletes,
      memberships,
      registrations,
      payments,
      adminEvents,
      pendingTicketOrders,
      adminDataSummary,
    ],
  )

  const dashboard = dashboardOverview.primary

  const athletesById = useMemo(
    () => new Map(athletes.map((athlete) => [athlete.id, athlete])),
    [athletes],
  )

  const enrichedRegistrations = useMemo(
    () =>
      registrations.map((registration) => ({
        ...registration,
        athlete: athletesById.get(registration.athleteId),
      })),
    [registrations, athletesById],
  )

  const enrichedMemberships = useMemo(
    () => enrichMemberships(memberships, athletesById),
    [memberships, athletesById],
  )

  const dismissedQueueItemKeys = useMemo(
    () => new Set(dismissedQueueItems.map((dismissal) => dismissal.itemKey)),
    [dismissedQueueItems],
  )

  const pendingActions = useMemo(
    () =>
      buildPendingActions({
        payments,
        athletes,
        memberships,
        registrations,
        pendingTicketOrders,
        events: adminEvents,
      }).filter((item) => !dismissedQueueItemKeys.has(item.id)),
    [
      payments,
      athletes,
      memberships,
      registrations,
      pendingTicketOrders,
      adminEvents,
      dismissedQueueItemKeys,
    ],
  )

  const adminNavBadges = useMemo(
    () =>
      getAdminNavBadges({
        payments,
        registrations,
        pendingTicketOrders,
        memberships,
        events: adminEvents,
      }),
    [payments, registrations, pendingTicketOrders, memberships, adminEvents],
  )

  // La actividad reciente y el timeline del atleta salen de `domain_audit_logs`
  // vía /api/audit (`AdminRecentActivity`, `AdminAthleteActivity`). Antes se
  // armaban acá sobre un array de localStorage: uno distinto por navegador y
  // sin relación con lo que había pasado de verdad en la base.
  const getAthleteDetail = useCallback(
    (athleteId) => {
      const athlete = athletes.find((item) => item.id === athleteId)
      if (!athlete) return null

      return {
        athlete,
        memberships: memberships.filter((item) => item.athleteId === athleteId),
        registrations: registrations.filter((item) => item.athleteId === athleteId),
        payments: payments.filter((item) => item.athleteId === athleteId),
      }
    },
    [athletes, memberships, registrations, payments],
  )

  // Se calcula siempre (no solo cuando el filtro activo es gate_pending):
  // RegistrationsSection también lo necesita, siempre, para el contador del
  // chip "pendiente en puerta" — antes lo recalculaba por su cuenta con el
  // mismo input, en un segundo O(registrations × memberships).
  const gatePendingIds = useMemo(
    () =>
      new Set(
        findGatePendingRegistrations(registrations, {
          memberships,
          events: adminEvents,
        }).map((item) => item.id),
      ),
    [registrations, memberships, adminEvents],
  )

  const filteredRegistrations = useMemo(() => {
    return enrichedRegistrations.filter((registration) => {
      // `registration.paymentStatus` ya trae el status del pago resuelto
      // (`mapAthleteData`), así que no hace falta resolver `payment` acá.
      const statusMatch = matchesRegistrationStatusFilter(
        registration,
        null,
        filters.status,
        gatePendingIds,
      )
      const eventMatch = matchesRegistrationEventFilter(
        registration,
        filters.event,
        adminEvents,
      )
      const affiliationMatch =
        !filters.affiliationStatus ||
        filters.affiliationStatus === 'all' ||
        registration.athlete?.status === filters.affiliationStatus
      const gymMatch =
        !filters.gym ||
        filters.gym === 'all' ||
        normalizeAdminFacetValue(registration.athlete?.gym) === filters.gym
      const divisionMatch = registrationMatchesDivision(registration, filters.division)
      const dateMatch = matchesDateRange(registration.createdAt, filters.createdAtRange)
      const query = filters.query.trim().toLowerCase()
      const queryMatch =
        !query ||
        registration.athlete?.fullName?.toLowerCase().includes(query) ||
        registration.athlete?.documentId?.toLowerCase().includes(query) ||
        registration.athlete?.email?.toLowerCase().includes(query) ||
        registration.athlete?.gym?.toLowerCase().includes(query) ||
        registration.event?.toLowerCase().includes(query) ||
        registration.category?.toLowerCase().includes(query) ||
        registration.division?.toLowerCase().includes(query) ||
        // La observación escrita por la organización también se busca: cuando
        // alguien reclama por "el pago de Gabriel Carrizo", el nombre que
        // resuelve el caso está en la observación y no en ningún otro campo de
        // la fila. Sin esto había que abrir inscripción por inscripción.
        registration.manualOverride?.reason?.toLowerCase().includes(query)
      return statusMatch && eventMatch && affiliationMatch && gymMatch && divisionMatch && dateMatch && queryMatch
    })
  }, [adminEvents, enrichedRegistrations, filters, gatePendingIds])

  const updateForm = useCallback((event) => {
    const { name, value } = event.target
    setForm((current) => ({ ...current, [name]: value }))
  }, [])

  const registerAthlete = useCallback(
    async (event) => {
      event.preventDefault()
      try {
        const { athlete, emailVerification } = await registerAthleteRequest(form)
        setAthletes([{ ...athlete, emailVerificationSent: emailVerification?.sent === true }])
        setMemberships([])
        setRegistrations([])
        setPayments([])
        const confirmation = {
          type: 'profile',
          athleteId: athlete.id,
          athleteName: athlete.fullName,
          status: 'registrado',
        }
        setCreatedOrder(confirmation)
        setForm({ ...DEFAULT_FORM })
        setSession({
          role: 'athlete_plu',
          athleteId: athlete.id,
          name: tidyPersonName(athlete.fullName),
          email: athlete.email,
        })
        markSignedIn(
          sessionDisplayName(
            { role: 'athlete_plu', name: tidyPersonName(athlete.fullName) },
            { short: true },
          ),
        )
        return { athlete, confirmation, emailVerification }
      } catch (error) {
        if (error instanceof ApiError) {
          return {
            error: error.message,
            code: error.body?.code ?? null,
            fields: error.body?.fields ?? null,
          }
        }
        throw error
      }
    },
    [form, setSession],
  )

  const startMembershipPayment = useCallback(
    async (
      paymentMethod = form.paymentMethod,
      planCode = 'plu-annual',
      discountCode = '',
      accessCode = '',
    ) => {
      const athlete = athletes.find((item) => item.id === session?.athleteId)
      if (!athlete) return { error: 'No se encontró el perfil del atleta.' }
      const membershipFile = membershipFileStatus(athlete)
      if (!membershipFile.complete) {
        return {
          error: 'Completá los datos de afiliación antes de pagar.',
          code: 'ATHLETE_MEMBERSHIP_DATA_INCOMPLETE',
          missing: membershipFile.missing,
        }
      }
      const documentsGate = documentPackGate(athlete, athlete.documents, { purpose: 'membership' })
      if (documentsGate.blocked) {
        return {
          error: missingDocumentsMessage(documentsGate.missing, 'membership'),
          code: 'ATHLETE_DOCUMENTS_INCOMPLETE',
          missing: documentsGate.missing,
        }
      }

      try {
        const normalizedMethod = paymentMethod === 'transferencia' ? 'manual_link' : paymentMethod
        const attemptFingerprint = `${athlete.id}:${planCode}:${normalizedMethod}:${discountCode}`
        if (membershipAttemptRef.current?.fingerprint !== attemptFingerprint) {
          membershipAttemptRef.current = {
            fingerprint: attemptFingerprint,
            idempotencyKey: crypto.randomUUID(),
          }
        }
        const { order, membership, plan } = await createMembershipOrderRequest(
          athlete.id,
          normalizedMethod,
          planCode,
          membershipAttemptRef.current.idempotencyKey,
          discountCode,
          accessCode,
        )
        const checkout =
          order.method === 'mercado_pago' && plan?.collectionMode !== 'recurring'
            ? await createPreferenceRequest({ paymentId: order.id })
            : null
        setMemberships((current) => [
          membership,
          ...current.filter(
            (item) => item.athleteId !== athlete.id || item.year !== membership.year,
          ),
        ])
        const payment = {
          id: order.id,
          athleteId: athlete.id,
          concept: plan?.name ?? 'Afiliación PLU',
          amount: order.amount,
          method: order.method,
          status: order.status,
          reference: order.reference,
          manualPaymentChannel: order.manualPaymentChannel,
          financingAllowed: order.financingAllowed === true,
          manualPaymentDeclaredAt: order.manualPaymentDeclaredAt ?? null,
          financedEntitlementsAt: order.financedEntitlementsAt ?? null,
          financedPaymentDueAt: order.financedPaymentDueAt ?? null,
          createdAt: order.createdAt,
        }
        setPayments((current) => [payment, ...current])
        const createdOrder = {
          type: 'membership',
          athleteName: athlete.fullName,
          athleteDocument: athlete.documentId,
          athleteId: athlete.id,
          payerEmail: athlete.email ?? session?.email ?? null,
          paymentId: order.id,
          paymentMethod: order.method,
          manualPaymentChannel: order.manualPaymentChannel,
          preferenceId: checkout?.preference?.id ?? null,
          initPoint: checkout?.preference?.initPoint ?? null,
          paymentMode: plan?.collectionMode === 'recurring' ? 'subscription' : 'payment',
          plan,
          ...payment,
        }
        setCreatedOrder(createdOrder)
        return { membership, payment, plan, createdOrder }
      } catch (error) {
        // El `code` viaja para que la pantalla que quedó bloqueada pueda
        // ofrecer la acción correcta (ej. reenviar el mail de verificación) en
        // vez de solo mostrar un texto.
        if (error instanceof ApiError) {
          const membershipPaymentInProgress =
            error.message?.includes('Ya existe un pago de afiliacion en curso') ?? false

          // La orden ya existe del lado del servidor: en vez de dejar a la
          // persona frente a un cartel sin salida, reabrimos ESA misma orden
          // si todavía la tenemos en memoria — mismo patrón que ya usa
          // `registerForCompetition` para el equivalente en inscripciones
          // (PLU08 más abajo en este archivo).
          if (membershipPaymentInProgress) {
            const pendingMembership = memberships
              .filter((item) => item.athleteId === athlete.id && item.status === 'pendiente_pago')
              .sort((a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0))[0]
            const payment = pendingMembership?.paymentOrderId
              ? payments.find(
                  (item) =>
                    item.id === pendingMembership.paymentOrderId &&
                    item.method === 'mercado_pago' &&
                    ['pendiente', 'validacion_manual'].includes(item.status),
                )
              : null

            if (payment) {
              try {
                const checkout = await createPreferenceRequest({ paymentId: payment.id })
                const createdOrder = {
                  type: 'membership',
                  athleteName: athlete.fullName,
                  athleteDocument: athlete.documentId,
                  athleteId: athlete.id,
                  payerEmail: athlete.email ?? session?.email ?? null,
                  paymentId: payment.id,
                  paymentMethod: payment.method,
                  preferenceId: checkout?.preference?.id ?? null,
                  paymentMode: 'payment',
                  ...payment,
                }
                setCreatedOrder(createdOrder)
                return { membership: pendingMembership, payment, createdOrder }
              } catch {
                // No se pudo recrear la preferencia: cae al mensaje de error
                // de siempre en vez de tirar una excepción distinta acá.
              }
            }
          }

          return {
            error: error.message,
            code: error.body?.code ?? null,
            // PLU13 se usa para varias reglas de integridad. Esta variante
            // puntual no se resuelve recreando la orden: hay que retomar el
            // checkout existente o esperar la validación de transferencia.
            resumeMembershipPayment: membershipPaymentInProgress,
          }
        }
        throw error
      }
    },
    [athletes, form, memberships, payments, session],
  )

  const submitMembership = useCallback(
    async (event, _selectedEvent, options = {}) => {
      event.preventDefault()
      return startMembershipPayment(
        options.paymentMethod ?? form.paymentMethod,
        'plu-annual',
        '',
        options.membershipAccessCode,
      )
    },
    [form.paymentMethod, startMembershipPayment],
  )

  const submitCompetition = useCallback(
    async (event, selectedEvent, options = {}) => {
      event.preventDefault()
      const athlete = athletes.find((item) => item.id === session?.athleteId)
      if (!athlete) return { error: 'No se encontró el perfil del atleta.' }
      if (options.purchaseType === 'combo') {
        const membershipFile = membershipFileStatus(athlete)
        if (!membershipFile.complete) {
          return {
            error: 'Completá los datos de afiliación antes de pagar.',
            code: 'ATHLETE_MEMBERSHIP_DATA_INCOMPLETE',
            missing: membershipFile.missing,
          }
        }
      }
      const documentsPurpose = options.purchaseType === 'combo' ? 'combo' : 'registration'
      const meet = options.event ?? selectedEvent
      const documentsGate = documentPackGate(athlete, athlete.documents, {
        purpose: documentsPurpose,
        requiresMembership: meet?.requiresMembership === true || meet?.requires_membership === true,
      })
      if (documentsGate.blocked) {
        return {
          error: missingDocumentsMessage(documentsGate.missing, documentsPurpose),
          code: 'ATHLETE_DOCUMENTS_INCOMPLETE',
          missing: documentsGate.missing,
        }
      }

      try {
        const purchaseType = options.purchaseType === 'combo' ? 'combo' : 'registration'
        const paymentMethod = options.paymentMethod ?? form.paymentMethod
        // La ficha de oferta exclusiva cobra desde Mi cuenta, donde el
        // formulario del checkout no existe: manda sus propios datos de
        // inscripción. Sin override, sigue mandando el formulario global.
        // La ficha de oferta trae su propia selección: no hereda segunda división
        // ni modalidad del formulario global, que puede tener valores de otro intento.
        const selection = selectionFromForm({
          division: options.competition?.division ?? form.division,
          secondaryDivision: options.competition
            ? options.competition.secondaryDivision
            : form.secondaryDivision,
          // Una ficha de oferta sin modalidades propias compite Full Power.
          modalities: options.competition ? options.competition.modalities : form.modalities,
        })
        const competition = {
          division: selection.division,
          secondaryDivision: selection.secondaryDivision,
          modalities: selection.modalities,
          category: options.competition?.category ?? form.category,
          // Lo que marcó el checkout (`options.categories`) o la categoría sola.
          // `form.categories` no: fuera de Submission queda en su default y
          // mandaba "Raw" aunque se hubiera elegido otra.
          categories: options.competition
            ? (options.competition.categories ?? [options.competition.category])
            : (options.categories ?? [form.category]),
          declaredWeightClass:
            options.competition?.declaredWeightClass ?? form.declaredWeightClass ?? '',
          firstMeet: options.competition?.firstMeet ?? form.firstMeet === true,
          competitionBestTotalKg:
            options.competition?.competitionBestTotalKg ?? form.competitionBestTotalKg ?? '',
          trainingBestTotalKg:
            options.competition?.trainingBestTotalKg ?? form.trainingBestTotalKg ?? '',
          bodyweightKg:
            options.competition?.bodyweightKg !== undefined
              ? options.competition.bodyweightKg
              : form.estimatedWeight
                ? Number(String(form.estimatedWeight).replace(',', '.'))
                : null,
        }
        // Sin división, categoría, categoría de peso y peso corporal no se pide el cobro:
        // el servidor lo rechazaría igual y el atleta perdería el intento.
        const required = checkRequiredRegistrationFields(competition)
        if (!required.ok) {
          return {
            error: required.message,
            code: 'REGISTRATION_FIELD_REQUIRED',
            field: required.field,
          }
        }
        const attemptFingerprint = JSON.stringify([
          athlete.id,
          selectedEvent.slug,
          competition.division,
          competition.secondaryDivision,
          competition.modalities,
          competition.category,
          competition.categories,
          competition.declaredWeightClass,
          competition.firstMeet,
          competition.competitionBestTotalKg,
          competition.trainingBestTotalKg,
          competition.bodyweightKg,
          paymentMethod,
          purchaseType,
        ])
        if (registrationAttemptRef.current?.fingerprint !== attemptFingerprint) {
          registrationAttemptRef.current = {
            fingerprint: attemptFingerprint,
            idempotencyKey: crypto.randomUUID(),
          }
        }
        const createRegistrationRequest =
          purchaseType === 'combo'
            ? createCompetitionRegistrationComboRequest
            : createCompetitionRegistrationRequest
        // El cupón del combo sólo redime si tiene applies_to = 'both' (ver
        // create_membership_registration_combo_order / apply_discount_code_to_order).
        const { order, registration, membership, plan, comboOffer, mercadoPagoPublicKey } =
          await createRegistrationRequest({
            athleteId: athlete.id,
            eventSlug: selectedEvent.slug,
            division: competition.division,
            secondaryDivision: competition.secondaryDivision,
            modalities: competition.modalities,
            category: competition.category,
            categories: competition.categories,
            declaredWeightClass: competition.declaredWeightClass,
            firstMeet: competition.firstMeet === true,
            competitionBestTotalKg: competition.competitionBestTotalKg,
            trainingBestTotalKg: competition.trainingBestTotalKg,
            bodyweightKg: competition.bodyweightKg,
            paymentMethod,
            idempotencyKey: registrationAttemptRef.current.idempotencyKey,
            ...(purchaseType === 'combo'
              ? {
                  membershipAccessCode: options.membershipAccessCode,
                  registrationAccessCode: options.registrationAccessCode,
                  // Código que destraba un combo restringido. No es un cupón:
                  // no toca el precio, habilita el paquete.
                  comboAccessCode: options.comboAccessCode,
                }
              : { accessCode: options.registrationAccessCode }),
            discountCode: options.discountCode,
            coach: options.coach,
          })
        // El Payment Brick de inscripción se inicializa con amount. Crear una
        // preference de Checkout Pro escribe provider_preference_id y bloquea
        // el cambio a transferencia si el atleta se arrepiente.
        const enrichedRegistration = {
          ...registration,
          event: selectedEvent.title,
          eventSlug: selectedEvent.slug,
        }
        setRegistrations((current) => [enrichedRegistration, ...current])
        // El servidor guardó en el perfil el entrenador que vino con la
        // inscripción: el aviso de Mi cuenta deja de pedirlo sin recargar.
        if (options.coach) {
          setAthletes((current) =>
            current.map((item) =>
              item.id === athlete.id
                ? {
                    ...item,
                    coachAthleteId: options.coach.athleteId ?? null,
                    coachName: options.coach.name ?? '',
                    coachSelfCoached: options.coach.selfCoached === true,
                    coachAnsweredAt: item.coachAnsweredAt ?? new Date().toISOString(),
                  }
                : item,
            ),
          )
        }
        // El cupo público de ese evento acaba de cambiar: la landing y el
        // dossier de Pitbull lo repintan sin esperar el próximo tick de
        // polling. El número sigue saliendo del servidor, no de acá.
        invalidateEventRegistrationSummary(selectedEvent.slug)
        publishAthleteSnapshotInvalidation()
        if (membership) {
          setMemberships((current) => [
            membership,
            ...current.filter(
              (item) => item.athleteId !== athlete.id || item.year !== membership.year,
            ),
          ])
        }
        const payment = {
          id: order.id,
          athleteId: athlete.id,
          concept:
            purchaseType === 'combo'
              ? `Afiliación + inscripción ${selectedEvent.title}`
              : `Inscripción ${selectedEvent.title}`,
          amount: order.amount,
          method: order.method,
          status: order.status,
          reference: order.reference,
          manualPaymentChannel: order.manualPaymentChannel,
          financingAllowed: order.financingAllowed === true,
          manualPaymentDeclaredAt: order.manualPaymentDeclaredAt ?? null,
          financedEntitlementsAt: order.financedEntitlementsAt ?? null,
          financedPaymentDueAt: order.financedPaymentDueAt ?? null,
          createdAt: order.createdAt,
        }
        setPayments((current) => [payment, ...current])
        const createdOrder = {
          type: 'competition',
          athleteName: athlete.fullName,
          athleteDocument: athlete.documentId,
          athleteId: athlete.id,
          payerEmail: athlete.email ?? session?.email ?? null,
          paymentId: order.id,
          paymentMethod: order.method,
          manualPaymentChannel: order.manualPaymentChannel,
          preferenceId: order.preferenceId ?? null,
          paymentMode: 'payment',
          purchaseType,
          plan,
          comboOffer,
          mercadoPagoPublicKey: mercadoPagoPublicKey ?? null,
          ...payment,
        }
        setCreatedOrder(createdOrder)
        return {
          registration: enrichedRegistration,
          membership,
          payment,
          plan,
          comboOffer,
          createdOrder,
        }
      } catch (error) {
        // PLU08 en una inscripción impaga es un checkout a reanudar, no un
        // callejón sin salida. Si la migración ya está aplicada el POST
        // reusa la orden; esto cubre el snapshot local si el RPC todavía
        // rechaza (o el browser perdió la clave de idempotencia).
        if (error instanceof ApiError && error.body?.code === 'PLU08') {
          const pending = findPendingEventRegistration(registrations, {
            athleteId: athlete.id,
            event: selectedEvent,
          })
          const payment = findOpenPaymentForRegistration(payments, pending)
          if (payment) {
            try {
              const createdOrder = buildCompetitionCreatedOrder({
                athlete,
                payment,
                purchaseType: options.purchaseType === 'combo' ? 'combo' : 'registration',
                session,
                preferenceId: payment.preferenceId ?? null,
              })
              setCreatedOrder(createdOrder)
              return { registration: pending, payment, createdOrder }
            } catch {
              return { error: error.message, code: 'PLU08' }
            }
          }
          return { error: error.message, code: 'PLU08' }
        }
        if (error instanceof ApiError) {
          const membershipPaymentInProgress =
            error.message?.includes('Ya existe un pago de afiliacion en curso') ?? false
          return {
            error: error.message,
            code: error.body?.code ?? null,
            status: error.status ?? null,
            resumeMembershipPayment: membershipPaymentInProgress,
          }
        }
        throw error
      }
    },
    [athletes, form, payments, registrations, session],
  )

  /**
   * Cobro de una oferta exclusiva desde su propia pestaña.
   *
   * Es el mismo alta que el checkout de inscripción —misma RPC, mismas guardas,
   * misma idempotencia— con el paquete y el código ya decididos por la oferta:
   * lo único que aporta el atleta son los datos de su inscripción. El código
   * viaja en los dos campos porque cumple los dos roles: destraba el combo
   * restringido y fija el importe promocional.
   */
  const startOfferPayment = useCallback(
    ({
      offer,
      event,
      paymentMethod = 'mercado_pago',
      division,
      category,
      declaredWeightClass,
      bodyweightKg,
      firstMeet = false,
      competitionBestTotalKg = '',
      trainingBestTotalKg = '',
    }) => {
      if (!offer?.code || !event?.slug) {
        return Promise.resolve({ error: 'No se pudo resolver la oferta.' })
      }
      return submitCompetition({ preventDefault() {} }, event, {
        purchaseType: 'combo',
        paymentMethod,
        discountCode: offer.code,
        comboAccessCode: offer.code,
        competition: {
          division,
          category,
          declaredWeightClass,
          bodyweightKg,
          firstMeet,
          competitionBestTotalKg,
          trainingBestTotalKg,
        },
      })
    },
    [submitCompetition],
  )

  // Compra pública de entradas — no requiere cuenta ni sesión: cualquiera
  // puede comprar para un evento dando el DNI de cada asistente. A
  // diferencia del resto del dominio, esto habla con el backend real
  // (Postgres): es la parte del sistema que necesita la garantía dura de
  // "no se puede duplicar/reusar", y esa garantía no existe sin una base
  // de datos real arbitrando el check-in.
  const submitTicketPurchase = useCallback(
    async (event, purchaseEvent, attendees, paymentMethod, buyer = null) => {
      event.preventDefault()
      // Los tres canales que se acreditan a mano viajan como `manual`; cuál de
      // ellos es lo dice `manualPaymentChannel`. La transferencia sigue sin
      // mandarlo: la RPC ya la toma como default del provider manual.
      const provider =
        paymentMethod === 'transferencia' ||
        paymentMethod === 'manual_link' ||
        paymentMethod === 'cash_pitbull' ||
        paymentMethod === 'wise_transfer'
          ? 'manual'
          : paymentMethod
      const manualPaymentChannel =
        paymentMethod === 'wise_transfer' || paymentMethod === 'cash_pitbull'
          ? paymentMethod
          : undefined
      try {
        const attemptFingerprint = JSON.stringify([
          purchaseEvent.slug,
          attendees,
          provider,
          manualPaymentChannel,
          // El comprador entra en la huella: corregir el mail y reenviar tiene
          // que crear una orden nueva, no reusar la clave de idempotencia de la
          // anterior y devolver la orden con la dirección equivocada.
          buyer,
        ])
        if (ticketAttemptRef.current?.fingerprint !== attemptFingerprint) {
          ticketAttemptRef.current = {
            fingerprint: attemptFingerprint,
            idempotencyKey: crypto.randomUUID(),
            accessToken: `${crypto.randomUUID()}${crypto.randomUUID()}`,
          }
        }
        const {
          order,
          tickets: createdTickets,
          orderAccessToken,
          mercadoPagoPublicKey,
        } = await createTicketOrderRequest({
          eventSlug: purchaseEvent.slug,
          attendees: attendees.map((attendee) => ({
            fullName: attendee.fullName,
            dni: attendee.dni,
            ticketTypeId: attendee.ticketTypeId,
            addonIds: attendee.addonIds ?? [],
          })),
          buyer: buyer ?? undefined,
          provider,
          manualPaymentChannel,
          idempotencyKey: ticketAttemptRef.current.idempotencyKey,
          accessToken: ticketAttemptRef.current.accessToken,
        })
        // La orden ya existe y ocupa cupo: si falla la preferencia, no es un
        // error de compra. El checkout embebido la vuelve a pedir (con
        // reintento) y, sin ella, igual cobra con tarjeta. Antes este error
        // caía en el catch general: el comprador veía "No se pudo…", cambiaba
        // de medio y quedaba una segunda orden con la primera colgada.
        let checkout = null
        if (provider === 'mercado_pago') {
          try {
            checkout = await createPreferenceRequest({ paymentId: order.id, orderAccessToken })
          } catch {
            checkout = null
          }
        }
        // La clave sirve para que un reintento del MISMO intento no cree dos
        // órdenes. Con la orden ya creada, una compra nueva (otra entrada para
        // la misma persona, o volver a comprar después de un rechazo) tiene que
        // ser otra orden: con la clave vieja el servidor devolvía la anterior.
        ticketAttemptRef.current = null
        // La RPC devuelve las filas de `tickets` sin el nombre del tipo: sin
        // esto la confirmación mostraba "Entrada general" (la credencial) en
        // vez de "Público general", que es lo que la persona compró.
        const typeNames = new Map(
          (purchaseEvent?.ticketTypes ?? []).map((type) => [type.id, type.name]),
        )
        const mappedTickets = createdTickets.map((ticket) => {
          const mapped = mapApiTicket(ticket, purchaseEvent)
          return mapped.ticketTypeName
            ? mapped
            : { ...mapped, ticketTypeName: typeNames.get(mapped.ticketTypeId) ?? null }
        })
        setTickets((current) => [...mappedTickets, ...current])
        // Las entradas creadas ya ocupan cupo en el backend: el aviso de
        // disponibilidad tiene que dejar de mostrar el remaining anterior.
        invalidateTicketAvailability(purchaseEvent.slug)
        const nextOrder = {
          type: 'tickets',
          orderId: order.id,
          orderAccessToken,
          eventSlug: purchaseEvent.slug,
          eventTitle: purchaseEvent.title,
          quantity: createdTickets.length,
          amount: order.amount,
          paymentMethod: order.provider,
          manualPaymentChannel: order.manualPaymentChannel,
          currency: order.currency,
          reference: order.reference,
          status: order.status,
          paymentProofPath: order.paymentProofPath,
          paymentProofUploadedAt: order.paymentProofUploadedAt,
          preferenceId: checkout?.preference?.id ?? null,
          initPoint: checkout?.preference?.initPoint ?? null,
          paymentMode: 'payment',
          payerEmail: order.buyerEmail ?? order.payerEmail ?? session?.email ?? null,
          mercadoPagoPublicKey:
            mercadoPagoPublicKey ?? checkout?.mercadoPagoPublicKey ?? null,
          createdAt: order.createdAt,
          tickets: mappedTickets,
        }
        setCreatedOrder(nextOrder)
        return { tickets: mappedTickets, createdOrder: nextOrder }
      } catch (error) {
        // El id del pedido y el status viajan con el mensaje: son el código que
        // la persona le pasa a soporte (ver lib/supportReport.js).
        return {
          error: error.message ?? 'No se pudo completar la compra.',
          errorInfo: { requestId: error.requestId ?? null, status: error.status ?? null },
        }
      }
    },
    [session],
  )

  /** Cierra la orden en curso (p. ej. rechazada) para volver al formulario de inscripción. */
  const clearCreatedOrder = useCallback(() => {
    setCreatedOrder(null)
    writeCurrentOrder(null)
  }, [])

  /**
   * Cambiar el medio de pago de la compra de entradas en curso: el servidor
   * cancela la orden (libera el cupo) y el formulario vuelve con los datos.
   */
  const abandonTicketOrderAction = useCallback(
    async (order) => {
      if (!order?.orderId || !order.orderAccessToken) {
        return { error: 'No se pudo cambiar el medio de pago.' }
      }
      try {
        await abandonTicketOrderRequest(order.orderId, order.orderAccessToken)
      } catch (error) {
        return { error: error.message ?? 'No se pudo cambiar el medio de pago.' }
      }
      setTickets((current) => current.filter((ticket) => ticket.orderId !== order.orderId))
      if (order.eventSlug) invalidateTicketAvailability(order.eventSlug)
      clearCreatedOrder()
      return { ok: true }
    },
    [clearCreatedOrder],
  )

  // Mercado Pago puede figurar acreditado antes de que el QR esté listo.
  // Transferencia y efectivo se quedan en pendiente hasta que Finanzas acredita:
  // mientras la pestaña está visible, la misma lectura espera ese cierre.
  useEffect(() => {
    const mode = ticketPassWatchMode(createdOrder)
    if (!mode) return undefined
    const order = createdOrder
    let cancelled = false
    let timer = 0
    let attempts = 0

    function commitPass(found, foundTickets) {
      const purchaseEvent = {
        slug: found.eventSlug,
        title: found.eventTitle,
        venue: found.eventVenue ?? null,
        date: found.eventStartsAt ?? null,
      }
      const mappedTickets = foundTickets.map((ticket) => mapApiTicket(ticket, purchaseEvent))
      setTickets((current) => {
        const byId = new Map(mappedTickets.map((ticket) => [ticket.id, ticket]))
        const merged = current.map((item) => byId.get(item.id) ?? item)
        const newOnes = mappedTickets.filter((ticket) => !current.some((item) => item.id === ticket.id))
        return [...newOnes, ...merged]
      })
      setCreatedOrder((current) => {
        if (current?.orderId !== order.orderId) return current
        return {
          ...current,
          status: 'aprobado',
          tickets: mappedTickets,
          passFresh: true,
          eventTitle: found.eventTitle || current.eventTitle,
          eventSlug: found.eventSlug || current.eventSlug,
        }
      })
    }

    function schedule(delay) {
      if (cancelled) return
      if (mode === 'watch' && document.visibilityState === 'hidden') return
      timer = window.setTimeout(() => {
        void pull()
      }, delay)
    }

    async function pull() {
      if (cancelled) return
      if (mode === 'watch' && document.visibilityState === 'hidden') return
      try {
        const { order: found, tickets: foundTickets } = await fetchTicketOrderPass(
          order.orderId,
          order.orderAccessToken,
        )
        if (cancelled || !found) return
        if (found.status === 'aprobado' && foundTickets.length > 0) {
          commitPass(found, foundTickets)
          return
        }
        if (TICKET_PASS_CLOSED_STATUSES.has(found.status)) {
          setCreatedOrder((current) => {
            if (current?.orderId !== order.orderId || current.status === found.status) return current
            return { ...current, status: found.status }
          })
          return
        }
        if (found.status === 'aprobado' && order.status !== 'aprobado') {
          setCreatedOrder((current) => {
            if (current?.orderId !== order.orderId || current.status === 'aprobado') return current
            return { ...current, status: 'aprobado' }
          })
          return
        }
      } catch (error) {
        if (error?.status === 401 || error?.status === 403) return
      }
      if (cancelled) return
      if (mode === 'settle') {
        attempts += 1
        if (attempts >= TICKET_PASS_SETTLE_ATTEMPTS) return
        schedule(TICKET_PASS_SETTLE_MS)
        return
      }
      schedule(TICKET_PASS_WATCH_MS)
    }

    function onVisible() {
      if (cancelled || mode !== 'watch' || document.visibilityState !== 'visible') return
      window.clearTimeout(timer)
      void pull()
    }

    void pull()
    if (mode === 'watch') document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [createdOrder])

  /**
   * Recupera una compra de entradas ya hecha por referencia + mail (link del
   * mail de confirmación, sin sesión). Alimenta el mismo `createdOrder` que
   * usa una compra recién hecha, así que `TicketPurchaseSection` la muestra
   * con el mismo render -- QR incluido -- sin código nuevo.
   */
  const lookupTicketOrderAction = useCallback(async (reference, email, options) => {
    const { order, tickets: foundTickets } = await lookupTicketOrderRequest(reference, email, options)
    if (order.status !== 'aprobado') {
      return { order }
    }
    const purchaseEvent = {
      slug: order.eventSlug,
      title: order.eventTitle,
      venue: order.eventVenue ?? null,
      date: order.eventStartsAt ?? null,
    }
    const mappedTickets = foundTickets.map((ticket) => mapApiTicket(ticket, purchaseEvent))
    setTickets((current) => {
      const byId = new Map(mappedTickets.map((ticket) => [ticket.id, ticket]))
      const merged = current.map((item) => byId.get(item.id) ?? item)
      const newOnes = mappedTickets.filter((ticket) => !current.some((item) => item.id === ticket.id))
      return [...newOnes, ...merged]
    })
    const nextOrder = {
      type: 'tickets',
      orderId: mappedTickets[0]?.orderId ?? null,
      eventSlug: order.eventSlug,
      eventTitle: order.eventTitle,
      quantity: mappedTickets.length,
      reference: order.reference,
      status: order.status,
      // La confirmación dice cuánto se acreditó; la compra recuperada no lo
      // traía y aparecía "$ NaN".
      amount: order.amount ?? null,
      currency: order.currency ?? null,
      tickets: mappedTickets,
    }
    setCreatedOrder(nextOrder)
    return { order, createdOrder: nextOrder }
  }, [])

  // Aprobación operativa reservada a transferencias manuales. Las órdenes
  // Mercado Pago se acreditan exclusivamente mediante webhook.
  const approveTicketPurchase = useCallback(
    async (orderId, { overrideReason } = {}) => {
      if (!hasAnyPermission(session, ['admin.payments.approve', 'admin.tickets.enable'])) {
        return { error: 'Sin permisos para habilitar esta entrada.' }
      }
      try {
        const { order, tickets: approvedTickets } = await approveTicketOrderRequest(orderId, {
          overrideReason,
        })
        setTickets((current) => {
          const byId = new Map(approvedTickets.map((ticket) => [ticket.id, ticket]))
          return current.map((item) =>
            byId.has(item.id) ? { ...item, status: byId.get(item.id).status } : item,
          )
        })
        setCreatedOrder((current) =>
          current?.orderId === orderId ? { ...current, status: order.status } : current,
        )
        setPendingTicketOrders((current) => current.filter((item) => item.orderId !== orderId))
      } catch (error) {
        console.error('approveTicketPurchase:', error)
        throw error
      }
    },
    [session],
  )

  // Rechazo de comprobante de entradas: libera el cupo (los tickets
  // 'pendiente_pago' pasan a 'cancelada' en la RPC) y saca la orden de la
  // bandeja de pendientes, igual que una aprobación.
  const rejectTicketPurchase = useCallback(
    async (orderId, reason) => {
      if (!hasAnyPermission(session, ['admin.payments.approve', 'admin.tickets.enable'])) {
        return { error: 'Sin permisos para rechazar esta entrada.' }
      }
      try {
        const { order, tickets: rejectedTickets } = await rejectTicketOrderRequest(orderId, reason)
        setTickets((current) => {
          const byId = new Map(rejectedTickets.map((ticket) => [ticket.id, ticket]))
          return current.map((item) =>
            byId.has(item.id) ? { ...item, status: byId.get(item.id).status } : item,
          )
        })
        setCreatedOrder((current) =>
          current?.orderId === orderId ? { ...current, status: order.status } : current,
        )
        setPendingTicketOrders((current) => current.filter((item) => item.orderId !== orderId))
        return { order }
      } catch (error) {
        console.error('rejectTicketPurchase:', error)
        if (isRetryableCheckinFailure(error)) throw error
        return { error: error?.message ?? 'No se pudo rechazar la orden.' }
      }
    },
    [session],
  )

  // El vencimiento automático a veces cierra una transferencia que ya tiene
  // comprobante. Reabrir la devuelve a pendiente; acreditar sigue siendo el
  // botón de validar, que es el que manda el mail.
  const reopenTicketPurchase = useCallback(
    async (orderId, reason) => {
      if (!hasAnyPermission(session, ['admin.payments.approve', 'admin.tickets.enable'])) {
        return { error: 'Sin permisos para reabrir esta entrada.' }
      }
      try {
        const { order, tickets: reopenedTickets } = await reopenTicketOrderRequest(orderId, reason)
        setTickets((current) => {
          const byId = new Map(reopenedTickets.map((ticket) => [ticket.id, ticket]))
          return current.map((item) =>
            byId.has(item.id) ? { ...item, status: byId.get(item.id).status } : item,
          )
        })
        setCreatedOrder((current) =>
          current?.orderId === orderId ? { ...current, status: order.status } : current,
        )
        return { order }
      } catch (error) {
        console.error('reopenTicketPurchase:', error)
        return { error: error?.message ?? 'No se pudo reabrir la orden.' }
      }
    },
    [session],
  )

  // Un paso para el caso en que el dinero ya está: reabre y acredita, y
  // devuelve si el mail salió. No saca de la cola una orden que la RPC rechazó.
  const settleCancelledTicketPurchase = useCallback(
    async (orderId, reason) => {
      if (!hasAnyPermission(session, ['admin.payments.approve', 'admin.tickets.enable'])) {
        return { error: 'Sin permisos para acreditar esta entrada.' }
      }
      try {
        const {
          order,
          tickets: settledTickets,
          mail,
        } = await settleCancelledTicketOrderRequest(orderId, reason)
        setTickets((current) => {
          const byId = new Map(settledTickets.map((ticket) => [ticket.id, ticket]))
          return current.map((item) =>
            byId.has(item.id) ? { ...item, status: byId.get(item.id).status } : item,
          )
        })
        setCreatedOrder((current) =>
          current?.orderId === orderId ? { ...current, status: order.status } : current,
        )
        setPendingTicketOrders((current) => current.filter((item) => item.orderId !== orderId))
        return { order, mail }
      } catch (error) {
        console.error('settleCancelledTicketPurchase:', error)
        return { error: error?.message ?? 'No se pudo acreditar la orden.' }
      }
    },
    [session],
  )

  const uploadTicketPaymentProofAction = useCallback(
    async (orderId, file) => {
      try {
        const accessToken = createdOrder?.orderId === orderId ? createdOrder.orderAccessToken : null
        const { storagePath } = await uploadTicketPaymentProof(orderId, accessToken, file)
        const { order } = await registerTicketPaymentProofRequest(orderId, accessToken, storagePath)
        setCreatedOrder((current) =>
          current?.orderId === orderId
            ? {
                ...current,
                status: order.status,
                paymentProofPath: order.paymentProofPath,
                paymentProofUploadedAt: order.paymentProofUploadedAt,
              }
            : current,
        )
        setPendingTicketOrders((current) =>
          current.map((item) =>
            item.orderId === orderId
              ? {
                  ...item,
                  status: order.status,
                  paymentProofPath: order.paymentProofPath,
                  paymentProofUploadedAt: order.paymentProofUploadedAt,
                }
              : item,
          ),
        )
        return { order }
      } catch (error) {
        return {
          error: error.message ?? 'No se pudo enviar el comprobante.',
          errorInfo: { requestId: error.requestId ?? null, status: error.status ?? null },
        }
      }
    },
    [createdOrder],
  )

  const watchesPendingTicketOrders =
    hasPermission(session, 'admin.payments.read') &&
    !isDemoSession(session) &&
    !isEventScopedSession(session)

  /**
   * `silent`: relectura de fondo (aviso en vivo). No pasa por el estado de
   * carga, así Cobros no parpadea a esqueleto cada vez que alguien sube una
   * foto, y un error transitorio no tapa la lista que ya se ve.
   */
  const refreshPendingTicketOrders = useCallback(
    async (options) => {
      // El listado pendiente es de todos los eventos: el organizador usa el de su evento.
      if (!watchesPendingTicketOrders) return
      // Llega también como `onRefresh` de botones: un evento de click no es silencioso.
      const quiet = options?.silent === true
      if (!quiet) {
        setPendingTicketOrdersLoading(true)
        setPendingTicketOrdersError(null)
      }
      try {
        const { orders } = await listPendingTicketOrdersRequest()
        setPendingTicketOrders(orders)
        if (quiet) setPendingTicketOrdersError(null)
      } catch (error) {
        console.error('refreshPendingTicketOrders:', error)
        if (!quiet) {
          setPendingTicketOrdersError(error.message ?? 'No se pudieron cargar las órdenes pendientes.')
        }
      } finally {
        if (!quiet) setPendingTicketOrdersLoading(false)
      }
    },
    [watchesPendingTicketOrders],
  )

  // 12/12: un comprobante subido esperaba 97 min de mediana (p90 7 h) a que
  // alguien abriera Cobros; aprobar en sí lleva ~13 s. La base ya avisa por
  // `ticket-orders` (20271124110000) y solo Cobros escuchaba: ahora el
  // contador del menú y el título de la pestaña se enteran desde cualquier
  // sección. Al volver a la pestaña también relee (el socket se frena en
  // segundo plano).
  const refreshPendingTicketOrdersLive = useCallback(
    () => refreshPendingTicketOrders({ silent: true }),
    [refreshPendingTicketOrders],
  )
  useBroadcastTopic(
    watchesPendingTicketOrders ? 'ticket-orders' : null,
    ['orders-changed'],
    refreshPendingTicketOrdersLive,
    { debounceMs: 1500, maxWaitMs: 5000 },
  )

  /**
   * Venta en puerta de un toque (puesto, Seguridad, Finanzas): crear → subir
   * la foto → habilitar. El intento vive en sessionStorage: un corte o una
   * recarga del puesto retoma sin duplicar. Ver doorSaleService.js.
   */
  const sellAtDoor = useCallback(
    async (payload, proofFile = null, { onStage } = {}) => {
      if (!canSellAtDoor(session) || isDemoSession(session)) {
        return { error: 'Sin permisos para vender en la puerta.', stage: 'validate', canDiscard: false }
      }
      const result = await runDoorSale(
        {
          create: createManualTicketOrderRequest,
          prepare: prepareDoorSaleProof,
          upload: uploadDoorSaleProof,
          approve: approveDoorSaleRequest,
        },
        payload,
        proofFile,
        { storage: globalThis.sessionStorage, onStage },
      )
      if (result.approved) void refreshPendingTicketOrders()
      return result
    },
    [session, refreshPendingTicketOrders],
  )

  const discardDoorSale = useCallback(
    () => discardDoorSaleFlow({ discard: discardDoorSaleRequest }, { storage: globalThis.sessionStorage }),
    [],
  )

  const getDoorSaleDraft = useCallback(() => readDoorSaleDraft(globalThis.sessionStorage), [])

  /**
   * Alta sin cargo en la puerta (entrenador o espectador): un solo pedido, sin
   * comprobante ni borrador. Un reintento tras un corte no duplica: el
   * servidor rechaza un segundo alta para el mismo DNI.
   */
  const grantDoorCourtesy = useCallback(
    async (payload) => {
      if (!canSellAtDoor(session) || isDemoSession(session)) {
        return { error: 'Sin permisos para dar altas en la puerta.' }
      }
      try {
        return await issueDoorCourtesyRequest(payload)
      } catch (error) {
        return { error: error?.message || 'No se pudo habilitar la entrada sin cargo.', code: error?.code }
      }
    },
    [session],
  )

  /**
   * Venta de mostrador cargada por un operador (efectivo en la puerta o
   * transferencia recibida por privado), no por el comprador desde el
   * checkout público. Efectivo vuelve ya aprobado (`approved: true`); en
   * ese caso no hay fila nueva en la cola de pendientes, pero se refresca
   * igual para no dejar `pendingTicketOrders` desactualizado si había otra
   * en curso.
   */
  const createManualTicketSale = useCallback(
    async (payload) => {
      if (!hasPermission(session, 'admin.payments.approve') || isDemoSession(session)) {
        return { error: 'Sin permisos para cargar una venta manual.' }
      }
      try {
        // Misma venta, misma clave. Si el request se cortó después de crear
        // la orden, el reintento la encuentra y —en efectivo— la acredita.
        // Recién un alta que salió bien suelta la clave, para que la próxima
        // carga de las mismas personas sea otra venta.
        const fingerprint = JSON.stringify([
          payload?.eventSlug ?? null,
          payload?.attendees ?? null,
          payload?.buyer ?? null,
          payload?.manualPaymentChannel ?? null,
        ])
        if (manualSaleAttemptRef.current?.fingerprint !== fingerprint) {
          manualSaleAttemptRef.current = {
            fingerprint,
            idempotencyKey: crypto.randomUUID(),
          }
        }
        const result = await createManualTicketOrderRequest({
          ...payload,
          idempotencyKey: manualSaleAttemptRef.current.idempotencyKey,
        })
        manualSaleAttemptRef.current = null
        // Detrás: en la puerta la próxima venta no espera a que se relea la cola.
        void refreshPendingTicketOrders()
        return result
      } catch (error) {
        console.error('createManualTicketSale:', error)
        return { error: error?.message ?? 'No se pudo cargar la venta.' }
      }
    },
    [session, refreshPendingTicketOrders],
  )

  // Check-in en la puerta: el backend valida el qrToken y lo marca como
  // usado de forma atómica — dos escaneos simultáneos del mismo QR no
  // pueden dejar pasar a las dos personas (ver server/modules/ticketing).
  useEffect(() => {
    if (!hasPermission(session, 'admin.payments.read') || isEventScopedSession(session)) {
      return undefined
    }
    refreshPendingTicketOrders()
    return undefined
  }, [session, refreshPendingTicketOrders])

  const checkInTicketAction = useCallback(
    async (qrToken, { force, reason, eventSlug, timeoutMs, idempotencyKey } = {}) => {
      if (!hasPermission(session, 'admin.checkin.execute')) {
        return { outcome: 'forbidden' }
      }
      if (force && !hasPermission(session, 'admin.checkin.override')) {
        return { outcome: 'forbidden' }
      }
      try {
        const { ticket, checkIn } = await checkInTicketRequest(
          qrToken,
          session.securityZone?.name,
          { force, reason, eventSlug, timeoutMs, idempotencyKey },
        )
        const updated = { ...mapApiTicket(ticket), checkedInAt: checkIn.scannedAt }
        setTickets((current) => current.map((item) => (item.qrToken === qrToken ? updated : item)))
        return { outcome: 'ok', ticket: updated }
      } catch (error) {
        // En curso con el motor: sube para que la puerta reintente con la misma clave.
        if (isPendingOperation(error)) throw error
        if (error instanceof ApiError && error.status === 409) {
          // `checkIn`: cuándo, por dónde y si fue esta misma cuenta (PLU06).
          return {
            outcome: checkinRejectionOutcome(error),
            error: error.message,
            checkIn: existingCheckIn(error),
          }
        }
        if (error instanceof ApiError && error.status === 404) {
          return { outcome: 'not_found' }
        }
        throw error
      }
    },
    [session],
  )

  const redeemTicketAddonAction = useCallback(async (qrToken, addonId) => {
    try {
      const { ticket } = await redeemTicketAddonRequest(qrToken, addonId)
      const updated = mapApiTicket(ticket)
      setTickets((current) => current.map((item) => (item.qrToken === qrToken ? updated : item)))
      return { ticket: updated }
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        return { error: error.message ?? 'Este beneficio ya fue canjeado.' }
      }
      if (error instanceof ApiError && error.status === 404) {
        return { error: error.message ?? 'Beneficio no encontrado.' }
      }
      return { error: error.message ?? 'No se pudo canjear el beneficio.' }
    }
  }, [])

  // Refresca la lista de entradas de un evento desde el backend real —
  // la usa el panel de Seguridad, que necesita ver compras hechas desde
  // cualquier dispositivo, no solo las de esta pestaña.
  const refreshTickets = useCallback(async (eventSlug) => {
    try {
      const { tickets: apiTickets } = await listTicketsForEventRequest(eventSlug)
        setTickets(apiTickets.map((ticket) => mapApiTicket(ticket, { slug: eventSlug })))
    } catch (error) {
      console.error('refreshTickets:', error)
    }
  }, [])

  // Check-in en la puerta para un atleta inscripto (competidor) — separado
  // del check-in de entradas porque los atletas no tienen ticketCode/QR de
  // entrada, se buscan directo por su fila en el panel de seguridad.
  const checkInRegistrationAction = useCallback(
    async (registrationId, gate, { eventSlug, timeoutMs, idempotencyKey } = {}) => {
      if (!hasPermission(session, 'admin.checkin.execute')) {
        return { outcome: 'forbidden' }
      }
      try {
        const request = checkInRegistrationRequest(registrationId, gate, { eventSlug, timeoutMs, idempotencyKey })
        // La función de la API no acepta todavía su propio tope: la espera se corta acá.
        const { registration, checkIn } = await (timeoutMs
          ? withDoorDeadline(request, timeoutMs)
          : request)
        // El ingreso a la entrada en calor es aparte: no es "ingresó al predio".
        if (!String(checkIn?.accessWindowKey ?? '').startsWith('warmup:')) {
          setRegistrations((current) =>
            current.map((item) =>
              item.id === registration.id ? { ...item, checkedInAt: registration.checkedInAt } : item,
            ),
          )
        }
        return { outcome: 'ok', registration }
      } catch (error) {
        if (isPendingOperation(error)) throw error
        if (error instanceof ApiError && error.status === 409) {
          if (error.body?.alreadyUsed) return { outcome: 'already_used', checkIn: existingCheckIn(error) }
          // Hoy no le toca la entrada en calor (no compite ni entrena a quien compite).
          if (error.body?.code === 'PLU16') return { outcome: 'wrong_zone' }
          // Fuera de las fechas del torneo: la credencial no abre la puerta.
          if (error.body?.code === 'PLU14') return { outcome: 'not_yet_valid' }
          if (error.body?.code === 'PLU15') return { outcome: 'expired' }
          // Del motor: técnicos o de clave, nunca "sin pago".
          if (error.body?.code === 'idempotency_conflict') return { outcome: 'uncertain' }
          return { outcome: 'not_paid' }
        }
        if (error instanceof ApiError && error.status === 404) {
          return { outcome: 'not_found' }
        }
        throw error
      }
    },
    [session],
  )

  // La asignación se persiste y se vuelve a validar en Express. El fallback
  // local queda únicamente para la sesión demo.
  const updateUserRoleAction = useCallback(
    async (userId, nextRole, eventIds, options) => {
      if (isDemoSession(session)) {
        setUsers((current) => updateUserRole(current, userId, nextRole))
        return users.find((user) => user.id === userId) ?? null
      }

      const { user } = await updateStaffUserRoleRequest(userId, nextRole, eventIds, options)
      setUsers((current) => current.map((item) => (item.id === user.id ? user : item)))
      return user
    },
    [session, users],
  )

  // Varias cuentas de una vez. Devuelve un resultado por cuenta; el padrón local
  // sólo cambia con las que quedaron `updated`.
  const bulkUpdateUserRoleAction = useCallback(
    async (userIds, roleKey) => {
      if (isDemoSession(session)) {
        const outcome = bulkUpdateUserRole(users, userIds, roleKey)
        setUsers(outcome.users)
        return outcome.results
      }

      const { results } = await bulkUpdateStaffUserRoleRequest(userIds, roleKey)
      setUsers((current) => mergeBulkRoleResults(current, results))
      return results
    },
    [session, users],
  )

  const updateUserStatusAction = useCallback(
    async (userId, nextStatus) => {
      if (isDemoSession(session)) {
        setUsers((current) => updateUserStatus(current, userId, nextStatus))
        return users.find((user) => user.id === userId) ?? null
      }

      const { user } = await updateStaffUserStatusRequest(userId, nextStatus)
      setUsers((current) => current.map((item) => (item.id === user.id ? user : item)))
      return user
    },
    [session, users],
  )

  // Eventos que gestiona un organizador. Devuelve el usuario con su lista nueva.
  const setUserEventSecurityTitleAction = useCallback(async (userId, eventId, securityTitle) => {
    const { eventAccess } = await setStaffUserEventSecurityTitleRequest(userId, eventId, securityTitle)
    setUsers((current) =>
      current.map((item) => (item.id === userId ? { ...item, eventAccess } : item)),
    )
    return eventAccess
  }, [])

  const setUserEventAccessAction = useCallback(async (userId, eventIds) => {
    const { eventAccess } = await setStaffUserEventAccessRequest(userId, eventIds)
    let updated = null
    setUsers((current) =>
      current.map((item) => {
        if (item.id !== userId) return item
        updated = { ...item, eventAccess }
        return updated
      }),
    )
    return updated ?? { id: userId, eventAccess }
  }, [])

  // Alta real de staff (admin/operador/viewer): el backend crea la cuenta
  // invitada y manda un enlace firmado para elegir contraseña.
  const createUserAction = useCallback(async (draft) => {
    const { user, emailed, invitationUrl, invitationExpiresAt } =
      await createStaffUserRequest(draft)
    setUsers((current) => [user, ...current.filter((item) => item.id !== user.id)])
    return { user, emailed, invitationUrl, invitationExpiresAt }
  }, [])

  // Reenvío de invitación / reseteo: rota el enlace anterior y corta sesiones.
  const resetStaffPasswordAction = useCallback(async (userId, sendEmail = true) => {
    const { user, emailed, invitationUrl, invitationExpiresAt } =
      await resetStaffPasswordRequest(userId, sendEmail)
    setUsers((current) => current.map((item) => (item.id === user.id ? user : item)))
    return { user, emailed, invitationUrl, invitationExpiresAt }
  }, [])

  // Corregir nombre o mail. Cambiar el mail emite una invitación nueva.
  const updateStaffUserProfileAction = useCallback(async (userId, changes, sendEmail = true) => {
    const { user, emailed, invitationUrl, invitationExpiresAt } =
      await updateStaffUserProfileRequest(userId, changes, sendEmail)
    setUsers((current) => current.map((item) => (item.id === user.id ? user : item)))
    return { user, emailed, invitationUrl, invitationExpiresAt }
  }, [])

  const acceptStaffInvitationAction = useCallback(
    async (payload) => {
      const { user } = await acceptStaffInvitationRequest(payload)
      setSession(user)
      return user
    },
    [setSession],
  )

  // Mi cuenta. El backend rota la cookie de sesión, así que se refresca la
  // sesión local con el usuario ya sin `mustChangePassword`.
  const changeOwnPasswordAction = useCallback(
    async (payload) => {
      const { user } = await changeOwnPasswordRequest(payload)
      setSession(user)
      return user
    },
    [setSession],
  )

  const requestEmailChangeAction = useCallback(async (payload) => {
    return requestEmailChangeRequest(payload)
  }, [])

  const deleteUserAction = useCallback(
    async (userId) => {
      if (isDemoSession(session)) {
        if (!canDeleteUsers(session)) {
          throw new Error('Solo Super Admin puede eliminar usuarios.')
        }
        setUsers((current) => deleteUser(current, userId))
        return { id: userId }
      }

      const { deletedUser } = await deleteStaffUserRequest(userId)
      setUsers((current) => deleteUser(current, deletedUser.id))
      return deletedUser
    },
    [session],
  )

  // Borrado definitivo del atleta: la cascada real la hace la RPC
  // delete_athlete en Supabase; acá se espeja la limpieza en el estado local
  // para que el panel no siga mostrando filas huérfanas hasta el próximo
  // refetch.
  const deleteAthleteAction = useCallback(
    async (athleteId) => {
      const applyLocalRemoval = () => {
        setAthletes((current) => current.filter((item) => item.id !== athleteId))
        setMemberships((current) => current.filter((item) => item.athleteId !== athleteId))
        setRegistrations((current) => current.filter((item) => item.athleteId !== athleteId))
        setPayments((current) => current.filter((item) => item.athleteId !== athleteId))
      }

      if (isDemoSession(session)) {
        if (!canDeleteAthletes(session)) {
          throw new Error('Solo Super Admin puede eliminar atletas.')
        }
        applyLocalRemoval()
        return { id: athleteId }
      }

      const { deletedAthlete } = await deleteAthleteRequest(athleteId)
      applyLocalRemoval()
      return deletedAthlete
    },
    [session],
  )

  // Edición en bloque (status/gym) desde la selección múltiple de
  // AthletesSection. Partial success: `failed` puede traer ids que no se
  // pudieron actualizar sin que eso frene al resto del lote.
  const bulkUpdateAthletesAction = useCallback(
    async (athleteIds, patch) => {
      if (!hasPermission(session, 'admin.athletes.write')) {
        throw new Error('Sin permisos para editar atletas.')
      }

      const applyLocalUpdate = (updatedAthletes) => {
        const byId = new Map(updatedAthletes.map((item) => [item.id, item]))
        setAthletes((current) =>
          current.map((item) => (byId.has(item.id) ? { ...item, ...byId.get(item.id) } : item)),
        )
      }

      if (isDemoSession(session)) {
        const updated = athleteIds.map((id) => ({ id, ...patch }))
        applyLocalUpdate(updated)
        return { updated, failed: [] }
      }

      const { updated, failed } = await bulkUpdateAthletesRequest(athleteIds, patch)
      applyLocalUpdate(updated)
      return { updated, failed }
    },
    [session],
  )

  // Edición de un atleta puntual (status/gym) desde su ficha.
  const updateAthleteAction = useCallback(
    async (athleteId, patch) => {
      if (!hasPermission(session, 'admin.athletes.write')) {
        throw new Error('Sin permisos para editar atletas.')
      }

      const applyLocalUpdate = (updated) => {
        setAthletes((current) =>
          current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
        )
      }

      if (isDemoSession(session)) {
        const updated = { id: athleteId, ...patch }
        applyLocalUpdate(updated)
        return updated
      }

      const { athlete } = await updateAthleteAdminRequest(athleteId, patch)
      applyLocalUpdate(athlete)
      return athlete
    },
    [session],
  )

  const applyLocalProfileNotice = useCallback((athleteId, notice) => {
    if (!notice) return
    setAthletes((current) =>
      current.map((item) => {
        if (item.id !== athleteId) return item
        const notices = item.profileNotices ?? []
        const next = notices.some((entry) => entry.id === notice.id)
          ? notices.map((entry) => (entry.id === notice.id ? { ...entry, ...notice } : entry))
          : [notice, ...notices]
        return { ...item, profileNotices: next }
      }),
    )
  }, [])

  const sendAthleteProfileNoticeAction = useCallback(
    async (athleteId, message) => {
      if (!hasPermission(session, 'admin.athletes.write')) {
        throw new Error('Sin permisos para avisar a atletas.')
      }
      if (isDemoSession(session)) {
        const notice = {
          id: `demo-notice-${athleteId}`,
          athleteId,
          kind: 'profile_incomplete',
          missingFields: [],
          message: message ?? '',
          createdAt: new Date().toISOString(),
          readAt: null,
          dismissedAt: null,
          resolvedAt: null,
        }
        applyLocalProfileNotice(athleteId, notice)
        return { notice, missing: [] }
      }
      const result = await sendAthleteProfileNoticeRequest(athleteId, message)
      applyLocalProfileNotice(athleteId, result.notice)
      return result
    },
    [applyLocalProfileNotice, session],
  )

  const sendAthleteProfileNoticesBulkAction = useCallback(
    async (athleteIds, message, { onProgress } = {}) => {
      if (!hasPermission(session, 'admin.athletes.write')) {
        throw new Error('Sin permisos para avisar a atletas.')
      }
      if (isDemoSession(session)) {
        const total = athleteIds.length
        onProgress?.({ from: total ? 1 : 0, to: total, total })
        return { sent: athleteIds.map((athleteId) => ({ athleteId })), skipped: [], failed: [] }
      }
      try {
        const result = await sendAthleteProfileNoticesBulkRequest(athleteIds, message, {
          onProgress,
        })
        for (const item of result.sent) {
          applyLocalProfileNotice(item.athleteId, item.notice)
        }
        return result
      } catch (error) {
        for (const item of error.partial?.sent ?? []) {
          applyLocalProfileNotice(item.athleteId, item.notice)
        }
        throw error
      }
    },
    [applyLocalProfileNotice, session],
  )

  const markAthleteProfileNoticeReadAction = useCallback(async (noticeId) => {
    if (isDemoSession(session)) {
      const readAt = new Date().toISOString()
      let updated = null
      setAthletes((current) =>
        current.map((item) => {
          const notices = item.profileNotices ?? []
          const found = notices.find((entry) => entry.id === noticeId)
          if (!found) return item
          updated = { ...found, readAt: found.readAt ?? readAt }
          return {
            ...item,
            profileNotices: notices.map((entry) => (entry.id === noticeId ? updated : entry)),
          }
        }),
      )
      return updated
    }
    const { notice } = await markAthleteProfileNoticeReadRequest(noticeId)
    applyLocalProfileNotice(notice.athleteId, notice)
    return notice
  }, [applyLocalProfileNotice, session])

  const dismissAthleteProfileNoticeAction = useCallback(async (noticeId) => {
    if (isDemoSession(session)) {
      const now = new Date().toISOString()
      let updated = null
      setAthletes((current) =>
        current.map((item) => {
          const notices = item.profileNotices ?? []
          const found = notices.find((entry) => entry.id === noticeId)
          if (!found) return item
          updated = { ...found, readAt: found.readAt ?? now, dismissedAt: now }
          return {
            ...item,
            profileNotices: notices.map((entry) => (entry.id === noticeId ? updated : entry)),
          }
        }),
      )
      return updated
    }
    const { notice } = await dismissAthleteProfileNoticeRequest(noticeId)
    applyLocalProfileNotice(notice.athleteId, notice)
    return notice
  }, [applyLocalProfileNotice, session])

  const createAccessRoleAction = useCallback(
    async (draft) => {
      let createdRole
      let activityEntry

      if (isDemoSession(session)) {
        const normalizedName = draft.name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
        const key = `custom_${normalizedName || crypto.randomUUID().slice(0, 8)}`
        createdRole = {
          id: key,
          key,
          name: draft.name.trim(),
          description: draft.description?.trim() ?? '',
          baseRole: 'operador_plu_arg',
          isSystem: false,
          isProtected: false,
          assignableByAdmin: true,
          active: true,
          permissions: [...(draft.permissionKeys ?? [])],
          userCount: 0,
          canAssign: true,
          canManagePermissions: true,
        }
        activityEntry = {
          id: `demo-role-created-${Date.now()}`,
          action: 'access_role.created',
          roleId: createdRole.id,
          roleName: createdRole.name,
          actorName: session?.name ?? session?.email ?? null,
          createdAt: new Date().toISOString(),
          addedPermissions: [...createdRole.permissions],
          removedPermissions: [],
        }
      } else {
        const response = await createAccessRoleRequest(draft)
        createdRole = response.role
        activityEntry = response.activity
      }

      setAccessRoles((current) => [
        ...current.filter((role) => role.id !== createdRole.id),
        createdRole,
      ])
      if (activityEntry) {
        setRoleActivity((current) =>
          [activityEntry, ...current.filter((item) => item.id !== activityEntry.id)].slice(0, 20),
        )
      }
      return createdRole
    },
    [session],
  )

  const updateAccessRolePermissionsAction = useCallback(
    async (roleId, permissionKeys) => {
      let updatedRole
      let activityEntry
      const currentRole = accessRoles.find((role) => role.id === roleId)
      if (!currentRole) throw new Error('El rol seleccionado no existe.')

      if (isDemoSession(session)) {
        updatedRole = { ...currentRole, permissions: [...permissionKeys] }
        const beforePermissions = new Set(currentRole.permissions ?? [])
        const afterPermissions = new Set(permissionKeys)
        activityEntry = {
          id: `demo-role-updated-${Date.now()}`,
          action: 'access_role.permissions_updated',
          roleId: updatedRole.id,
          roleName: updatedRole.name,
          actorName: session?.name ?? session?.email ?? null,
          createdAt: new Date().toISOString(),
          addedPermissions: permissionKeys.filter(
            (permissionKey) => !beforePermissions.has(permissionKey),
          ),
          removedPermissions: [...beforePermissions].filter(
            (permissionKey) => !afterPermissions.has(permissionKey),
          ),
        }
      } else {
        const response = await updateAccessRolePermissionsRequest(roleId, permissionKeys)
        updatedRole = response.role
        activityEntry = response.activity
      }

      setAccessRoles((current) =>
        current.map((role) => (role.id === updatedRole.id ? updatedRole : role)),
      )
      setSession((current) => {
        if (!current || current.roleKey !== updatedRole.key) return current
        return {
          ...current,
          permissions: updatedRole.permissions,
          roleLabel: updatedRole.name,
        }
      })
      if (activityEntry) {
        setRoleActivity((current) =>
          [activityEntry, ...current.filter((item) => item.id !== activityEntry.id)].slice(0, 20),
        )
      }
      return updatedRole
    },
    [accessRoles, session, setSession],
  )

  const deleteMembershipAction = useCallback(
    async (membershipId) => {
      if (!hasPermission(session, 'admin.memberships.delete')) {
        throw new Error('Sin permisos para eliminar afiliaciones.')
      }
      const applyLocalRemoval = () =>
        setMemberships((current) => current.filter((item) => item.id !== membershipId))
      if (isDemoSession(session)) {
        applyLocalRemoval()
        return { id: membershipId }
      }
      const { deletedMembership } = await deleteMembershipRequest(membershipId)
      applyLocalRemoval()
      void refreshAthleteData({ silent: true })
      publishAthleteSnapshotInvalidation()
      return deletedMembership
    },
    [refreshAthleteData, session],
  )

  const deleteRegistrationAction = useCallback(
    async (registrationId) => {
      if (!hasPermission(session, 'admin.registrations.delete')) {
        throw new Error('Sin permisos para eliminar inscripciones.')
      }
      const applyLocalRemoval = () =>
        setRegistrations((current) => current.filter((item) => item.id !== registrationId))
      if (isDemoSession(session)) {
        applyLocalRemoval()
        return { id: registrationId }
      }
      const { deletedRegistration } = await deleteRegistrationRequest(registrationId)
      applyLocalRemoval()
      void refreshAthleteData({ silent: true })
      publishAthleteSnapshotInvalidation()
      return deletedRegistration
    },
    [refreshAthleteData, session],
  )

  const setRegistrationPublicVisibilityAction = useCallback(
    async (registrationId, publicVisible) => {
      if (!hasPermission(session, 'admin.registrations.write')) {
        throw new Error('Sin permisos para administrar la visibilidad de inscripciones.')
      }
      const eventSlug = registrations.find((item) => item.id === registrationId)?.eventSlug
      const apply = (registration) =>
        setRegistrations((current) =>
          current.map((item) =>
            item.id === registrationId
              ? { ...item, publicVisible: registration.publicVisible }
              : item,
          ),
        )
      if (isDemoSession(session)) {
        const registration = { id: registrationId, publicVisible }
        apply(registration)
        return registration
      }
      const { registration } = await setRegistrationPublicVisibilityRequest(
        registrationId,
        publicVisible,
      )
      apply(registration)
      if (eventSlug) invalidateEventRegistrationSummary(eventSlug)
      return registration
    },
    [registrations, session],
  )

  const updateAccessRoleStatusAction = useCallback(
    async (roleId, active) => {
      const currentRole = accessRoles.find((role) => role.id === roleId)
      if (!currentRole) throw new Error('El rol seleccionado no existe.')
      const response = isDemoSession(session)
        ? { role: { ...currentRole, active }, activity: null }
        : await updateAccessRoleStatusRequest(roleId, active)
      setAccessRoles((current) =>
        current.map((role) => (role.id === roleId ? response.role : role)),
      )
      return response.role
    },
    [accessRoles, session],
  )

  const createSecurityUserAction = useCallback(async (draft) => {
    const result = await createSecurityUserRequest(draft)
    const { user } = result
    setUsers((current) => [
      { id: user.id, name: user.name, email: user.email, role: user.role },
      ...current.filter((item) => item.id !== user.id),
    ])
    return result
  }, [])

  const createSecurityUsersBulkAction = useCallback(async (draft) => {
    const { created, skipped } = await createSecurityUsersBulkRequest(draft)
    if (created.length) {
      setUsers((current) => [
        ...created.map(({ user }) => ({
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
        })),
        ...current.filter((item) => !created.some(({ user }) => user.id === item.id)),
      ])
    }
    return { created, skipped }
  }, [])

  const deactivateAllSecurityUsersAction = useCallback(async (eventId) => {
    const { deactivated } = await deactivateAllSecurityUsersRequest(eventId)
    return deactivated
  }, [])

  // Listado real (Prisma) de cuentas seguridad_plu_arg de un evento puntual
  // -- vive fuera de `users` a propósito: ese array es un cache local
  // ligero (ver getInitialUsers) que no refleja lo que hay en el backend
  // para este rol, así que el panel de "Seguridad" de cada evento pide su
  // propia lista en vez de confiar en `users`.
  const listSecurityUsersForEventAction = useCallback(
    async (eventId) => {
      if (isDemoSession(session)) {
        return users.filter((user) => user.role === 'seguridad_plu_arg' && user.eventId === eventId)
      }

      const { users: securityUsers } = await listSecurityUsersRequest(eventId)
      return securityUsers
    },
    [session, users],
  )

  // Informe de errores de escaneo para el panel de detección del evento
  // (admin.audit.read, no admin.checkin.execute -- ver server/routes/tickets.js).
  // Nunca se llama desde la sesión demo: no hay evento real para el que
  // pedirle un informe al backend.
  const getEventScanReportAction = useCallback(
    async (eventSlug, options) => {
      if (isDemoSession(session)) {
        return {
          summary: { total: 0, admitted: 0, rejected: 0, byOutcome: [] },
          byGate: [],
          byHour: [],
          repeated: [],
          recent: [],
        }
      }
      return getEventScanReport(eventSlug, options)
    },
    [session],
  )

  // Excepción individual de acceso sobre una entrada ya emitida (nunca
  // reemite el QR). Sin sesión demo: no hay ticketId real contra el que
  // llamar al backend.
  const setTicketAccessOverrideAction = useCallback(
    async (ticketId, override) => {
      if (isDemoSession(session)) {
        throw new Error('La excepción de acceso no está disponible en la sesión de demostración.')
      }
      const { ticket } = await setTicketAccessOverrideRequest(ticketId, override)
      setTickets((current) => current.map((item) => (item.id === ticket.id ? ticket : item)))
      return ticket
    },
    [session],
  )

  const updateSecurityUserStatusAction = useCallback(async (userId, status) => {
    const { user } = await updateSecurityUserStatusRequest(userId, status)
    return user
  }, [])

  const updateSecurityUserProfileAction = useCallback(async (userId, changes) => {
    const { user, emailChanged } = await updateSecurityUserProfileRequest(userId, changes)
    return { user, emailChanged }
  }, [])

  const createSecurityAccessLinkAction = useCallback(
    (
      userId,
      { sendEmail = false, expiresAt, rotate = false, resetPassword = false, read = false } = {},
    ) =>
      read
        ? getSecurityAccessLinkRequest(userId)
        : createSecurityAccessLinkRequest(userId, { sendEmail, expiresAt, rotate, resetPassword }),
    [],
  )

  // Zonas de seguridad del evento. Todas devuelven la lista completa de zonas
  // ya recalculada por el backend: el panel no reconstruye el reparto a mano
  // después de cada cambio, que es donde se desincronizaba.
  const listSecurityZonesAction = useCallback(async (eventId) => {
    const { zones } = await listSecurityZonesRequest(eventId)
    return zones
  }, [])

  const createSecurityZoneAction = useCallback(async (zone) => {
    const { zones } = await createSecurityZoneRequest(zone)
    return zones
  }, [])

  const updateSecurityZoneAction = useCallback(async (zoneId, zone) => {
    const { zones } = await updateSecurityZoneRequest(zoneId, zone)
    return zones
  }, [])

  const deleteSecurityZoneAction = useCallback(async (zoneId) => {
    const { zones } = await deleteSecurityZoneRequest(zoneId)
    return zones
  }, [])

  const presetSecurityZonesAction = useCallback(async ({ eventId, eventSlug }) => {
    const { zones } = await presetSecurityZonesRequest({ eventId, eventSlug })
    return zones
  }, [])

  const assignSecurityZoneAction = useCallback(async (userId, zoneId) => {
    const { zones } = await assignSecurityZoneRequest(userId, zoneId)
    return zones
  }, [])

  // El acceso de puerta mantiene el alcance de evento en la sesión de Express.
  const loginWithGateToken = useCallback(
    async (credential) => {
      const { user } = await securityGateRequest(credential)
      setSession(user)
      return user
    },
    [setSession],
  )

  const login = useCallback(
    async (credentialsOrAccountType) => {
      if (env.demoMode && credentialsOrAccountType === 'athlete') {
        const demoAthleteSession = {
          role: 'athlete_plu',
          athleteId: 'ath-001',
          name: 'Martina Rivas',
          email: 'martina.rivas@example.com',
        }
        setSession(demoAthleteSession)
        return demoAthleteSession
      }

      if (env.demoMode && credentialsOrAccountType === 'admin') {
        const demoAdminSession = {
          id: 'demo-admin',
          role: 'admin_plu_arg',
          name: 'Admin Demo',
          email: 'demo@pluarg.com.ar',
        }
        setSession(demoAdminSession)
        return demoAdminSession
      }

      if (typeof credentialsOrAccountType === 'object') {
        const emailRaw = String(credentialsOrAccountType.email ?? '')
          .trim()
          .toLowerCase()
        const email = emailRaw === 'demo' ? 'demo@pluarg.com.ar' : emailRaw
        const password = String(credentialsOrAccountType.password ?? '')

        if (env.demoMode && email === 'demo@pluarg.com.ar' && password === '123') {
          // Desde /evento/:slug/seguridad, demo entra como personal de puerta
          // del evento (no como admin del panel).
          const eventSlug = String(credentialsOrAccountType.eventSlug ?? '').trim()
          if (eventSlug) {
            const demoSecuritySession = {
              id: 'demo-security',
              role: 'seguridad_plu_arg',
              name: 'Seguridad Demo',
              email: 'demo@pluarg.com.ar',
              eventId: `demo-event-${eventSlug}`,
              eventSlug,
            }
            setSession(demoSecuritySession)
            return demoSecuritySession
          }

          const demoAdminSession = {
            id: 'demo-admin',
            role: 'admin_plu_arg',
            name: 'Admin Demo',
            email: 'demo@pluarg.com.ar',
          }
          setSession(demoAdminSession)
          return demoAdminSession
        }

        if (
          env.demoMode &&
          (emailRaw === 'demo2' || email === 'demo2@pluarg.com.ar') &&
          password === '123'
        ) {
          setMemberships((current) =>
            current.map((membership) =>
              membership.athleteId === 'ath-001' && membership.year === '2026'
                ? {
                    ...membership,
                    status: 'pendiente_pago',
                    paymentStatus: 'pendiente_pago',
                    mercadoPagoRef: '',
                  }
                : membership,
            ),
          )
          setAthletes((current) =>
            current.map((athlete) =>
              athlete.id === 'ath-001' ? { ...athlete, status: 'registrado' } : athlete,
            ),
          )
          const demoAthleteSession = {
            id: 'demo-athlete',
            role: 'athlete_plu',
            athleteId: 'ath-001',
            demoUnAffiliated: true,
            name: 'Martina Rivas',
            email: 'martina.rivas@example.com',
          }
          setSession(demoAthleteSession)
          return demoAthleteSession
        }

        if (
          env.demoMode &&
          (emailRaw === 'demo3' || email === 'demo3@pluarg.com.ar') &&
          password === '123'
        ) {
          const demoPluSession = {
            id: 'demo-plu-usa',
            role: 'operador_plu_arg',
            roleKey: 'plu_arg',
            roleLabel: 'PLU',
            permissions: getDefaultPermissionsForRole('plu_arg'),
            name: 'Equipo PLU',
            email: 'demo3@pluarg.com.ar',
          }
          setSession(demoPluSession)
          return demoPluSession
        }

        // La cuenta de seguridad SÃ pasa por el backend real (mÃ¡s abajo, loginRequest):
        // necesita una sesión de verdad porque el check-in muta datos reales en Postgres,
        // a diferencia del resto de la demo que vive en localStorage.
      }

      // «Entrar con un código por mail»: sólo cuentas de atleta, así que va
      // directo a su ruta sin probar antes el login de staff.
      if (typeof credentialsOrAccountType === 'object' && credentialsOrAccountType?.code) {
        const { user } = await verifyAthleteLoginCode(credentialsOrAccountType)
        setSession(user)
        markSignedIn(sessionDisplayName(user ?? {}, { short: true }))
        return user
      }

      try {
        const { user, supabaseAuth } = await loginRequest(credentialsOrAccountType)
        setSession(user)
        markSignedIn(sessionDisplayName(user ?? {}, { short: true }))
        await establishSupabaseSession(supabaseAuth)
        return user
      } catch (error) {
        // 429 además de 401: el login de staff se prueba primero en cada
        // intento, así que si su limiter se agota (por ejemplo, muchos atletas
        // detrás del mismo NAT) no puede bloquear el login de atleta, que
        // tiene su propio cupo. Desde la puerta, un 429 o un acceso vencido se
        // muestran tal cual (shouldTryAthleteLogin).
        if (!shouldTryAthleteLogin(error, credentialsOrAccountType)) throw error
        // Cuenta de puerta con la clave correcta: la misma persona puede tener
        // cuenta de atleta con ese mail y esa clave, así que se prueba igual.
        // Si eso tampoco entra, manda el aviso de "cuenta de puerta" (que dice
        // a dónde ir), no el "credenciales inválidas" del atleta.
        const doorScope = error?.body?.code === 'event_scope_mismatch' ? error : null
        try {
          const { user } = await loginAthleteSession(credentialsOrAccountType)
          setSession(user)
          markSignedIn(sessionDisplayName(user ?? {}, { short: true }))
          return user
        } catch (athleteError) {
          throw doorScope ?? athleteError
        }
      }
    },
    [setSession],
  )

  const logout = useCallback(
    async ({ notify = true, preserveOfflineQueue = false } = {}) => {
      const currentSession = session
      logoutEpochRef.current += 1
      logoutInFlightRef.current = true
      setSession(null)
      adminSnapshotEtagRef.current = null
      athleteSnapshotEtagRef.current = null
      athleteDataLoadedRef.current = false
      // El nombre del toast se captura antes de limpiar la sesión: el aviso
      // tiene que decir quién salió, no un genérico.
      if (notify) markSignedOut(sessionDisplayName(currentSession ?? {}, { short: true }))
      // La copia del QR para usar sin señal tampoco se queda: el teléfono
      // puede ser prestado (src/lib/offlinePassCopy.js).
      clearOfflinePassCopy()
      // Las listas de la puerta (nombre y DNI) no se quedan en el equipo al salir.
      // Quien vuelve a entrar para sincronizar una cola no tiene que perderla.
      if (!preserveOfflineQueue) {
        void import('../lib/offlineCheckinDb.js')
          .then((offlineDb) => offlineDb.purgeOfflineCheckinData())
          .catch(() => {})
      }

      try {
        if (!isDemoSession(currentSession) && currentSession) {
          // Con el puente staff↔atleta pueden coexistir ambas cookies: limpiar las dos.
          await logoutAthleteSession().catch((error) => {
            if (error?.status !== 401) console.warn('No se pudo cerrar la sesion de atleta.', error)
          })

          if (currentSession.role !== 'athlete_plu' || currentSession.staffAvailable) {
            if (isSupabaseConfigured) {
              const supabase = await getSupabaseClient()
              await supabase.auth.signOut().catch(() => {})
            }

            try {
              await logoutRequest()
            } catch (error) {
              if (error.status !== 401) {
                console.warn('No se pudo cerrar la sesion del servidor.', error)
              }
            }

            if (oauth.configured && oauth.isAuthenticated) {
              await oauth.logout()
            }
          }
        }
      } finally {
        logoutInFlightRef.current = false
      }
    },
    [oauth, session, setSession],
  )

  // Sesión en memoria que la cookie ya no respalda. No avisa: no fue un
  // cierre pedido por la persona. El epoch impide que un probe viejo la reviva.
  const clearInvalidSession = useCallback(() => {
    if (!sessionRef.current) return
    logoutEpochRef.current += 1
    setSession(null)
  }, [setSession])

  /**
   * Staff autenticado → modo atleta (afiliación / inscripción) sin segunda cuenta.
   * Conserva plu_session; emite plu_athlete_session.
   */
  const enterAthleteContext = useCallback(async () => {
    const current = sessionRef.current
    if (!current) {
      throw new ApiError('Tenés que iniciar sesión.', { status: 401 })
    }
    if (current.role === 'athlete_plu') {
      return { ...current, staffAvailable: Boolean(current.staffAvailable) }
    }
    if (!isStaffSession(current)) {
      throw new ApiError('Esta cuenta no puede abrir el flujo de atleta.', { status: 403 })
    }

    if (env.demoMode || isDemoSession(current)) {
      const demoAthleteSession = {
        id: 'demo-athlete-from-staff',
        role: 'athlete_plu',
        athleteId: 'ath-001',
        staffAvailable: true,
        name: current.name ?? 'Staff PLU',
        email: current.email,
      }
      setSession(demoAthleteSession)
      return demoAthleteSession
    }

    const { user } = await createStaffAthleteSessionRequest()
    const athleteSession = { ...user, staffAvailable: true }
    setSession(athleteSession)

    try {
      const snapshot = await fetchAthleteSession()
      if (snapshot.user) {
        setAthletes(snapshot.athlete ? [snapshot.athlete] : [])
        setMemberships(snapshot.memberships)
        setRegistrations(snapshot.registrations)
        setPayments(snapshot.payments)
        setSession({
          ...athleteSession,
          name: snapshot.user.name ?? athleteSession.name,
          photoUrl: snapshot.user.photoUrl ?? null,
        })
      }
    } catch (error) {
      console.warn('No se pudo cargar el snapshot del atleta tras el puente.', error)
    }

    return athleteSession
  }, [setSession])

  /** Vuelve al panel staff sin cerrar la cookie de atleta. */
  const returnToStaffContext = useCallback(async () => {
    const current = sessionRef.current
    if (env.demoMode || isDemoSession(current)) {
      const demoAdminSession = {
        id: 'demo-admin',
        role: 'admin_maximal',
        roleKey: 'admin_maximal',
        name: current?.name ?? 'Admin Maximal',
        email: current?.email ?? 'admin@pluarg.com',
        permissions: getDefaultPermissionsForRole('admin_maximal'),
      }
      setSession(demoAdminSession)
      return demoAdminSession
    }

    const { user } = await meRequest()
    if (!user) {
      throw new ApiError('No hay sesión de staff activa.', { status: 401 })
    }
    setSession(user)
    return user
  }, [setSession])

  const handleApprovePayment = useCallback(
    async (paymentId, { overrideReason, checklist } = {}) => {
      if (!hasPermission(session, 'admin.payments.approve')) {
        return { error: 'Sin permisos para aprobar pagos.' }
      }
      try {
        const { order, membership, registration } = await approveAthletePaymentOrderRequest(
          paymentId,
          { overrideReason, checklist },
        )
        setPayments((c) =>
          c.map((p) =>
            p.id === paymentId ? { ...p, status: order.status, reference: order.reference } : p,
          ),
        )

        // Los emails de aprobación (comprobante, afiliación activa,
        // inscripción confirmada) los manda el backend dentro del mismo
        // endpoint, con registro en `transactional_email_logs`. Acá solo se
        // refleja el nuevo estado en la UI.
        if (membership) {
          setMemberships((c) => c.map((m) => (m.id === membership.id ? membership : m)))
          setAthletes((c) =>
            c.map((a) => (a.id === membership.athleteId ? { ...a, status: 'afiliado_activo' } : a)),
          )
        }

        if (registration) {
          setRegistrations((c) =>
            c.map((r) =>
              r.id === registration.id
                ? { ...r, status: registration.status, paymentStatus: order.status }
                : r,
            ),
          )
        }

        setCreatedOrder((c) => (c?.paymentId === paymentId ? { ...c, status: order.status } : c))
        publishAthleteSnapshotInvalidation()

        return { order, membership, registration }
      } catch (error) {
        console.error('handleApprovePayment:', error)
        return { error: error?.message ?? 'No se pudo aprobar el pago.', code: error?.body?.code }
      }
    },
    [session],
  )

  // Rechazo de comprobante: la orden queda en 'rechazado' (mismo estado
  // terminal que usa Mercado Pago) y el socio puede iniciar una orden nueva.
  const handleRejectPayment = useCallback(
    async (paymentId, reason) => {
      if (!hasPermission(session, 'admin.payments.approve')) {
        return { error: 'Sin permisos para rechazar pagos.' }
      }
      try {
        const { order } = await rejectAthletePaymentOrderRequest(paymentId, reason)
        setPayments((c) =>
          c.map((p) =>
            p.id === paymentId ? { ...p, status: order.status, reference: order.reference } : p,
          ),
        )
        setCreatedOrder((c) => (c?.paymentId === paymentId ? { ...c, status: order.status } : c))
        return { order }
      } catch (error) {
        console.error('handleRejectPayment:', error)
        return { error: error?.message ?? 'No se pudo rechazar el pago.', code: error?.body?.code }
      }
    },
    [session],
  )

  // Acreditación manual de una orden que el proveedor dio por perdida. Refleja
  // exactamente lo mismo que `handleApprovePayment` porque el backend devuelve
  // la misma forma; la diferencia está en qué órdenes acepta, no en el efecto.
  const handleForceSettlePayment = useCallback(
    async (paymentId, { reason, reference } = {}) => {
      if (!hasPermission(session, 'admin.payments.approve')) {
        return { error: 'Sin permisos para acreditar pagos.' }
      }
      try {
        const { order, membership, registration, duplicate } =
          await forceSettleAthletePaymentOrderRequest(paymentId, { reason, reference })
        setPayments((c) =>
          c.map((p) =>
            p.id === paymentId ? { ...p, status: order.status, reference: order.reference } : p,
          ),
        )

        if (membership) {
          setMemberships((c) => c.map((m) => (m.id === membership.id ? membership : m)))
          setAthletes((c) =>
            c.map((a) => (a.id === membership.athleteId ? { ...a, status: 'afiliado_activo' } : a)),
          )
        }

        if (registration) {
          setRegistrations((c) =>
            c.map((r) =>
              r.id === registration.id
                ? { ...r, status: registration.status, paymentStatus: order.status }
                : r,
            ),
          )
        }

        setCreatedOrder((c) => (c?.paymentId === paymentId ? { ...c, status: order.status } : c))
        publishAthleteSnapshotInvalidation()

        return { order, membership, registration, duplicate }
      } catch (error) {
        console.error('handleForceSettlePayment:', error)
        return { error: error?.message ?? 'No se pudo acreditar el pago.', code: error?.body?.code }
      }
    },
    [session],
  )

  // Corrección manual del estado de una inscripción (confirmar, observar o
  // cancelar) sin tener que borrarla y volver a crearla.
  const setRegistrationStatusAction = useCallback(
    async (registrationId, status, reason) => {
      if (!hasPermission(session, 'admin.registrations.write')) {
        return { error: 'Sin permisos para editar inscripciones.' }
      }
      try {
        const { registration, duplicate } = await setRegistrationStatusRequest(
          registrationId,
          status,
          reason,
        )
        if (registration) {
          setRegistrations((current) =>
            current.map((item) =>
              item.id === registration.id ? { ...item, status: registration.status } : item,
            ),
          )
        }
        // Releer el snapshot evita que la tabla quede mostrando el estado
        // anterior cuando la RPC aplicó efectos vinculados al pago.
        void refreshAthleteData({ silent: true })
        publishAthleteSnapshotInvalidation()
        return { registration, duplicate }
      } catch (error) {
        if (error instanceof ApiError) return { error: error.message }
        return { error: error?.message ?? 'No se pudo cambiar el estado de la inscripción.' }
      }
    },
    [refreshAthleteData, session],
  )

  // Corrección masiva: mismo motivo para varias inscripciones a la vez (ej.
  // vaciar de un lote las que quedaron sin completar el pago).
  const bulkSetRegistrationStatusAction = useCallback(
    async (registrationIds, status, reason) => {
      if (!hasPermission(session, 'admin.registrations.write')) {
        return { error: 'Sin permisos para editar inscripciones.' }
      }
      try {
        const response = await bulkSetRegistrationStatusRequest(registrationIds, status, reason)
        // Releer el snapshot entero: la RPC pudo tocar división/categoría/pago
        // vinculado por fila, y actualizar cada una a mano en memoria arrastra
        // el mismo riesgo de desalineación que ya se evitó en la corrección
        // individual.
        void refreshAthleteData({ silent: true })
        publishAthleteSnapshotInvalidation()
        return response
      } catch (error) {
        if (error instanceof ApiError) return { error: error.message }
        return { error: error?.message ?? 'No se pudo cambiar el estado de las inscripciones.' }
      }
    },
    [refreshAthleteData, session],
  )

  // Aviso manual por mail a inscripciones canceladas. No muta el padrón local:
  // mandar un mail no cambia el estado de nada, solo informa.
  const notifyRegistrationsAction = useCallback(
    async (registrationIds, { type, message } = {}) => {
      if (!hasPermission(session, 'admin.registrations.write')) {
        return { error: 'Sin permisos para avisar a inscripciones.' }
      }
      try {
        return await notifyEventRegistrationsRequest(registrationIds, { type, message })
      } catch (error) {
        if (error instanceof ApiError) return { error: error.message }
        return { error: error?.message ?? 'No se pudo enviar el aviso.' }
      }
    },
    [session],
  )

  // Vista previa del mail de aviso, sin mandar nada. Mismo permiso que
  // enviarlo: quien no puede avisar tampoco necesita ver el borrador.
  const previewRegistrationNotificationAction = useCallback(
    async (registrationId, { type, message } = {}) => {
      if (!hasPermission(session, 'admin.registrations.write')) {
        return { error: 'Sin permisos para avisar a inscripciones.' }
      }
      try {
        return await previewRegistrationNotificationRequest(registrationId, { type, message })
      } catch (error) {
        if (error instanceof ApiError) return { error: error.message }
        return { error: error?.message ?? 'No se pudo generar la vista previa.' }
      }
    },
    [session],
  )

  // Activación/baja manual desde el panel. El servidor vuelve a validar el
  // permiso y audita al responsable; este chequeo solo evita ofrecer una
  // acción que iba a rebotar.
  const setMembershipStatusAction = useCallback(
    async (membershipId, status, { reason, channel } = {}) => {
      if (!hasPermission(session, 'admin.memberships.write')) {
        return { error: 'Sin permisos para editar afiliaciones.' }
      }
      try {
        const { membership } = await setMembershipStatusRequest(membershipId, status, {
          reason,
          channel,
        })
        setMemberships((current) =>
          current.map((item) => (item.id === membership.id ? { ...item, ...membership } : item)),
        )
        // El estado del atleta lo recalcula la RPC (afiliado_activo/registrado),
        // así que se refleja el padrón entero en vez de adivinarlo acá.
        void refreshAthleteData({ silent: true })
        publishAthleteSnapshotInvalidation()
        return { membership }
      } catch (error) {
        if (error instanceof ApiError) return { error: error.message, code: error.body?.code }
        throw error
      }
    },
    [refreshAthleteData, session],
  )

  /**
   * Post-asignación de grilla. El día y la tanda viven en la inscripción y
   * salen en el snapshot del panel, que es la misma proyección que alimenta la
   * columna de grilla y lo que ve seguridad al escanear el QR: se relee entero
   * en vez de parchear las filas tocadas, porque la RPC descarta las canceladas
   * y las de otro evento y el resultado real puede no ser el pedido.
   */
  const handleScheduleAssigned = useCallback(
    () => refreshAthleteData({ silent: true }),
    [refreshAthleteData],
  )

  const activateDemoMembership = useCallback(
    (athleteId) => {
      const athlete = athletes.find((item) => item.id === athleteId)
      if (!athlete) return { error: 'No se encontró el perfil del atleta.' }

      const memberCode = `PLU-ARG-2026-${athlete.id.replace('ath-', '')}`
      const membershipPatch = {
        athleteId,
        year: '2026',
        status: 'activa',
        startDate: new Date().toISOString().slice(0, 10),
        expirationDate: '2027-01-31',
        memberCode,
        paymentStatus: 'aprobado',
        mercadoPagoRef: `DEMO-AFIL-${Date.now()}`,
      }

      setMemberships((current) => {
        const existing = current.find(
          (membership) => membership.athleteId === athleteId && membership.year === '2026',
        )
        if (existing) {
          return current.map((membership) =>
            membership.id === existing.id ? { ...membership, ...membershipPatch } : membership,
          )
        }

        return [
          {
            id: `mem-demo-${athleteId}`,
            ...membershipPatch,
          },
          ...current,
        ]
      })
      setAthletes((current) =>
        current.map((item) =>
          item.id === athleteId ? { ...item, status: 'afiliado_activo' } : item,
        ),
      )
      return { success: true }
    },
    [athletes],
  )

  const cancelDemoMembership = useCallback((athleteId) => {
    setMemberships((current) =>
      current.map((membership) =>
        membership.athleteId === athleteId && membership.year === '2026'
          ? {
              ...membership,
              status: 'pendiente_pago',
              paymentStatus: 'pendiente_pago',
              mercadoPagoRef: '',
            }
          : membership,
      ),
    )
    setAthletes((current) =>
      current.map((item) => (item.id === athleteId ? { ...item, status: 'registrado' } : item)),
    )
    return { success: true }
  }, [])

  const saveMembershipFileAction = useCallback(async (athleteId, file) => {
    try {
      const { athlete } = await saveMembershipFileRequest(file)
      setAthletes((current) =>
        current.map((item) =>
          item.id === athleteId
            ? {
                ...item,
                fullName: athlete.fullName ?? item.fullName,
                documentId: athlete.documentId ?? item.documentId,
                birthDate: athlete.birthDate ?? item.birthDate,
                sex: athlete.sex ?? item.sex,
                phone: athlete.phone ?? item.phone,
                country: athlete.country ?? item.country,
                province: athlete.province ?? item.province,
                city: athlete.city ?? item.city,
              }
            : item,
        ),
      )
      return { athlete }
    } catch (error) {
      if (error instanceof ApiError) return { error: error.message, code: error.body?.code ?? null }
      return { error: 'No se pudo guardar la ficha. Intentá de nuevo.' }
    }
  }, [])

  const updateAthleteProfileAction = useCallback(async (athleteId, updates) => {
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    if (!emailPattern.test(updates.email ?? '')) {
      return { error: 'Email inválido.' }
    }

    try {
      const { athlete } = await updateAthleteProfileRequest(athleteId, updates)
      setAthletes((current) =>
        current.map((item) => (item.id === athleteId ? mergeAthleteUpdate(item, athlete) : item)),
      )
      return { athlete }
    } catch (error) {
      if (error instanceof ApiError) return { error: error.message }
      throw error
    }
  }, [])

  // "¿Quién es tu entrenador/a?" desde el aviso de Mi cuenta.
  const saveMyCoachAction = useCallback(async (athleteId, coach) => {
    try {
      const fields = await saveMyCoachRequest(coach)
      setAthletes((current) =>
        current.map((item) => (item.id === athleteId ? { ...item, ...fields } : item)),
      )
      return { coach: fields }
    } catch (error) {
      if (error instanceof ApiError) return { error: error.message }
      return { error: 'No se pudo guardar. Intentá de nuevo.' }
    }
  }, [])

  const updateAthletePhotoAction = useCallback(async (athleteId, file) => {
    try {
      const { storagePath } = await uploadAthletePhoto(athleteId, file)
      const { athlete } = await registerAthletePhotoRequest(athleteId, storagePath)
      setAthletes((current) =>
        current.map((item) => (item.id === athleteId ? mergeAthleteUpdate(item, athlete) : item)),
      )
      return { athlete }
    } catch (error) {
      if (error instanceof ApiError) return { error: error.message }
      reportClientError(error, { action: 'photo-upload' })
      throw error
    }
  }, [])

  const uploadAthleteDocumentAction = useCallback(async (athleteId, kind, file) => {
    try {
      const uploaded = await uploadAthleteDocument(kind, file)
      const row = uploaded?.document ?? {}
      setAthletes((current) =>
        current.map((item) => {
          if (item.id !== athleteId) return item
          const documents = (item.documents ?? []).filter((entry) => entry.kind !== kind)
          return {
            ...item,
            documents: [
              ...documents,
              {
                kind: row.kind ?? kind,
                contentType: row.content_type ?? row.contentType ?? file.type,
                sizeBytes: row.size_bytes ?? row.sizeBytes ?? file.size,
                originalName: row.original_name ?? row.originalName ?? file.name,
                uploadedAt: row.uploaded_at ?? row.uploadedAt ?? new Date().toISOString(),
              },
            ],
          }
        }),
      )
      return { ok: true }
    } catch (error) {
      if (error instanceof ApiError) return { error: error.message }
      return { error: 'No se pudo subir el documento. Intentá de nuevo.' }
    }
  }, [])

  const removeAthletePhotoAction = useCallback(async (athleteId) => {
    try {
      const { athlete } = await registerAthletePhotoRequest(athleteId, null)
      setAthletes((current) =>
        current.map((item) => (item.id === athleteId ? mergeAthleteUpdate(item, athlete) : item)),
      )
      return { athlete }
    } catch (error) {
      if (error instanceof ApiError) return { error: error.message }
      throw error
    }
  }, [])

  const exportAdminCsv = useCallback(
    async ({ eventSlug = null, format = 'csv' } = {}) => {
      if (!hasPermission(session, 'admin.exports.admin')) return { ok: false }

      const runLocal = () => {
        const scopedRegistrations = eventSlug
          ? registrations.filter(
              (item) => item.eventSlug === eventSlug || item.event === eventSlug,
            )
          : registrations
        const rows = buildAdminExportRows(scopedRegistrations, athletes, memberships, payments)
        if (!rows.length) {
          notifyError('No hay datos para exportar con esos filtros.')
          return { ok: false, empty: true }
        }
        const suffix = eventSlug
          ? `-${String(eventSlug).replaceAll(/[^a-z0-9-]+/gi, '-').toLowerCase()}`
          : ''
        createCsv(`plu-arg-admin-export${suffix}.csv`, rows)
        notifySuccess('Exportación descargada.')
        return { ok: true }
      }

      if (env.demoMode || isDemoSession(session)) return runLocal()

      try {
        const result = await downloadAdminExport({ type: 'admin', format, eventSlug })
        downloadBlob(result.blob, result.filename)
        if (result.truncated) {
          notifySuccess(
            'Exportación descargada (parcial: hay más filas; filtrá por evento para el resto).',
          )
        } else {
          notifySuccess('Exportación descargada.')
        }
        return { ok: true, truncated: result.truncated }
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          notifyError(error.message || 'No hay datos para exportar con esos filtros.')
          return { ok: false, empty: true }
        }
        notifyError(error?.message ?? 'No se pudo generar el export.')
        return { ok: false, error }
      }
    },
    [athletes, memberships, payments, registrations, session],
  )

  const exportPluUsaCsv = useCallback(
    async ({ eventSlug = null, format = 'csv' } = {}) => {
      if (!hasPermission(session, 'admin.exports.plu_usa')) return { ok: false }

      const runLocal = () => {
        const scopedRegistrations = eventSlug
          ? registrations.filter(
              (item) => item.eventSlug === eventSlug || item.event === eventSlug,
            )
          : registrations
        const athleteIds = new Set(scopedRegistrations.map((item) => item.athleteId))
        const scopedAthletes = eventSlug
          ? athletes.filter((item) => athleteIds.has(item.id))
          : athletes
        const rows = buildPluUsaExportRows(scopedAthletes, memberships, scopedRegistrations)
        if (!rows.length) {
          notifyError('No hay datos para exportar con esos filtros.')
          return { ok: false, empty: true }
        }
        createCsv('plu-usa-export.csv', rows)
        notifySuccess('Exportación descargada.')
        return { ok: true }
      }

      if (env.demoMode || isDemoSession(session)) return runLocal()

      try {
        const result = await downloadAdminExport({ type: 'plu_usa', format, eventSlug })
        downloadBlob(result.blob, result.filename)
        if (result.truncated) {
          notifySuccess(
            'Exportación descargada (parcial: hay más filas; filtrá por evento para el resto).',
          )
        } else {
          notifySuccess('Exportación descargada.')
        }
        return { ok: true, truncated: result.truncated }
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          notifyError(error.message || 'No hay datos para exportar con esos filtros.')
          return { ok: false, empty: true }
        }
        notifyError(error?.message ?? 'No se pudo generar el export.')
        return { ok: false, error }
      }
    },
    [athletes, memberships, registrations, session],
  )

  const fetchLiftersReadiness = useCallback(
    async ({ eventSlug = null } = {}) => {
      if (!hasPermission(session, 'admin.exports.admin')) {
        return { error: 'Sin permisos para exportar.' }
      }
      if (env.demoMode || isDemoSession(session)) {
        const { buildLiftersExportRows, buildLiftersReadiness, validateLifterExport } = await import(
          '../../shared/liftersExport.js'
        )
        const scoped = eventSlug
          ? registrations.filter(
              (item) => item.eventSlug === eventSlug || item.event === eventSlug,
            )
          : registrations
        const rows = buildLiftersExportRows(scoped, athletes, memberships)
        return {
          readiness: buildLiftersReadiness(rows),
          exportCheck: validateLifterExport(rows),
          rows,
          truncated: false,
          event: null,
        }
      }
      try {
        return await fetchLiftersExportReadiness({ eventSlug })
      } catch (error) {
        return { error: error?.message ?? 'No se pudo calcular la completitud.' }
      }
    },
    [athletes, memberships, registrations, session],
  )

  const exportLiftersXls = useCallback(
    async ({ eventSlug = null, options = null } = {}) => {
      if (!hasPermission(session, 'admin.exports.admin')) return { ok: false }

      const { liftersExportOptionsToQuery } = await import('../lib/liftersExportStudio.js')
      const liftersQuery = options ? liftersExportOptionsToQuery(options) : null

      if (env.demoMode || isDemoSession(session)) {
        const {
          buildLiftersExportRows,
          buildLiftersReadiness,
          filterLiftersRowsByCompleteness,
          liftersImportColumnsMissing,
          serializeLiftersSpreadsheet,
          validateLifterExport,
        } = await import('../../shared/liftersExport.js')
        const scoped = eventSlug
          ? registrations.filter(
              (item) => item.eventSlug === eventSlug || item.event === eventSlug,
            )
          : registrations
        const liftersRows = buildLiftersExportRows(scoped, athletes, memberships)
        if (!liftersRows.length) {
          notifyError('No hay datos para exportar con esos filtros.')
          return { ok: false, empty: true }
        }
        const readiness = buildLiftersReadiness(liftersRows)
        const exportCheck = validateLifterExport(
          filterLiftersRowsByCompleteness(liftersRows, options?.rowFilter),
        )
        if (!exportCheck.valid) {
          notifyError('Hay atletas con datos que no se pueden exportar.')
          return { ok: false, error: exportCheck }
        }
        if (liftersImportColumnsMissing(options ?? {})) {
          notifyError('La plantilla de importación necesita todas las columnas.')
          return { ok: false, error: { code: 'LIFTERS_EXPORT_COLUMNS' } }
        }
        const xml = serializeLiftersSpreadsheet(liftersRows, 'Lifters', options ?? {})
        if (!xml) {
          notifyError('No hay filas para exportar con el filtro del studio.')
          return { ok: false, empty: true }
        }
        downloadBlob(
          new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' }),
          'lifters-export.xls',
        )
        const notes = []
        if (exportCheck.warnings) {
          notes.push(`${exportCheck.warnings} con peso por encima de la categoría`)
        }
        if (readiness.incomplete) notes.push(`${readiness.incomplete} con datos faltantes`)
        if (readiness.divisionMismatch) {
          notes.push(`${readiness.divisionMismatch} con división incorrecta`)
        }
        notifySuccess(
          notes.length
            ? `Exportación Lifters descargada (${notes.join('; ')}).`
            : 'Exportación Lifters descargada.',
        )
        return { ok: true, readiness }
      }

      try {
        const result = await downloadAdminExport({
          type: 'lifters',
          format: 'xls',
          eventSlug,
          liftersOptions: liftersQuery,
        })
        downloadBlob(result.blob, result.filename)
        const notes = []
        if (result.incomplete > 0) notes.push(`${result.incomplete} incompletas`)
        if (result.divisionMismatch > 0) {
          notes.push(`${result.divisionMismatch} con desajuste de división`)
        }
        notifySuccess(
          notes.length
            ? `Exportación Lifters descargada (${notes.join('; ')}).`
            : 'Exportación Lifters descargada.',
        )
        return {
          ok: true,
          incomplete: result.incomplete,
          divisionMismatch: result.divisionMismatch,
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          notifyError(error.message || 'No hay datos para exportar con esos filtros.')
          return { ok: false, empty: true }
        }
        notifyError(error?.message ?? 'No se pudo generar el export Lifters.')
        return { ok: false, error }
      }
    },
    [athletes, memberships, registrations, session],
  )

  /** Marca una escritura de eventos propia mientras dura (ver LOCAL_EVENTS_WRITE_ECHO_MS). */
  const trackLocalEventsWrite = useCallback(async (request) => {
    localEventsWriteRef.current.pending += 1
    try {
      return await request()
    } finally {
      localEventsWriteRef.current.pending -= 1
      localEventsWriteRef.current.finishedAt = Date.now()
    }
  }, [])

  const saveAdminEvent = useCallback(
    async (draft) => {
      if (!hasPermission(session, 'admin.events.write')) {
        return { error: 'Sin permisos para editar eventos.' }
      }

      if (isDemoSession(session)) {
        if (draft.id) {
          const result = updateAdminEvent(adminEvents, draft.id, draft)
          if (!result.event) return { error: 'No se encontró el evento.' }
          setAdminEvents(result.events)
          return { event: result.event, events: result.events }
        }

        const result = createAdminEvent(adminEvents, draft)
        setAdminEvents(result.events)
        return { event: result.event, events: result.events }
      }

      const sourceEvent = draft.id
        ? (adminEventsRef.current.find((event) => event.id === draft.id) ?? null)
        : null
      const result = await trackLocalEventsWrite(() => saveAdminEventRequest(draft, sourceEvent))
      setAdminEvents(result.events)
      setAdminEventsError(null)
      const savedSlug = result.event?.slug ?? sourceEvent?.slug ?? draft.slug
      if (savedSlug) invalidateTicketAvailability(savedSlug)
      return result
    },
    [adminEvents, adminEventsRef, session, setAdminEvents, trackLocalEventsWrite],
  )

  /**
   * Habilitar/deshabilitar y cambiar el estado desde la lista, sin abrir el
   * editor. Va por `setEventStateRequest` y no por `saveAdminEvent` porque el
   * upsert completo recrea días y tipos de entrada en cada pasada.
   *
   * La base puede devolver un estado distinto al pedido (reabrir un evento que
   * sigue lleno lo deja en `agotado`); se propaga `statusOverridden` para que
   * la pantalla lo explique en vez de mostrar un badge que no coincide con lo
   * que el operador acaba de elegir.
   */
  const setAdminEventState = useCallback(
    async (slug, changes) => {
      if (!hasPermission(session, 'admin.events.write')) {
        return { error: 'Sin permisos para editar eventos.' }
      }
      if (!slug) return { error: 'Falta el slug del evento.' }

      if (isDemoSession(session)) {
        let updated = null
        const events = adminEvents.map((event) => {
          if (event.slug !== slug) return event
          const next = {
            ...event,
            status: changes.status ?? event.status,
            published: changes.published ?? event.published,
            requiresMembership: changes.requiresMembership ?? event.requiresMembership,
            capacityProgressPublic:
              changes.capacityProgressPublic ?? event.capacityProgressPublic,
            registrationOpensAt:
              changes.registrationOpensAt !== undefined
                ? changes.registrationOpensAt
                : event.registrationOpensAt,
            registrationClosesAt:
              changes.registrationClosesAt !== undefined
                ? changes.registrationClosesAt
                : event.registrationClosesAt,
            ...(changes.ticketsEnabled !== undefined
              ? {
                  pricing: {
                    ...event.pricing,
                    ticketsEnabled: changes.ticketsEnabled === true,
                  },
                  ...(changes.ticketsEnabled === true
                    ? { publicSurface: { ...event.publicSurface, tickets: true } }
                    : {}),
                }
              : {}),
            updatedAt: new Date().toISOString(),
          }
          // El demo replica la regla de la base: sin esto el cupo lleno se
          // vería distinto según haya o no backend detrás.
          if (isEventFull(next) && OPEN_REGISTRATION_STATUSES.includes(next.status)) {
            next.status = 'agotado'
          } else if (next.status === 'agotado' && !isEventFull(next)) {
            next.status = 'inscripcion_abierta'
          }
          updated = next
          return next
        })

        if (!updated) return { error: 'No se encontró el evento.' }
        setAdminEvents(events)
        invalidateTicketAvailability(slug)
        return {
          event: updated,
          events,
          statusOverridden: Boolean(changes.status) && changes.status !== updated.status,
        }
      }

      try {
        const result = await trackLocalEventsWrite(() => setEventStateRequest(slug, changes))
        setAdminEvents(result.events)
        setAdminEventsError(null)
        invalidateTicketAvailability(slug)
        return result
      } catch (error) {
        return { error: error?.message ?? 'No se pudo cambiar el estado del evento.' }
      }
    },
    [adminEvents, session, setAdminEvents, trackLocalEventsWrite],
  )

  /**
   * Cambia o quita el logo del evento (`file = null` lo quita). Va por su propio
   * endpoint y no por el upsert: no recrea días ni entradas, y no mueve
   * `updatedAt`, así que no invalida el formulario que el operador tenga abierto.
   */
  const setAdminEventLogo = useCallback(
    async (slug, file, options) => {
      if (!hasPermission(session, 'admin.events.write')) {
        return { error: 'Sin permisos para editar eventos.' }
      }
      if (!slug) return { error: 'Falta el slug del evento.' }

      if (isDemoSession(session)) {
        let updated = null
        const events = adminEvents.map((event) => {
          if (event.slug !== slug) return event
          updated = {
            ...event,
            logoPath: file ? `demo/${file.name}` : null,
            logoUrl: file ? URL.createObjectURL(file) : null,
          }
          return updated
        })
        if (!updated) return { error: 'No se encontró el evento.' }
        setAdminEvents(events)
        return { event: updated, events }
      }

      try {
        const result = await trackLocalEventsWrite(() => setEventLogoRequest(slug, file, options))
        setAdminEvents(result.events)
        setAdminEventsError(null)
        return result
      } catch (error) {
        return { error: error?.message ?? 'No se pudo guardar el logo del evento.' }
      }
    },
    [adminEvents, session, setAdminEvents, trackLocalEventsWrite],
  )

  /**
   * Impacto del borrado (dry run). Lo pide el diálogo de confirmación antes de
   * mostrar nada: sin esto el operador confirmaría a ciegas cuántas
   * inscripciones y entradas se está llevando puestas.
   */
  const fetchAdminEventDeleteImpact = useCallback(
    async (slug) => {
      if (!canDeleteEvents(session)) {
        throw new Error('Solo Super Admin puede eliminar eventos.')
      }

      if (isDemoSession(session)) {
        const event = adminEvents.find((item) => item.slug === slug) ?? null
        if (!event) throw new Error('No se encontró el evento.')
        return {
          id: event.id,
          slug: event.slug,
          title: event.title,
          impact: {
            registrations: event.registered ?? 0,
            paidRegistrations: 0,
            tickets: 0,
            paidTickets: 0,
            ticketOrders: 0,
            settledTicketOrders: 0,
            checkIns: 0,
            eventDays: event.eventDays?.length ?? 0,
            eventSessions: 0,
            ticketTypes: event.ticketTypes?.length ?? 0,
          },
          requiresForce: false,
          deleted: false,
        }
      }

      return fetchEventDeleteImpact(slug)
    },
    [adminEvents, session],
  )

  /**
   * Borrado definitivo del evento: la cascada real (inscripciones, entradas,
   * órdenes, tandas, acreditaciones) la hace la RPC delete_event; acá se espeja
   * la baja en el estado local para que el panel no siga mostrando la fila
   * hasta el próximo refetch.
   *
   * `force` es el consentimiento explícito para eventos con actividad real; la
   * base rechaza el borrado sin él.
   *
   * Propaga el error tal cual (no lo envuelve en `{ error }` como
   * `setAdminEventState`) porque el diálogo necesita el status y el código
   * operativo para distinguir "falta confirmación" de un fallo real.
   */
  const deleteAdminEvent = useCallback(
    async (slug, { force = false } = {}) => {
      if (!canDeleteEvents(session)) {
        throw new Error('Solo Super Admin puede eliminar eventos.')
      }
      if (!slug) throw new Error('Falta el slug del evento.')

      if (isDemoSession(session)) {
        const target = adminEvents.find((item) => item.slug === slug)
        if (!target) throw new Error('No se encontró el evento.')
        const result = removeAdminEvent(adminEvents, target.id)
        setAdminEvents(result.events)
        return { deletedEvent: { id: target.id, slug, title: target.title }, events: result.events }
      }

      const result = await trackLocalEventsWrite(() => deleteAdminEventRequest(slug, { force }))
      setAdminEvents(result.events)
      // Inscripciones y entradas del evento ya no existen en la base: sin esto
      // las secciones de inscripciones y entradas siguen mostrando filas de un
      // evento borrado hasta el próximo refetch.
      setRegistrations((current) => current.filter((item) => item.eventSlug !== slug))
      setTickets((current) => current.filter((item) => item.eventSlug !== slug))
      setAdminEventsError(null)
      return result
    },
    [adminEvents, session, setAdminEvents, trackLocalEventsWrite],
  )

  const refreshPricingConfiguration = useCallback(async () => {
    const currentSession = sessionRef.current
    if (!currentSession || !hasPermission(currentSession, 'admin.pricing.read')) return null

    if (isDemoSession(currentSession)) {
      const demoConfiguration = {
        plans: [],
        events: adminEvents.map((event) => ({
          id: event.id,
          slug: event.slug,
          title: event.title,
          registrationPrice: event.pricing?.registration ?? event.price ?? 0,
          currency: event.currency ?? 'ARS',
          comboOffer: null,
        })),
        availability: {
          editable: false,
          reason: isFeatureEnabled(FEATURE_KEYS.pricingWrites)
            ? 'demo_read_only'
            : 'production_coming_soon',
        },
      }
      setPricingConfiguration(demoConfiguration)
      return demoConfiguration
    }

    setPricingLoading(true)
    setPricingError(null)
    try {
      const configuration = await fetchPricingConfigurationRequest()
      setPricingConfiguration(configuration)
      return configuration
    } catch (error) {
      setPricingError(error?.message ?? 'No se pudo cargar la configuración económica.')
      return null
    } finally {
      setPricingLoading(false)
    }
  }, [adminEvents])

  const createMembershipPlanVersion = useCallback(
    async (plan) => {
      if (
        !hasPermission(session, 'admin.pricing.write') ||
        !isFeatureEnabled(FEATURE_KEYS.pricingWrites)
      ) {
        return { error: 'La configuración económica está disponible próximamente.' }
      }
      try {
        const created = await createMembershipPlanVersionRequest(plan)
        const wiseResult = await setMembershipPlanWisePriceRequest(created.id, plan.wisePrice ?? null)
        if (wiseResult?.error) throw wiseResult.error
        clearMembershipPlansCache()
        await refreshPricingConfiguration()
        return { plan: created }
      } catch (error) {
        return { error: error?.message ?? 'No se pudo publicar la versión del plan.' }
      }
    },
    [refreshPricingConfiguration, session],
  )

  const setMembershipPlanWisePrice = useCallback(async (planId, wisePrice) => {
    try {
      const plan = await setMembershipPlanWisePriceRequest(planId, wisePrice)
      await refreshPricingConfiguration()
      return { plan }
    } catch (error) { return { error: error?.message ?? 'No se pudo cambiar el precio Wise.' } }
  }, [refreshPricingConfiguration])

  const setEventRegistrationWisePrice = useCallback(async (eventSlug, wisePrice) => {
    try {
      const event = await setEventRegistrationWisePriceRequest(eventSlug, wisePrice)
      await refreshPricingConfiguration()
      return { event }
    } catch (error) { return { error: error?.message ?? 'No se pudo cambiar el precio Wise.' } }
  }, [refreshPricingConfiguration])

  const setMembershipPlanActive = useCallback(
    async (planId, active) => {
      if (
        !hasPermission(session, 'admin.pricing.write') ||
        !isFeatureEnabled(FEATURE_KEYS.pricingWrites)
      ) {
        return { error: 'La configuración económica está disponible próximamente.' }
      }
      try {
        const plan = await setMembershipPlanActiveRequest(planId, active)
        clearMembershipPlansCache()
        await refreshPricingConfiguration()
        return { plan }
      } catch (error) {
        return { error: error?.message ?? 'No se pudo cambiar el estado del plan.' }
      }
    },
    [refreshPricingConfiguration, session],
  )

  const deleteMembershipPlan = useCallback(
    async (planId) => {
      if (
        !hasPermission(session, 'admin.pricing.write') ||
        !isFeatureEnabled(FEATURE_KEYS.pricingWrites)
      ) {
        return { error: 'La configuración económica está disponible próximamente.' }
      }
      try {
        const result = await deleteMembershipPlanRequest(planId)
        clearMembershipPlansCache()
        await refreshPricingConfiguration()
        return result
      } catch (error) {
        return { error: error?.message ?? 'No se pudo eliminar el plan.' }
      }
    },
    [refreshPricingConfiguration, session],
  )

  const setMembershipPlanRetirement = useCallback(
    async (planId, retiresAt) => {
      if (
        !hasPermission(session, 'admin.pricing.write') ||
        !isFeatureEnabled(FEATURE_KEYS.pricingWrites)
      ) {
        return { error: 'La configuración económica está disponible próximamente.' }
      }
      try {
        const plan = await setMembershipPlanRetirementRequest(planId, retiresAt)
        clearMembershipPlansCache()
        await refreshPricingConfiguration()
        return { plan }
      } catch (error) {
        return { error: error?.message ?? 'No se pudo reprogramar la vigencia del plan.' }
      }
    },
    [refreshPricingConfiguration, session],
  )

  // El precio de inscripción de un torneo, inmediato o programado. Es la misma
  // familia de escritura que el catálogo de planes: mismo permiso, misma
  // relectura del catálogo al terminar.
  const setEventRegistrationPrice = useCallback(
    async (eventSlug, payload) => {
      if (!canWriteEventPrice(session) || !isFeatureEnabled(FEATURE_KEYS.pricingWrites)) {
        return { error: 'La configuración económica está disponible próximamente.' }
      }
      try {
        const event = await setEventRegistrationPriceRequest(eventSlug, payload)
        await Promise.all([
          refreshPricingConfiguration(),
          refreshAdminEvents({ silent: true }),
        ])
        return { event }
      } catch (error) {
        return { error: error?.message ?? 'No se pudo cambiar el precio de la inscripción.' }
      }
    },
    [refreshAdminEvents, refreshPricingConfiguration, session],
  )

  const clearEventRegistrationPriceSchedule = useCallback(
    async (eventSlug) => {
      if (!canWriteEventPrice(session) || !isFeatureEnabled(FEATURE_KEYS.pricingWrites)) {
        return { error: 'La configuración económica está disponible próximamente.' }
      }
      try {
        const event = await clearEventRegistrationPriceScheduleRequest(eventSlug)
        await Promise.all([
          refreshPricingConfiguration(),
          refreshAdminEvents({ silent: true }),
        ])
        return { event }
      } catch (error) {
        return { error: error?.message ?? 'No se pudo cancelar el cambio de precio programado.' }
      }
    },
    [refreshAdminEvents, refreshPricingConfiguration, session],
  )

  const upsertDiscountCode = useCallback(
    async (code) => {
      if (
        !hasPermission(session, 'admin.pricing.write') ||
        !isFeatureEnabled(FEATURE_KEYS.pricingWrites)
      ) {
        return { error: 'La configuración económica está disponible próximamente.' }
      }
      try {
        const saved = await upsertDiscountCodeRequest(code)
        await refreshPricingConfiguration()
        return { code: saved }
      } catch (error) {
        return { error: error?.message ?? 'No se pudo guardar el código de descuento.' }
      }
    },
    [refreshPricingConfiguration, session],
  )

  const refreshRegistrationAccessConfiguration = useCallback(async () => {
    if (!hasPermission(session, 'admin.registration_access.read')) return null
    setRegistrationAccessLoading(true)
    setRegistrationAccessError(null)
    try {
      const configuration = await fetchRegistrationAccessConfiguration()
      setRegistrationAccessConfiguration(configuration)
      return configuration
    } catch (error) {
      const message = error?.message ?? 'No pudimos cargar las tandas privadas.'
      setRegistrationAccessError(message)
      return { error: message }
    } finally {
      setRegistrationAccessLoading(false)
    }
  }, [session])

  const saveRegistrationAccessGate = useCallback(
    async (gate) => {
      if (!hasPermission(session, 'admin.registration_access.write')) {
        return { error: 'No tenés permisos para gestionar tandas privadas.' }
      }
      try {
        const saved = await saveRegistrationAccessGateRequest(gate)
        await refreshRegistrationAccessConfiguration()
        return { gate: saved }
      } catch (error) {
        return { error: error?.message ?? 'No pudimos guardar la tanda.' }
      }
    },
    [refreshRegistrationAccessConfiguration, session],
  )

  const deleteRegistrationAccessGate = useCallback(
    async (gateId) => {
      if (!hasPermission(session, 'admin.registration_access.write')) {
        return { error: 'No tenés permisos para gestionar tandas privadas.' }
      }
      try {
        const deletedGate = await deleteRegistrationAccessGateRequest(gateId)
        await refreshRegistrationAccessConfiguration()
        return { deletedGate }
      } catch (error) {
        return { error: error?.message ?? 'No pudimos eliminar la tanda.' }
      }
    },
    [refreshRegistrationAccessConfiguration, session],
  )

  // Update optimista: la cola puede tener muchos ítems y esperar el viaje
  // completo antes de sacarlo de la vista se siente lento. Si la request
  // falla, se restaura el estado previo y se avisa con error.
  const dismissQueueItem = useCallback(
    async (itemKey, itemType) => {
      if (!hasPermission(session, 'admin.dashboard.write')) {
        return { error: 'No tenés permisos para descartar ítems de la cola.' }
      }
      const previous = dismissedQueueItems
      const optimisticEntry = {
        itemKey,
        itemType,
        dismissedBy: null,
        dismissedAt: new Date().toISOString(),
      }
      setDismissedQueueItems((current) => [
        optimisticEntry,
        ...current.filter((dismissal) => dismissal.itemKey !== itemKey),
      ])
      try {
        const dismissed = await dismissQueueItemRequest({ itemKey, itemType })
        setDismissedQueueItems((current) => [
          dismissed,
          ...current.filter((dismissal) => dismissal.itemKey !== itemKey),
        ])
        return { dismissal: dismissed }
      } catch (error) {
        setDismissedQueueItems(previous)
        return { error: error?.message ?? 'No pudimos descartar este ítem.' }
      }
    },
    [session, dismissedQueueItems],
  )

  const undismissQueueItem = useCallback(
    async (itemKey) => {
      if (!hasPermission(session, 'admin.dashboard.write')) {
        return { error: 'No tenés permisos para restaurar ítems de la cola.' }
      }
      const previous = dismissedQueueItems
      setDismissedQueueItems((current) =>
        current.filter((dismissal) => dismissal.itemKey !== itemKey),
      )
      try {
        await undismissQueueItemRequest(itemKey)
        return { restored: true }
      } catch (error) {
        setDismissedQueueItems(previous)
        return { error: error?.message ?? 'No pudimos restaurar este ítem.' }
      }
    },
    [session, dismissedQueueItems],
  )

  /**
   * `state` es 'off' | 'public' | 'code'. La traducción a los dos ejes que
   * guarda la base vive en el servicio, no acá: el panel razona con un solo
   * estado y el backend con `active` × `audience`.
   */
  const setDiscountCodeState = useCallback(
    async (codeId, state) => {
      if (
        !hasPermission(session, 'admin.pricing.write') ||
        !isFeatureEnabled(FEATURE_KEYS.pricingWrites)
      ) {
        return { error: 'La configuración económica está disponible próximamente.' }
      }
      try {
        const saved = await setDiscountCodeStateRequest(codeId, discountCodeStatePayload(state))
        await refreshPricingConfiguration()
        return { code: saved }
      } catch (error) {
        return { error: error?.message ?? 'No se pudo cambiar el estado de la promoción.' }
      }
    },
    [refreshPricingConfiguration, session],
  )

  const deleteDiscountCode = useCallback(
    async (codeId) => {
      if (
        !hasPermission(session, 'admin.pricing.write') ||
        !isFeatureEnabled(FEATURE_KEYS.pricingWrites)
      ) {
        return { error: 'La configuración económica está disponible próximamente.' }
      }
      try {
        const result = await deleteDiscountCodeRequest(codeId)
        await refreshPricingConfiguration()
        return result
      } catch (error) {
        return { error: error?.message ?? 'No se pudo eliminar el código de descuento.' }
      }
    },
    [refreshPricingConfiguration, session],
  )

  const simulatePromotionCode = useCallback(
    async (codeId) => {
      if (!hasPermission(session, 'admin.pricing.read')) {
        return { error: 'Sin permisos para probar este código.' }
      }
      try {
        return { simulation: await simulatePromotionCodeRequest(codeId) }
      } catch (error) {
        return { error: error?.message ?? 'No se pudo probar el recorrido del código.' }
      }
    },
    [session],
  )

  const fetchDiscountCodeRedemptions = useCallback(
    async (codeId) => {
      if (!hasPermission(session, 'admin.pricing.read')) {
        return { error: 'Sin permisos para ver los canjes de este código.' }
      }
      try {
        return { redemptions: await fetchDiscountCodeRedemptionsRequest(codeId) }
      } catch (error) {
        return { error: error?.message ?? 'No se pudo leer el historial de canjes.' }
      }
    },
    [session],
  )

  const refreshBillingSubscriptions = useCallback(async (filters = {}) => {
    const currentSession = sessionRef.current
    if (!currentSession || !hasPermission(currentSession, 'admin.payments.read')) return null
    if (isDemoSession(currentSession)) {
      setBillingSubscriptions([])
      return []
    }
    setBillingSubscriptionsLoading(true)
    setBillingSubscriptionsError(null)
    try {
      const subscriptions = await fetchBillingSubscriptionsRequest(filters)
      setBillingSubscriptions(subscriptions)
      return subscriptions
    } catch (error) {
      setBillingSubscriptionsError(error?.message ?? 'No se pudieron cargar las suscripciones.')
      return null
    } finally {
      setBillingSubscriptionsLoading(false)
    }
  }, [])

  const cancelBillingSubscription = useCallback(
    async (subscriptionId) => {
      if (!hasPermission(session, 'admin.payments.approve')) {
        return { error: 'Sin permisos para cancelar suscripciones.' }
      }
      try {
        const subscription = await cancelBillingSubscriptionRequest(subscriptionId)
        await refreshBillingSubscriptions()
        return { subscription }
      } catch (error) {
        return { error: error?.message ?? 'No se pudo cancelar la suscripción.' }
      }
    },
    [refreshBillingSubscriptions, session],
  )

  return {
    role,
    session,
    sessionPending,
    publicCatalogSettled,
    getSession,
    login,
    logout,
    clearInvalidSession,
    enterAthleteContext,
    returnToStaffContext,
    athletes,
    memberships,
    registrations,
    payments,
    athleteDataLoading,
    athleteDataRefreshing,
    athleteDataSyncedAt,
    athleteDataError,
    athleteDataTotals,
    adminDataSummary,
    refreshAthleteData,
    tickets,
    pendingTicketOrders,
    pendingTicketOrdersLoading,
    pendingTicketOrdersError,
    createdOrder,
    clearCreatedOrder,
    abandonTicketOrderAction,
    lookupTicketOrderAction,
    form,
    filters,
    setFilters,
    dashboard,
    dashboardOverview,
    adminEvents,
    adminEventsLoading,
    adminEventsError,
    refreshAdminEvents,
    pricingConfiguration,
    pricingLoading,
    pricingError,
    registrationAccessConfiguration,
    registrationAccessLoading,
    registrationAccessError,
    checkoutAvailability,
    refreshCheckoutAvailability,
    refreshRegistrationAccessConfiguration,
    saveRegistrationAccessGate,
    deleteRegistrationAccessGate,
    dismissedQueueItemsLoading,
    dismissQueueItem,
    undismissQueueItem,
    refreshPricingConfiguration,
    createMembershipPlanVersion,
    setMembershipPlanWisePrice,
    setMembershipPlanActive,
    deleteMembershipPlan,
    setMembershipPlanRetirement,
    upsertDiscountCode,
    setDiscountCodeState,
    deleteDiscountCode,
    simulatePromotionCode,
    fetchDiscountCodeRedemptions,
    setEventRegistrationPrice,
    setEventRegistrationWisePrice,
    clearEventRegistrationPriceSchedule,
    billingSubscriptions,
    billingSubscriptionsLoading,
    billingSubscriptionsError,
    refreshBillingSubscriptions,
    cancelBillingSubscription,
    saveAdminEvent,
    deleteAdminEvent,
    fetchAdminEventDeleteImpact,
    setAdminEventState,
    setAdminEventLogo,
    filteredRegistrations,
    gatePendingIds,
    handleScheduleAssigned,
    enrichedMemberships,
    pendingActions,
    adminNavBadges,
    getAthleteDetail,
    updateForm,
    saveMembershipFileAction,
    updateAthleteProfileAction,
    updateAthletePhotoAction,
    uploadAthleteDocumentAction,
    removeAthletePhotoAction,
    registerAthlete,
    submitMembership,
    startMembershipPayment,
    submitCompetition,
    startOfferPayment,
    activateDemoMembership,
    cancelDemoMembership,
    setMembershipStatusAction,
    setRegistrationStatusAction,
    bulkSetRegistrationStatusAction,
    notifyRegistrationsAction,
    previewRegistrationNotificationAction,
    saveMyCoachAction,
    submitTicketPurchase,
    uploadTicketPaymentProofAction,
    // Comprobante desde el link del mail: la firma del link es la credencial.
    uploadTicketProofByLink: uploadTicketPaymentProofByLink,
    approveTicketPurchase,
    rejectTicketPurchase,
    reopenTicketPurchase,
    settleCancelledTicketPurchase,
    refreshPendingTicketOrders,
    createManualTicketSale,
    sellAtDoor,
    discardDoorSale,
    getDoorSaleDraft,
    grantDoorCourtesy,
    checkInTicketAction,
    redeemTicketAddonAction,
    refreshTickets,
    checkInRegistrationAction,
    users,
    accessRoles,
    roleActivity,
    permissionCatalog,
    updateUserRoleAction,
    bulkUpdateUserRoleAction,
    updateUserStatusAction,
    setUserEventAccessAction,
    setUserEventSecurityTitleAction,
    createUserAction,
    acceptStaffInvitationAction,
    changeOwnPasswordAction,
    requestEmailChangeAction,
    resetStaffPasswordAction,
    updateStaffUserProfileAction,
    deleteUserAction,
    deleteAthleteAction,
    bulkUpdateAthletesAction,
    updateAthleteAction,
    sendAthleteProfileNoticeAction,
    sendAthleteProfileNoticesBulkAction,
    markAthleteProfileNoticeReadAction,
    dismissAthleteProfileNoticeAction,
    deleteMembershipAction,
    deleteRegistrationAction,
    setRegistrationPublicVisibilityAction,
    createAccessRoleAction,
    updateAccessRolePermissionsAction,
    updateAccessRoleStatusAction,
    createSecurityUserAction,
    createSecurityUsersBulkAction,
    listSecurityZonesAction,
    createSecurityZoneAction,
    updateSecurityZoneAction,
    deleteSecurityZoneAction,
    presetSecurityZonesAction,
    assignSecurityZoneAction,
    createSecurityAccessLinkAction,
    deactivateAllSecurityUsersAction,
    listSecurityUsersForEventAction,
    getEventScanReportAction,
    setTicketAccessOverrideAction,
    updateSecurityUserStatusAction,
    updateSecurityUserProfileAction,
    loginWithGateToken,
    handleApprovePayment,
    handleForceSettlePayment,
    handleRejectPayment,
    exportAdminCsv,
    exportPluUsaCsv,
    exportLiftersXls,
    fetchLiftersReadiness,
    demoMode: isDemoSession(session),
  }
}
