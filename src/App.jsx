import { Suspense, useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react'
import NavbarPublic from './components/layout/NavbarPublic.jsx'
import MobileTabBar from './components/layout/MobileTabBar.jsx'
import Footer from './components/layout/Footer.jsx'
import AnalyticsTracker from './components/layout/AnalyticsTracker.jsx'
import DocumentMetaSync from './components/layout/DocumentMetaSync.jsx'
import PageTransition from './components/layout/PageTransition.jsx'
import PageErrorBoundary from './components/layout/PageErrorBoundary.jsx'
import lazyWithRetry from './lib/lazyWithRetry.js'
import { loadAdminMessagesForStoredLocale } from './i18n/adminMessages.js'
import PageLoadFallback from './components/ui/PageLoadFallback.jsx'
import {
  listenForPreloadIntent,
  prefetchViewsWhenIdle,
  registerViewPreloads,
  setViewDataPrefetcher,
} from './lib/routePreload.js'
import HelpLayer from './components/ui/HelpLayer.jsx'
import { useAppData } from './hooks/useAppData.js'
import { useScheduleClock } from './hooks/useScheduleClock.js'
import { withPublicEventStatus } from './lib/publicRegistrationPhase.js'
import { readCredentialParams } from './lib/credentialQr.js'
import { isCoachQuestionPending } from './lib/athleteCoach.js'
import {
  clearEventPageRoute,
  matchEventPageRoute,
  pushEventPageRoute,
} from './lib/eventPageRoute.js'
import {
  matchRegistrationCheckoutRoute,
  pushRegistrationCheckoutRoute,
} from './lib/registrationCheckoutRoute.js'
import {
  matchAdminEventRoute,
  matchAdminPanelRoute,
  pushAdminPanelRoute,
} from './lib/adminEventRoute.js'
import { isCanonicalPathname, resolvePathnamePublicView } from './lib/canonicalPaths.js'
import {
  buildPublicViewPath,
  clearPublicViewPath,
  matchPublicViewPath,
  pushPublicViewPath,
  writeResultsPath,
} from './lib/publicViewPaths.js'
import { readPasswordResetToken } from './lib/passwordResetRoute.js'
import { buildSecurityGatePath, matchSecurityGateRoute } from './lib/securityGateRoute.js'
import { matchCashDeskRoute } from './lib/cashDeskRoute.js'
import { resolveCheckinEvent } from './lib/checkinEvent.js'
import {
  clearStaffEmailChangeToken,
  readStaffEmailChangeToken,
} from './lib/staffEmailChangeRoute.js'
import { clearStaffInvitationToken, readStaffInvitationToken } from './lib/staffInvitationRoute.js'
import { readVerifyDocumentRoute } from './services/officialDocumentService.js'
import { previewStaffInvitationRequest } from './lib/api.js'
import EmailVerificationNotice from './components/ui/EmailVerificationNotice.jsx'
import SessionNotice from './components/ui/SessionNotice.jsx'
import PaymentsMockBanner from './components/ui/PaymentsMockBanner.jsx'
import CookieConsent from './components/ui/CookieConsent.jsx'
import OfflinePassLauncher from './components/ui/OfflinePassLauncher.jsx'
import {
  clearTicketsRoute,
  getTicketsRouteEventSlug,
  matchTicketsRoute,
  pushTicketsRoute,
} from './lib/ticketsRoute.js'
import { resolveEventPricing } from './lib/eventPricing.js'
import {
  getCompetitionNavEvents,
  getFeaturedEvent,
  getNextUpcomingEvent,
  getPublicCatalogEvents,
  getUnderConstructionEvents,
  isUnderConstructionEvent,
  findRegistrableEvent,
  PITBULL_CLASSIC_SLUG,
} from './lib/eventNavigation.js'
import { isEventRegistrationOpen } from './lib/eventPublicActions.js'
import {
  eventHasBuilderLanding,
  eventHasEditorialLanding,
  eventHasMeetLanding,
  eventHasSubmissionLanding,
  eventLandingSeo,
} from './lib/eventLanding.js'
import { UPCOMING_EVENTS } from './lib/events.js'
import { reconcileMercadoPagoReturn } from './services/paymentService.js'
import {
  ACCOUNT_EVENTS_TAB,
  ACCOUNT_MEMBERSHIP_TAB,
  ACCOUNT_PAYMENTS_TAB,
  ACCOUNT_CREDENTIAL_TAB,
  ACCOUNT_TICKETS_TAB,
  DEFAULT_ACCOUNT_TAB,
  accountTabFromSectionParam,
  getTransitionDirection,
  resolveAfterLoginDestination,
  resolveMembershipCheckout,
  restoreScrollWhenReady,
  scrollWindowTo,
} from './lib/navigation.js'
import {
  canCheckIn,
  canEnableTicketOrders,
  canOverrideCheckIn,
  canSellAtDoor,
  canSetTicketAccessWindow,
  canDeleteAthletes,
  canDeleteEvents,
  canDeleteMemberships,
  canDeleteRegistrations,
  canDeleteUsers,
  canManageUsers,
  canViewAdmin,
  canViewScanReport,
  getRoleLabel,
  hasAccountSession,
  isCheckinOnly,
  isPluUsaPartner,
  isStaffSession,
} from './lib/roles.js'
import {
  getAllowedAdminSections,
  hasPermission,
  isEventScopedSession,
} from './lib/permissions.js'
import { hasUnreadProfileNotice, visibleProfileNotice } from './lib/athleteProfile.js'
import { useMembershipShirtNotice } from './hooks/useMembershipShirtNotice.js'
import { peekTicketClaim } from './lib/ticketClaimParam.js'
import { shouldReloadOnNavigation } from './lib/appUpdateNavigation.js'

/**
 * Con un enlace "pasar mis entradas a mi cuenta" pendiente (se abrió sin
 * sesión), la cuenta abre en Mis entradas: ahí se confirma.
 */
function defaultAccountTab() {
  return peekTicketClaim() ? ACCOUNT_TICKETS_TAB : DEFAULT_ACCOUNT_TAB
}

function currentAthleteRecord(app) {
  if (app.session?.role !== 'athlete_plu') return null
  return app.athletes.find((item) => item.id === app.session.athleteId) ?? null
}

function athleteProfileNoticeUnread(app) {
  return hasUnreadProfileNotice(currentAthleteRecord(app)?.profileNotices)
}

function athleteVisibleNotice(app) {
  return visibleProfileNotice(currentAthleteRecord(app)?.profileNotices)
}

// Ant Design sólo existe en las superficies operativas. Cargar también su
// ConfigProvider de forma diferida evita que un visitante de la web pública
// parseé y mantenga en memoria ese runtime completo.
const AdminPage = lazyWithRetry(async () => {
  const [{ default: Page }, { AppConfigProvider }] = await Promise.all([
    import('./pages/AdminPage.jsx'),
    import('./providers/AppConfigProvider.jsx'),
    // Textos del panel: fuera del bundle público (ver i18n/adminMessages.js).
    loadAdminMessagesForStoredLocale(),
  ])
  return {
    default: (props) => (
      <AppConfigProvider>
        <Page {...props} />
      </AppConfigProvider>
    ),
  }
})
const CheckInAppPage = lazyWithRetry(async () => {
  const [{ default: Page }, { AppConfigProvider }] = await Promise.all([
    import('./pages/CheckInAppPage.jsx'),
    import('./providers/AppConfigProvider.jsx'),
    // Textos del panel: fuera del bundle público (ver i18n/adminMessages.js).
    loadAdminMessagesForStoredLocale(),
  ])
  return {
    default: (props) => (
      <AppConfigProvider>
        <Page {...props} />
      </AppConfigProvider>
    ),
  }
})
const OrganizerAppPage = lazyWithRetry(async () => {
  const [{ default: Page }, { AppConfigProvider }] = await Promise.all([
    import('./pages/OrganizerAppPage.jsx'),
    import('./providers/AppConfigProvider.jsx'),
    // Textos del panel: fuera del bundle público (ver i18n/adminMessages.js).
    loadAdminMessagesForStoredLocale(),
  ])
  return {
    default: (props) => (
      <AppConfigProvider>
        <Page {...props} />
      </AppConfigProvider>
    ),
  }
})
const SecurityGatePage = lazyWithRetry(async () => {
  const [{ default: Page }] = await Promise.all([
    import('./pages/SecurityGatePage.jsx'),
    // Los textos del escáner también se usan en la puerta dedicada.
    loadAdminMessagesForStoredLocale(),
  ])
  return { default: Page }
})
// Caja del evento: Finanzas confirma pagos desde el teléfono (12/12).
const CashDeskPage = lazyWithRetry(async () => {
  const [{ default: Page }] = await Promise.all([
    import('./pages/CashDeskPage.jsx'),
    loadAdminMessagesForStoredLocale(),
  ])
  return { default: Page }
})
const HomePage = lazyWithRetry(() => import('./pages/HomePage.jsx'))
const AthleteProfilePage = lazyWithRetry(() => import('./pages/AthleteProfilePage.jsx'))
const CommunityPage = lazyWithRetry(() => import('./pages/CommunityPage.jsx'))
const CredentialPage = lazyWithRetry(() => import('./pages/CredentialPage.jsx'))
const VerifyDocumentPage = lazyWithRetry(() => import('./pages/VerifyDocumentPage.jsx'))
const ContactPage = lazyWithRetry(() => import('./pages/ContactPage.jsx'))
const EventsPage = lazyWithRetry(() => import('./pages/EventsPage.jsx'))
const FAQPage = lazyWithRetry(() => import('./pages/FAQPage.jsx'))
const LoginPage = lazyWithRetry(() => import('./pages/LoginPage.jsx'))
const MembersPage = lazyWithRetry(() => import('./pages/MembersPage.jsx'))
const NotFoundPage = lazyWithRetry(() => import('./pages/NotFoundPage.jsx'))
const PitbullPage = lazyWithRetry(() => import('./pages/PitbullPage.jsx'))
const EventLandingEditorial = lazyWithRetry(() => import('./pages/EventLandingEditorial.jsx'))
const EventMeetPage = lazyWithRetry(() => import('./pages/EventMeetPage.jsx'))
const SubmissionLandingPage = lazyWithRetry(() => import('./pages/SubmissionLandingPage.jsx'))
const EventBuilderLandingPage = lazyWithRetry(() => import('./pages/EventBuilderLandingPage.jsx'))
const EventUnderConstructionPage = lazyWithRetry(() => import('./pages/EventUnderConstructionPage.jsx'))
const RecordsPage = lazyWithRetry(() => import('./pages/RecordsPage.jsx'))
const RegisterPage = lazyWithRetry(() => import('./pages/RegisterPage.jsx'))
const ResourcesPage = lazyWithRetry(() => import('./pages/ResourcesPage.jsx'))
const ResultsPage = lazyWithRetry(() => import('./pages/ResultsPage.jsx'))
const RulebookPage = lazyWithRetry(() => import('./pages/RulebookPage.jsx'))
const ShopPage = lazyWithRetry(() => import('./pages/ShopPage.jsx'))
const SponsorsPage = lazyWithRetry(() => import('./pages/SponsorsPage.jsx'))
const StaffApplicationPage = lazyWithRetry(() => import('./pages/StaffApplicationPage.jsx'))
const StaffEmailChangePage = lazyWithRetry(() => import('./pages/StaffEmailChangePage.jsx'))
const StaffInvitationPage = lazyWithRetry(() => import('./pages/StaffInvitationPage.jsx'))
const StaffPasswordChangePage = lazyWithRetry(() => import('./pages/StaffPasswordChangePage.jsx'))
const MercadoPagoLinkResultPage = lazyWithRetry(async () => {
  const [module] = await Promise.all([
    import('./pages/MercadoPagoLinkResultPage.jsx'),
    loadAdminMessagesForStoredLocale(),
  ])
  return module
})

function isMercadoPagoLinkResultRoute() {
  return (
    typeof window !== 'undefined' &&
    /^\/admin\/mercado-pago\/vinculacion\/?$/.test(window.location.pathname)
  )
}
const NationalChampionshipPage = lazyWithRetry(() => import('./pages/NationalChampionshipPage.jsx'))
const StandardsPage = lazyWithRetry(() => import('./pages/StandardsPage.jsx'))
const TeamPage = lazyWithRetry(() => import('./pages/TeamPage.jsx'))
const TicketsPage = lazyWithRetry(() => import('./pages/TicketsPage.jsx'))
const ThankYouPage = lazyWithRetry(() => import('./pages/ThankYouPage.jsx'))

const PUBLIC_VIEWS = {
  home: HomePage,
  notFound: NotFoundPage,
  members: MembersPage,
  pitbull: PitbullPage,
  events: EventsPage,
  results: ResultsPage,
  records: RecordsPage,
  resources: ResourcesPage,
  rulebook: RulebookPage,
  community: CommunityPage,
  faq: FAQPage,
  contact: ContactPage,
  shop: ShopPage,
  tickets: TicketsPage,
  team: TeamPage,
  sponsors: SponsorsPage,
  standards: StandardsPage,
  national: NationalChampionshipPage,
  staffApplication: StaffApplicationPage,
  register: RegisterPage,
  login: LoginPage,
  thanks: ThankYouPage,
}

// Precarga: cada vista sabe bajar su chunk antes de que se pida (routePreload).
registerViewPreloads({
  ...PUBLIC_VIEWS,
  profile: AthleteProfilePage,
  membership: AthleteProfilePage,
  competition: RegisterPage,
  admin: AdminPage,
})

// Los datos de las páginas públicas viajan en su propio chunk: se cargan con
// el primer gesto de intención, no en el arranque.
const loadPublicViewData = () => import('./services/publicViewData.js')
setViewDataPrefetcher(
  (view) => loadPublicViewData().then((module) => module.prefetchViewData(view)),
  { warm: loadPublicViewData },
)

// Lo que se baja en momentos ociosos: el menú principal, en el orden en que
// más se abre. La cuenta y el panel, solo para quien tiene sesión.
const IDLE_PREFETCH_VIEWS = ['events', 'results', 'members', 'records', 'tickets', 'shop', 'home']

export default function App() {
  const [view, setView] = useState(() => {
    if (readPasswordResetToken()) return 'login'
    if (matchAdminEventRoute() || matchAdminPanelRoute()) return 'admin'
    return resolvePathnamePublicView()
  })
  const [adminEventWorkspaceSlug, setAdminEventWorkspaceSlug] = useState(() =>
    matchAdminEventRoute()?.eventSlug ?? null,
  )
  const [transitionDirection, setTransitionDirection] = useState('forward')
  // De qué vista se llegó a la actual: el aviso de "en construcción" vuelve a
  // la portada si se abrió desde su carril, no siempre al calendario.
  const [viewTrail, setViewTrail] = useState({ current: view, previous: null })
  if (viewTrail.current !== view) setViewTrail({ current: view, previous: viewTrail.current })

  // Versión nueva lista y sin aplicar: cambiar de vista pública es una carga
  // entera (appUpdateNavigation.js). Antes de pintar, para no mostrar la
  // vista con el código viejo y enseguida recargar.
  const lastViewRef = useRef(view)
  useLayoutEffect(() => {
    if (lastViewRef.current === view) return
    lastViewRef.current = view
    if (shouldReloadOnNavigation(view)) window.location.reload()
  }, [view])
  const [selectedEvent, setSelectedEvent] = useState(UPCOMING_EVENTS[0])
  const [pendingAthleteDestination, setPendingAthleteDestination] = useState(null)
  // Intent liviano al abrir el checkout desde Pagos / Torneos: p.ej. abrir
  // directo el selector de medio (“Elegir otro medio”) sin inventar un RPC.
  const [checkoutIntent, setCheckoutIntent] = useState(null)
  // La intención dura lo que dura el checkout, no hasta el primer render que la
  // usa: la pantalla de inscripción puede montarse dos veces al entrar y, si la
  // primera la consumía, la segunda abría el cobro en vez del selector de medio.
  useEffect(() => {
    if (view !== 'competition') setCheckoutIntent(null)
  }, [view])
  // `?section=` llega en los emails de pago; sin leerlo, "revisá el estado de
  // tu pago" abría la cuenta en la credencial.
  const [profileTab, setProfileTab] = useState(
    () => accountTabFromSectionParam() ?? defaultAccountTab(),
  )
  const [profileTabNonce, setProfileTabNonce] = useState(0)
  const [ticketEventSlug, setTicketEventSlug] = useState(() =>
    matchTicketsRoute() ? getTicketsRouteEventSlug() : null,
  )
  const [eventPageSlug, setEventPageSlug] = useState(() =>
    matchTicketsRoute() ? null : (matchEventPageRoute()?.eventSlug ?? null),
  )
  // Evento del checkout según la URL (/evento/:slug/inscripcion): con esto un
  // recargo o un link compartido vuelve al mismo checkout y no a la portada.
  const [checkoutRouteSlug, setCheckoutRouteSlug] = useState(
    () => matchRegistrationCheckoutRoute()?.eventSlug ?? null,
  )
  const paymentReturnInFlightRef = useRef(null)
  const app = useAppData()
  const shirtSeasons = useMembershipShirtNotice({
    session: app.session,
    memberships: app.memberships,
    enabled: !app.demoMode,
  })
  const getSession = app.getSession
  // Navegar sin esperar la descarga: un gesto de intención sobre un link baja
  // su sección, y en momentos libres se bajan las del menú (routePreload).
  useEffect(() => listenForPreloadIntent({ resolvePath: resolvePathnamePublicView }), [])
  const sessionRole = app.session?.role ?? null
  const sessionSeesAdmin = canViewAdmin(app.session)
  useEffect(() => {
    // El teléfono de la puerta no baja el panel ni el sitio público "por las
    // dudas": eran ~700 KB y más de 100 archivos por teléfono sobre el wifi de
    // la sede, compitiendo con la lista y los primeros escaneos (y compilando
    // JS en un teléfono de gama baja). El guardia no los abre.
    if (matchSecurityGateRoute() || sessionRole === 'seguridad_plu_arg') return undefined
    // La caja tampoco: Finanzas cobra desde el teléfono con la señal de la sede.
    if (matchCashDeskRoute()) return undefined
    const views = [
      ...(sessionRole === 'athlete_plu' ? ['profile'] : []),
      ...(sessionSeesAdmin ? ['admin'] : []),
      ...IDLE_PREFETCH_VIEWS,
    ]
    return prefetchViewsWhenIdle(views)
  }, [sessionRole, sessionSeesAdmin])
  // Re-renderiza cuando una ventana de inscripción abre o vence.
  useScheduleClock(app.adminEvents)
  // Frontera de lo público: todas las páginas leen el estado ya resuelto (cierre
  // y apertura programados incluidos), así que ninguna puede decir "abierta"
  // mientras otra dice "cerrada". El panel de staff sigue con el estado guardado.
  const publicEvents = getPublicCatalogEvents(
    app.adminEvents.filter((event) => event.published !== false),
    { includeDevelopmentStubs: false },
  ).map((event) =>
    withPublicEventStatus(event, new Date(), {
      registrationEnabled: app.checkoutAvailability?.registrationEnabled !== false,
    }),
  )
  const nextEvent = getNextUpcomingEvent(publicEvents) ?? UPCOMING_EVENTS[0]
  const featuredEvent = getFeaturedEvent(publicEvents) ?? UPCOMING_EVENTS[0]
  const catalogNavEvents = getCompetitionNavEvents(publicEvents)
  // Landings con el interruptor apagado: el menú las muestra y al tocarlas dice
  // "Plataforma en construcción". No entran a listados ni countdowns.
  const underConstructionEvents = getUnderConstructionEvents(app.adminEvents).map((event) =>
    withPublicEventStatus(event, new Date(), {
      registrationEnabled: app.checkoutAvailability?.registrationEnabled !== false,
    }),
  )
  const baseNavEvents =
    catalogNavEvents.length > 0 ? catalogNavEvents : [featuredEvent].filter((event) => event?.slug)
  const navEvents = [
    ...baseNavEvents,
    ...underConstructionEvents.filter(
      (event) => !baseNavEvents.some((item) => item.slug === event.slug),
    ),
  ]

  useEffect(() => {
    setSelectedEvent((current) => {
      const canonical = app.adminEvents.find((event) => event.slug === current?.slug)
      return canonical && canonical !== current ? canonical : current
    })
  }, [app.adminEvents])

  // Reload en `/perfil` con cookie de staff (sin atleta): la vista queda en
  // profile pero la sesión es staff y AthleteProfilePage no monta. Abrimos el
  // puente una sola vez para recuperar la cuenta con acceso Admin.
  //
  // Volver al panel desde el perfil pasa por el mismo estado (sesión staff con
  // la vista todavía en profile) durante un render: sin el cerrojo, este
  // efecto reabría el modo atleta y "Administración" terminaba en el login.
  const staffReturnPendingRef = useRef(false)
  useEffect(() => {
    if (view !== 'profile' && view !== 'membership') staffReturnPendingRef.current = false
  }, [view])
  useEffect(() => {
    if (app.sessionPending) return undefined
    if (view !== 'profile' && view !== 'membership') return undefined
    if (staffReturnPendingRef.current) return undefined
    if (!isStaffSession(app.session)) return undefined
    if (app.session?.role === 'athlete_plu') return undefined

    let cancelled = false
    void app.enterAthleteContext().catch((error) => {
      if (cancelled) return
      console.warn('No se pudo abrir el contexto de atleta tras restaurar la sesión.', error)
      if (error?.status !== 401) return
      app.clearInvalidSession()
      if (buildPublicViewPath('login')) pushPublicViewPath('login')
      setView('login')
    })
    return () => {
      cancelled = true
    }
  }, [app.clearInvalidSession, app.enterAthleteContext, app.session, app.sessionPending, view])

  // `/mi-cuenta` sin ninguna sesión (link de un mail abierto en otro
  // dispositivo, sesión vencida): antes quedaba en "página no encontrada".
  // Va al login y, al entrar, vuelve a la misma ficha (`?section=`, o Mis
  // entradas si trae un enlace para pasar compras a la cuenta).
  useEffect(() => {
    if (app.sessionPending) return
    if (view !== 'profile' && view !== 'membership') return
    if (app.session) return
    setPendingAthleteDestination({
      view: 'profile',
      options: { tab: accountTabFromSectionParam() ?? defaultAccountTab() },
    })
    if (buildPublicViewPath('login')) pushPublicViewPath('login')
    setView('login')
  }, [app.session, app.sessionPending, view])

  // `/admin` y `/admin/eventos/:slug` abren el panel. Sin sesión de staff, el
  // acceso es el mismo login que el resto del sitio; el staff, al entrar, ya
  // navega a admin.
  useEffect(() => {
    if (app.sessionPending) return
    if (view !== 'admin') return
    if (canViewAdmin(app.session)) return

    // El staff puede estar en modo atleta. `/admin` tiene que recuperar el
    // panel, igual que el ítem Administración del menú de cuenta.
    if (app.session?.role === 'athlete_plu' && app.session?.staffAvailable) {
      let cancelled = false
      staffReturnPendingRef.current = true
      void app.returnToStaffContext().catch((error) => {
        if (cancelled) return
        staffReturnPendingRef.current = false
        if (error?.status !== 401) {
          console.warn('No se pudo volver al panel staff desde /admin.', error)
        }
        if (buildPublicViewPath('login')) pushPublicViewPath('login')
        setView('login')
      })
      return () => {
        cancelled = true
      }
    }

    if (buildPublicViewPath('login')) pushPublicViewPath('login')
    setView('login')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.session, app.sessionPending, view])

  // Calendario → página de un evento (y de un evento a otro) es la misma vista
  // `events`: con la vista sola como clave no había transición ni vuelta al
  // tope, y entrar a un evento desde el footer dejaba la pantalla en el footer.
  const routeKey = view === 'events' && eventPageSlug ? `events:${eventPageSlug}` : view
  const routeKeyRef = useRef(routeKey)
  const scrollMemoryRef = useRef(new Map())
  const navKindRef = useRef('push')
  const ignoreScrollSaveRef = useRef(false)
  routeKeyRef.current = routeKey

  useEffect(() => {
    const previous = window.history.scrollRestoration
    window.history.scrollRestoration = 'manual'
    return () => {
      window.history.scrollRestoration = previous
    }
  }, [])

  useEffect(() => {
    const remember = () => {
      if (ignoreScrollSaveRef.current) return
      scrollMemoryRef.current.set(routeKeyRef.current, window.scrollY)
    }
    // El foco del ítem de la barra, si está fijo arriba, sube el scroll antes
    // del click. `pointerdown` alcanza a guardar la posición real; los dos
    // frames siguientes ignoran ese salto para no pisarla.
    const rememberBeforeFocus = (event) => {
      if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return
      remember()
      ignoreScrollSaveRef.current = true
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          ignoreScrollSaveRef.current = false
        })
      })
    }
    window.addEventListener('scroll', remember, { passive: true })
    window.addEventListener('pointerdown', rememberBeforeFocus, true)
    window.addEventListener('keydown', rememberBeforeFocus, true)
    return () => {
      window.removeEventListener('scroll', remember)
      window.removeEventListener('pointerdown', rememberBeforeFocus, true)
      window.removeEventListener('keydown', rememberBeforeFocus, true)
    }
  }, [])

  useEffect(() => {
    const top = navKindRef.current === 'pop' ? (scrollMemoryRef.current.get(routeKey) ?? 0) : 0
    navKindRef.current = 'push'
    ignoreScrollSaveRef.current = true
    scrollWindowTo(top)
    ignoreScrollSaveRef.current = false
    // Atrás: la página que vuelve puede no tener altura todavía (sigue el
    // fundido de la saliente o carga su chunk); se reintenta hasta que alcance.
    return top > 0 ? restoreScrollWhenReady(top) : undefined
  }, [routeKey])

  useEffect(() => {
    if (import.meta.env.DEV) window.__pluNav = setView
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const paymentReturn = params.get('payment')
    // `failure` llega cuando el pago se hizo con saldo de cuenta MP: esa opción
    // sale del sitio y vuelve por `back_urls`, así que sin conciliar acá el
    // rechazo quedaba sin mostrarse hasta que la persona entrara a Pagos por su
    // cuenta (o nunca, si no sabía que existía esa pantalla).
    if (!['success', 'pending', 'failure'].includes(paymentReturn ?? '')) return

    const orderId = params.get('order') || params.get('external_reference')
    if (!orderId) return

    const paymentId =
      params.get('payment_id') || params.get('collection_id') || params.get('data.id')
    const preferenceId = params.get('preference_id')
    const status = params.get('status') || params.get('collection_status') || paymentReturn
    const key = [orderId, paymentId, status].filter(Boolean).join(':')
    if (!key || paymentReturnInFlightRef.current === key) return
    if (window.sessionStorage?.getItem(`plu:mp-return:${key}`)) return

    paymentReturnInFlightRef.current = key
    const createdOrderMatches =
      app.createdOrder?.paymentId === orderId ||
      app.createdOrder?.orderId === orderId ||
      app.createdOrder?.id === orderId

    void reconcileMercadoPagoReturn({
      paymentOrderId: orderId,
      orderAccessToken: createdOrderMatches ? app.createdOrder?.orderAccessToken : undefined,
      paymentId,
      collectionId: params.get('collection_id'),
      preferenceId,
      status,
    })
      .then((result) => {
        if (result?.reconciled) {
          const orderConcept = result.order?.concept ?? result.order?.payment_order?.concept ?? null
          const orderStatus = result.order?.status ?? result.payment?.status ?? null
          // El estado conciliado manda sobre el `payment=` de la URL: si MP dice
          // rechazado, la persona tiene que caer en Pagos (ahí está el motivo y
          // el botón para reintentar), sin importar a qué tab la llevaría un
          // pago aprobado del mismo tipo de orden.
          const targetProfileTab =
            orderStatus === 'rechazado'
              ? ACCOUNT_PAYMENTS_TAB
              : ['registration', 'combo'].includes(orderConcept)
                ? ACCOUNT_EVENTS_TAB
                : ACCOUNT_CREDENTIAL_TAB
          window.dispatchEvent(
            new CustomEvent('plu:payment-updated', {
              detail: {
                orderId,
                status: result.order?.status ?? result.payment?.status ?? status,
              },
            }),
          )
          // Una entrada no tiene "perfil" al que volver -- quien compra no
          // tiene cuenta. El QR ya está en `createdOrder` (sobrevivió el
          // redirect por sessionStorage): mandarla a la genérica de "gracias"
          // la dejaba sin ver su entrada. Vuelve directo a la pantalla que ya
          // sabe mostrarla.
          // Rechazado también vuelve a Entradas: Pagos vive en /perfil, que a
          // quien compra sin cuenta le pide entrar. En Entradas la pestaña ve
          // la orden cerrada y abre el formulario con el aviso para reintentar.
          const ticketOrder =
            createdOrderMatches && app.createdOrder?.type === 'tickets' ? app.createdOrder : null
          if (ticketOrder) {
            pushTicketsRoute(ticketOrder.eventSlug)
            setTicketEventSlug(ticketOrder.eventSlug ?? null)
            setTransitionDirection(getTransitionDirection(view, 'tickets'))
            setView('tickets')
            return
          }
          const thanksTarget = orderStatus === 'rechazado'
            ? null
            : `/gracias?payment=${encodeURIComponent(paymentReturn)}&order=${encodeURIComponent(orderId)}`
          window.history.replaceState(
            { view: thanksTarget ? 'thanks' : 'profile' },
            '',
            thanksTarget ?? '/perfil',
          )
          setProfileTab(targetProfileTab)
          setProfileTabNonce((current) => current + 1)
          const targetView = thanksTarget ? 'thanks' : 'profile'
          setTransitionDirection(getTransitionDirection(view, targetView))
          setView(targetView)
        }
      })
      .catch((error) => {
        if (import.meta.env.DEV) console.info('[mp-return] conciliacion pendiente', error)
      })
      .finally(() => {
        window.sessionStorage?.setItem(`plu:mp-return:${key}`, '1')
        paymentReturnInFlightRef.current = null
      })
  }, [app.createdOrder, view])

  useEffect(() => {
    function onPopState() {
      navKindRef.current = 'pop'
      setTransitionDirection('back')
      const checkoutMatch = matchRegistrationCheckoutRoute()
      if (checkoutMatch) {
        setCheckoutRouteSlug(checkoutMatch.eventSlug)
        setView('competition')
        return
      }
      setCheckoutRouteSlug(null)
      if (matchTicketsRoute()) {
        setTicketEventSlug(getTicketsRouteEventSlug())
        setView('tickets')
        return
      }
      const eventPageMatch = matchEventPageRoute()
      if (eventPageMatch) {
        setEventPageSlug(eventPageMatch.eventSlug)
        setView('events')
        return
      }
      const adminEventMatch = matchAdminEventRoute()
      if (adminEventMatch) {
        setAdminEventWorkspaceSlug(adminEventMatch.eventSlug)
        setView('admin')
        return
      }
      // Salir de /admin/eventos/:slug tiene que soltar el slug: si no, el
      // workspace queda pegado y el listado nunca vuelve a aparecer.
      setAdminEventWorkspaceSlug(null)
      if (matchAdminPanelRoute()) {
        setView('admin')
        return
      }
      if (!isCanonicalPathname()) {
        setView('notFound')
        return
      }
      const publicView = matchPublicViewPath()
      if (publicView) {
        setEventPageSlug(null)
        if (publicView === 'profile') {
          const sectionTab = accountTabFromSectionParam()
          if (sectionTab) {
            setProfileTab(sectionTab)
            setProfileTabNonce((current) => current + 1)
          }
        }
        setView(publicView)
        return
      }
      setView((current) => {
        if (current === 'tickets') return 'pitbull'
        if (current === 'events') return 'home'
        // El checkout tiene URL propia: volver a `/` es volver a la portada.
        if (current === 'competition') return 'home'
        if (current === 'notFound') return 'home'
        if (current === 'admin') return 'home'
        if (matchPublicViewPath() == null && buildPublicViewPath(current)) return 'home'
        return current
      })
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [getSession])

  const navigate = useCallback(
    async (nextView, options = {}) => {
      let currentSession = getSession()
      let currentRole = currentSession?.role
      const afterLogin = resolveAfterLoginDestination(
        nextView,
        currentRole,
        pendingAthleteDestination,
      )
      const requestedView = afterLogin.view
      const resumedAthleteDestination = afterLogin === pendingAthleteDestination
      const requestedOptions = resumedAthleteDestination ? afterLogin.options : options
      const adminRequired = requestedView === 'admin'
      const athleteRequired = ['profile', 'membership', 'competition'].includes(requestedView)

      // Staff logueado que pide afiliación/inscripción: un request abre el modo atleta.
      if (athleteRequired && currentRole !== 'athlete_plu' && isStaffSession(currentSession)) {
        try {
          await app.enterAthleteContext()
          currentSession = getSession()
          currentRole = currentSession?.role
        } catch (error) {
          console.warn('No se pudo abrir el contexto de atleta para el staff.', error)
          // 401: la cookie de staff ya no existe. El avatar no puede seguir.
          // Otro error: el staff sigue adentro; no se lo manda al login.
          if (error?.status === 401) {
            app.clearInvalidSession()
            currentSession = null
            currentRole = undefined
          } else {
            return
          }
        }
      }

      // Staff en modo atleta que vuelve al panel.
      if (adminRequired && currentRole === 'athlete_plu' && currentSession?.staffAvailable) {
        staffReturnPendingRef.current = true
        try {
          await app.returnToStaffContext()
          currentSession = getSession()
          currentRole = currentSession?.role
        } catch (error) {
          staffReturnPendingRef.current = false
          // Sin sesión de staff, la persona de puerta va a SU link de
          // Seguridad, que acepta su clave de atleta. /acceder no la acepta y
          // la devolvía a su cuenta de atleta: nunca llegaba a la puerta.
          const doorSlug = currentSession?.staffDoorEventSlug
          if (typeof doorSlug === 'string' && doorSlug) {
            window.history.pushState({}, '', buildSecurityGatePath(doorSlug))
            setTransitionDirection(getTransitionDirection(view, 'admin'))
            navKindRef.current = 'push'
            setView('admin')
            return
          }
          if (error?.status !== 401) console.warn('No se pudo volver al panel staff.', error)
        }
      }

      const blocked =
        (adminRequired && !canViewAdmin(currentSession)) ||
        (athleteRequired && currentRole !== 'athlete_plu')
      // El pending de login sigue siendo `membership` para no perder la
      // intención. Recién acá se traduce al tab de la cuenta: un solo cobro,
      // el de `listMembershipPlans`, sin un checkout paralelo.
      const membershipCheckout = !blocked
        ? resolveMembershipCheckout(requestedView, requestedOptions)
        : { view: requestedView, options: requestedOptions }
      let resolvedView = blocked ? 'login' : membershipCheckout.view
      let resolvedOptions = blocked ? requestedOptions : membershipCheckout.options

      // openTickets en pitbull: ir a la página completa de entradas
      if (resolvedView === 'pitbull' && resolvedOptions.openTickets) {
        pushTicketsRoute(resolvedOptions.eventSlug)
        setTicketEventSlug(resolvedOptions.eventSlug ?? null)
        setTransitionDirection(getTransitionDirection(view, 'tickets'))
        navKindRef.current = 'push'
        setView('tickets')
        return
      }

      // Alias deprecado `/pitbull` → ficha canónica por slug (plantilla editorial).
      if (resolvedView === 'pitbull') {
        resolvedView = 'events'
        resolvedOptions = {
          ...resolvedOptions,
          eventSlug: resolvedOptions.eventSlug || PITBULL_CLASSIC_SLUG,
        }
      }

      if (blocked && athleteRequired) {
        if (!isStaffSession(currentSession) && !hasAccountSession(currentSession)) {
          app.clearInvalidSession()
        }
        setPendingAthleteDestination({ view: requestedView, options: requestedOptions })
      } else if (resumedAthleteDestination || (view === 'login' && resolvedView !== 'login')) {
        setPendingAthleteDestination(null)
      }

      if (resolvedView === 'tickets') {
        pushTicketsRoute(resolvedOptions.eventSlug)
        setTicketEventSlug(resolvedOptions.eventSlug ?? null)
      } else if (view === 'tickets' && resolvedView !== 'admin') {
        clearTicketsRoute()
      }

      if (resolvedView === 'events' && resolvedOptions.eventSlug) {
        pushEventPageRoute(resolvedOptions.eventSlug)
        setEventPageSlug(resolvedOptions.eventSlug)
      } else if (resolvedView === 'events') {
        clearEventPageRoute()
        setEventPageSlug(null)
        pushPublicViewPath('events')
      } else if (view === 'events' && resolvedView !== 'events') {
        // Si el destino tiene URL propia la empuja él. Limpiar antes dejaba una
        // entrada "/" intermedia: desde el evento, "Inscribirme" llevaba a
        // /crear-cuenta y "Atrás" caía en la portada en vez de volver al evento.
        if (
          !buildPublicViewPath(resolvedView) &&
          resolvedView !== 'competition' &&
          resolvedView !== 'admin'
        ) {
          clearEventPageRoute()
        }
        setEventPageSlug(null)
      }

      if (resolvedView === 'results') {
        writeResultsPath(resolvedOptions.meet)
      } else if (buildPublicViewPath(resolvedView) && !(resolvedView === 'events')) {
        pushPublicViewPath(resolvedView)
      } else if (
        matchPublicViewPath() &&
        resolvedView !== 'tickets' &&
        resolvedView !== 'events' &&
        resolvedView !== 'competition' &&
        resolvedView !== 'admin'
      ) {
        clearPublicViewPath()
      }

      if (resolvedView === 'admin') {
        if (!matchAdminEventRoute() && !matchSecurityGateRoute()) {
          pushAdminPanelRoute()
        }
      } else if (
        matchAdminPanelRoute() &&
        resolvedView !== 'tickets' &&
        resolvedView !== 'events' &&
        resolvedView !== 'competition'
      ) {
        const nextPath = buildPublicViewPath(resolvedView) ?? '/'
        window.history.pushState({ view: resolvedView }, '', nextPath)
      }

      if (view === 'notFound' && resolvedView !== 'notFound') {
        if (typeof window !== 'undefined' && !isCanonicalPathname()) {
          const nextPath = buildPublicViewPath(resolvedView) ?? '/'
          window.history.pushState({ view: resolvedView }, '', nextPath)
        }
      }

      if (resolvedView === 'profile') {
        setProfileTab(resolvedOptions.tab || defaultAccountTab())
        setProfileTabNonce((current) => current + 1)
      }
      if (resolvedView === 'competition' && resolvedOptions.eventSlug) {
        // `app.adminEvents` requiere el permiso `admin.events.read` — para
        // cualquier atleta normal queda vacío y este lookup nunca encontraba
        // nada, así que `selectedEvent` se quedaba con lo que hubiera antes
        // (otro torneo, o el de arranque) y la navegación por código secreto
        // terminaba en el checkout equivocado. `findRegistrableEvent` busca en
        // el catálogo público (más las landings en construcción que venden),
        // sin permiso de por medio.
        const promotionEvent = findRegistrableEvent(
          resolvedOptions.eventSlug,
          publicEvents,
          underConstructionEvents,
        )
        if (promotionEvent) setSelectedEvent(promotionEvent)
        pushRegistrationCheckoutRoute(resolvedOptions.eventSlug)
        setCheckoutRouteSlug(resolvedOptions.eventSlug)
      } else if (resolvedView !== 'competition' && matchRegistrationCheckoutRoute()) {
        // Salir del checkout a una vista sin URL propia (portada, perfil por
        // estado…): la barra no puede seguir diciendo /inscripcion.
        window.history.pushState({ view: resolvedView }, '', '/')
        setCheckoutRouteSlug(null)
      }

      setTransitionDirection(getTransitionDirection(view, resolvedView))
      navKindRef.current = 'push'
      setView(resolvedView)
    },
    [publicEvents, underConstructionEvents, getSession, pendingAthleteDestination, view, app.enterAthleteContext, app.returnToStaffContext, app.clearInvalidSession],
  )

  // Alias deprecado: `/pitbull` → `/evento/pitbull-classic-2026`.
  useEffect(() => {
    if (view !== 'pitbull') return
    navigate('events', { eventSlug: PITBULL_CLASSIC_SLUG })
  }, [view, navigate])

  async function selectEvent(event, options = {}) {
    // El slug viaja a la URL del checkout (/evento/:slug/inscripcion).
    const checkoutOptions = event?.slug ? { eventSlug: event.slug } : {}
    setSelectedEvent(event)
    setCheckoutIntent(options.checkoutIntent ?? null)
    if (app.checkoutAvailability?.registrationEnabled === false) {
      navigate('events', event?.slug ? { eventSlug: event.slug } : {})
      return
    }
    const current = getSession()
    if (current?.role !== 'athlete_plu') {
      if (isStaffSession(current)) {
        // Staff: puente a atleta e inscripción directa, sin /crear-cuenta.
        navigate('competition', checkoutOptions)
        return
      }
      // Conserva el evento elegido mientras la persona crea su ficha. Al
      // terminar el alta, `navigate('profile')` retoma automáticamente la
      // inscripción en vez de mandarla a empezar de nuevo desde el calendario.
      setPendingAthleteDestination({ view: 'competition', options: checkoutOptions })
      navigate('register')
      return
    }
    navigate('competition', checkoutOptions)
  }

  // Checkout abierto por URL (recargo, link compartido, atrás/adelante): se
  // resuelve el evento cuando hay sesión y catálogo. Sin cuenta de atleta pasa
  // por el mismo camino que "Inscribirme" (alta o puente de staff).
  useEffect(() => {
    if (view !== 'competition' || !checkoutRouteSlug || app.sessionPending) return
    const isAthlete = app.session?.role === 'athlete_plu'
    if (isAthlete && selectedEvent?.slug === checkoutRouteSlug) return
    const routeEvent = findRegistrableEvent(
      checkoutRouteSlug,
      publicEvents,
      underConstructionEvents,
    )
    if (!routeEvent) {
      if (app.publicCatalogSettled) navigate('events', { eventSlug: checkoutRouteSlug })
      return
    }
    if (isAthlete) {
      setSelectedEvent(routeEvent)
      return
    }
    // Sin cuenta de atleta, un link a la inscripción de un evento que no vende
    // (cerrado, agotado, finalizado) mandaba igual a crear la ficha "para
    // seguir con tu inscripción". El atleta logueado sí entra: puede tener una
    // orden pendiente que pagar o retomar en ese checkout.
    const registrationEnabled = app.checkoutAvailability?.registrationEnabled !== false
    if (
      !isStaffSession(app.session) &&
      !isEventRegistrationOpen(routeEvent, { registrationEnabled })
    ) {
      navigate('events', { eventSlug: checkoutRouteSlug })
      return
    }
    void selectEvent(routeEvent)
    // `selectEvent` se recrea en cada render; lo que decide son estos datos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    view,
    checkoutRouteSlug,
    app.sessionPending,
    app.session?.role,
    app.publicCatalogSettled,
    app.checkoutAvailability?.registrationEnabled,
    selectedEvent?.slug,
    publicEvents,
    underConstructionEvents,
  ])

  async function reauthenticateKeepingQueue(eventSlug) {
    if (typeof eventSlug === 'string' && eventSlug && !matchSecurityGateRoute()) {
      window.history.pushState({}, '', buildSecurityGatePath(eventSlug))
    }
    await app.logout({ notify: false, preserveOfflineQueue: true })
  }

  async function exitSecurityRoute() {
    window.history.pushState({}, '', '/')

    if (app.session?.eventId || app.session?.eventSlug) {
      await app.logout()
      setView('home')
      return
    }

    setView(canViewAdmin(app.session) ? 'admin' : 'home')
  }

  // Vuelta de la vinculación con Mercado Pago: corre en la ventana aparte que
  // abrió el panel, antes de cualquier decisión de vista o sesión.
  if (isMercadoPagoLinkResultRoute()) {
    return (
      <Suspense fallback={<PageLoadFallback />}>
        <MercadoPagoLinkResultPage />
      </Suspense>
    )
  }

  // Venta en puerta: el puesto, la puerta del panel y Seguridad la ofrecen
  // solo a quien opera la puerta o Finanzas. El servidor lo vuelve a decidir.
  const doorSaleProps = canSellAtDoor(app.session)
    ? {
        onSellAtDoor: app.sellAtDoor,
        onDiscardDoorSale: app.discardDoorSale,
        getDoorSaleDraft: app.getDoorSaleDraft,
        onGrantDoorCourtesy: app.grantDoorCourtesy,
      }
    : {}

  const cashDeskRoute = matchCashDeskRoute()
  if (cashDeskRoute) {
    return (
      <Suspense fallback={<PageLoadFallback />}>
        <CashDeskPage
          key={cashDeskRoute.eventSlug}
          eventSlug={cashDeskRoute.eventSlug}
          events={[...(app.adminEvents ?? []), ...(app.events ?? [])]}
          session={app.session}
          sessionPending={app.sessionPending}
          onLogin={app.login}
          onLogout={() => app.logout({ notify: false })}
        />
      </Suspense>
    )
  }

  const securityRoute = matchSecurityGateRoute() ??
    (view === 'admin' && app.session?.role === 'seguridad_plu_arg' && app.session.eventSlug
      ? { eventSlug: app.session.eventSlug }
      : null)
  if (securityRoute) {
    return (
      <Suspense fallback={<PageLoadFallback />}>
        <SecurityGatePage
          key={securityRoute.eventSlug}
          adminEvents={app.adminEvents}
          catalogEvents={app.events}
          athletes={app.athletes}
          canEnableTickets={canEnableTicketOrders(app.session)}
          canForceCheckIn={canOverrideCheckIn(app.session)}
          eventSlug={securityRoute.eventSlug}
          onApproveTicketOrder={app.approveTicketPurchase}
          onCheckInRegistration={app.checkInRegistrationAction}
          onCheckInTicket={app.checkInTicketAction}
          onExit={exitSecurityRoute}
          onLogin={app.login}
          onLoginWithToken={app.loginWithGateToken}
          onReauthenticate={reauthenticateKeepingQueue}
          onRedeemTicketAddon={app.redeemTicketAddonAction}
          onRefreshRegistrations={app.refreshAthleteData}
          onRefreshTickets={app.refreshTickets}
          onRejectTicketOrder={app.rejectTicketPurchase}
          registrations={app.registrations}
          session={app.session}
          sessionPending={app.sessionPending}
          tickets={app.tickets}
          {...doorSaleProps}
        />
      </Suspense>
    )
  }

  // Confirmación de cambio de email de staff. Va antes que todo lo demás: el
  // link se abre desde la casilla nueva, que puede no tener sesión.
  const emailChangeToken = readStaffEmailChangeToken()
  if (emailChangeToken) {
    return (
      <Suspense fallback={<PageLoadFallback />}>
        <StaffEmailChangePage
          token={emailChangeToken}
          onDone={async () => {
            clearStaffEmailChangeToken()
            await app.logout({ notify: false })
            setView('login')
          }}
        />
      </Suspense>
    )
  }

  const staffInvitationToken = readStaffInvitationToken()
  if (staffInvitationToken) {
    return (
      <Suspense fallback={<PageLoadFallback />}>
        <StaffInvitationPage
          token={staffInvitationToken}
          onLoadInvitation={previewStaffInvitationRequest}
          onAccept={async (payload) => {
            await app.acceptStaffInvitationAction(payload)
            clearStaffInvitationToken()
            setView('admin')
          }}
          onCancel={() => {
            clearStaffInvitationToken()
            setView('login')
          }}
        />
      </Suspense>
    )
  }

  // Cuenta con contraseña temporal: no puede operar hasta elegir una propia.
  // Espeja el corte que `requireAuth` ya hace del lado del servidor.
  if (app.session?.mustChangePassword) {
    return (
      <Suspense fallback={<PageLoadFallback />}>
        <StaffPasswordChangePage
          session={app.session}
          onChangePassword={app.changeOwnPasswordAction}
          onLogout={async () => {
            await app.logout()
            setView('home')
          }}
        />
      </Suspense>
    )
  }

  // Verificación pública de documentos oficiales (destino del QR impreso).
  const verifyDocument = readVerifyDocumentRoute()
  if (verifyDocument) {
    return (
      <Suspense fallback={<PageLoadFallback />}>
        <VerifyDocumentPage code={verifyDocument.code} />
      </Suspense>
    )
  }

  const credential = readCredentialParams()
  if (credential) {
    return (
      <Suspense fallback={<PageLoadFallback />}>
        <CredentialPage
          code={credential.code}
          eventSlug={credential.eventSlug}
          type={credential.type}
          onCheckIn={canCheckIn(app.session) ? app.checkInTicketAction : undefined}
          onCheckInRegistration={
            canCheckIn(app.session) ? app.checkInRegistrationAction : undefined
          }
        />
      </Suspense>
    )
  }

  if (view === 'admin' && (app.sessionPending || !canViewAdmin(app.session))) {
    return <PageLoadFallback variant="admin" />
  }

  if (view === 'admin' && canViewAdmin(app.session)) {
    if (isCheckinOnly(app.session)) {
      const checkinEvent = resolveCheckinEvent(app.session, app.adminEvents)
      return (
        <Suspense fallback={<PageLoadFallback variant="admin" />}>
          <CheckInAppPage
            key={checkinEvent?.slug}
            athletes={app.athletes}
            canCheckIn={canCheckIn(app.session)}
            canEnableTickets={canEnableTicketOrders(app.session)}
            canForceCheckIn={canOverrideCheckIn(app.session)}
            canEnableToday={canSetTicketAccessWindow(app.session)}
            eventDays={checkinEvent?.eventDays ?? []}
            eventSlug={checkinEvent?.slug}
            eventTitle={checkinEvent?.title}
            ticketTypes={checkinEvent?.ticketTypes ?? []}
            {...doorSaleProps}
            onApproveTicketOrder={app.approveTicketPurchase}
            onCheckInRegistration={app.checkInRegistrationAction}
            onCheckInTicket={app.checkInTicketAction}
            onExit={() => navigate('home')}
            onReauthenticate={reauthenticateKeepingQueue}
            onRedeemTicketAddon={app.redeemTicketAddonAction}
            onRefreshRegistrations={app.refreshAthleteData}
            onRefreshTickets={app.refreshTickets}
            onRejectTicketOrder={app.rejectTicketPurchase}
            registrations={app.registrations}
            roleLabel={getRoleLabel(app.session)}
            securityZone={app.session?.securityZone ?? null}
            tickets={app.tickets}
          />
        </Suspense>
      )
    }

    if (isEventScopedSession(app.session)) {
      return (
        <Suspense fallback={<PageLoadFallback variant="admin" />}>
          <OrganizerAppPage
            adminEvents={app.adminEvents}
            adminEventsError={app.adminEventsError}
            adminEventsLoading={app.adminEventsLoading}
            adminEventWorkspaceSlug={adminEventWorkspaceSlug}
            athletes={app.athletes}
            authorization={app.session}
            gatePendingIds={app.gatePendingIds}
            onApprovePayment={app.handleApprovePayment}
            onApproveTicketOrder={app.approveTicketPurchase}
            onAssignSecurityZone={app.assignSecurityZoneAction}
            onClearEventPriceSchedule={app.clearEventRegistrationPriceSchedule}
            onCreateSecurityAccessLink={app.createSecurityAccessLinkAction}
            onCreateSecurityUser={app.createSecurityUserAction}
            onCreateSecurityUsersBulk={app.createSecurityUsersBulkAction}
            onCreateSecurityZone={app.createSecurityZoneAction}
            onDeactivateAllSecurityUsers={app.deactivateAllSecurityUsersAction}
            onDeleteSecurityZone={app.deleteSecurityZoneAction}
            onExit={() => navigate('home')}
            onGetEventScanReport={app.getEventScanReportAction}
            onListSecurityUsers={app.listSecurityUsersForEventAction}
            onListSecurityZones={app.listSecurityZonesAction}
            onManageCheckin={
              hasPermission(app.session, 'admin.checkin.execute')
                ? (event) => {
                    if (!event?.slug) return
                    window.open(
                      buildSecurityGatePath(event.slug),
                      '_blank',
                      'noopener,noreferrer',
                    )
                  }
                : undefined
            }
            onPresetSecurityZones={app.presetSecurityZonesAction}
            onRefreshAdminEvents={app.refreshAdminEvents}
            onRefreshPayments={app.refreshPendingTicketOrders}
            onRejectPayment={app.handleRejectPayment}
            onRejectTicketOrder={app.rejectTicketPurchase}
            onSaveEvent={app.saveAdminEvent}
            onSetEventLogo={app.setAdminEventLogo}
            onSetEventRegistrationPrice={app.setEventRegistrationPrice}
            onSetRegistrationStatus={app.setRegistrationStatusAction}
            onSetTicketAccessOverride={app.setTicketAccessOverrideAction}
            onUpdateSecurityUserStatus={app.updateSecurityUserStatusAction}
            onUpdateSecurityUserProfile={app.updateSecurityUserProfileAction}
            onUpdateSecurityZone={app.updateSecurityZoneAction}
            payments={app.payments}
            pendingTicketOrders={app.pendingTicketOrders}
            registrations={app.registrations}
            roleLabel={getRoleLabel(app.session)}
            tickets={app.tickets}
          />
        </Suspense>
      )
    }

    return (
      <Suspense fallback={<PageLoadFallback variant="admin" />}>
        <AdminPage
          canCheckIn={canCheckIn(app.session)}
          authorization={app.session}
          allowedSections={getAllowedAdminSections(app.session)}
          canManageUsers={canManageUsers(app.session)}
          canViewScanReport={canViewScanReport(app.session)}
          canDeleteUsers={canDeleteUsers(app.session)}
          canDeleteAthletes={canDeleteAthletes(app.session)}
          canDeleteEvents={canDeleteEvents(app.session)}
          canDeleteMemberships={canDeleteMemberships(app.session)}
          canDeleteRegistrations={canDeleteRegistrations(app.session)}
          dashboardOverview={app.dashboardOverview}
          adminEvents={app.adminEvents}
          adminEventsLoading={app.adminEventsLoading}
          adminEventsError={app.adminEventsError}
          athleteDataLoading={app.athleteDataLoading}
          athleteDataRefreshing={app.athleteDataRefreshing}
          athleteDataSyncedAt={app.athleteDataSyncedAt}
          athleteDataError={app.athleteDataError}
          filters={app.filters}
          filteredRegistrations={app.filteredRegistrations}
          gatePendingIds={app.gatePendingIds}
          enrichedMemberships={app.enrichedMemberships}
          pendingActions={app.pendingActions}
          dismissedQueueItemsLoading={app.dismissedQueueItemsLoading}
          onDismissQueueItem={app.dismissQueueItem}
          onUndismissQueueItem={app.undismissQueueItem}
          adminNavBadges={app.adminNavBadges}
          adminEventWorkspaceSlug={adminEventWorkspaceSlug}
          getAthleteDetail={app.getAthleteDetail}
          onApprovePayment={app.handleApprovePayment}
          onForceSettlePayment={app.handleForceSettlePayment}
          onRejectPayment={app.handleRejectPayment}
          onSetMembershipStatus={app.setMembershipStatusAction}
          onSetRegistrationStatus={app.setRegistrationStatusAction}
          onBulkSetRegistrationStatus={app.bulkSetRegistrationStatusAction}
          onNotifyRegistrations={app.notifyRegistrationsAction}
          onPreviewRegistrationNotification={app.previewRegistrationNotificationAction}
          onApproveTicketPurchase={app.approveTicketPurchase}
          onReopenTicketOrder={app.reopenTicketPurchase}
          onSettleTicketOrder={app.settleCancelledTicketPurchase}
          {...doorSaleProps}
          onRejectTicketOrder={app.rejectTicketPurchase}
          onCreateManualTicketOrder={app.createManualTicketSale}
          onCheckInRegistration={app.checkInRegistrationAction}
          onCheckInTicket={app.checkInTicketAction}
          onRedeemTicketAddon={app.redeemTicketAddonAction}
          onRefreshTickets={app.refreshTickets}
          onRefreshPendingTicketOrders={app.refreshPendingTicketOrders}
          onRefreshAdminEvents={app.refreshAdminEvents}
          onRefreshAthleteData={app.refreshAthleteData}
          pricingConfiguration={app.pricingConfiguration}
          pricingLoading={app.pricingLoading}
          pricingError={app.pricingError}
          registrationAccessConfiguration={app.registrationAccessConfiguration}
          registrationAccessLoading={app.registrationAccessLoading}
          registrationAccessError={app.registrationAccessError}
          onRefreshRegistrationAccess={app.refreshRegistrationAccessConfiguration}
          onSaveRegistrationAccessGate={app.saveRegistrationAccessGate}
          onDeleteRegistrationAccessGate={app.deleteRegistrationAccessGate}
          onRefreshCheckoutAvailability={app.refreshCheckoutAvailability}
          onRefreshPricing={app.refreshPricingConfiguration}
          onCreateMembershipPlanVersion={app.createMembershipPlanVersion}
          onDeleteMembershipPlan={app.deleteMembershipPlan}
          onSetMembershipPlanActive={app.setMembershipPlanActive}
          onSetMembershipPlanRetirement={app.setMembershipPlanRetirement}
          onSetEventRegistrationPrice={app.setEventRegistrationPrice}
          onSetEventRegistrationWisePrice={app.setEventRegistrationWisePrice}
          onClearEventPriceSchedule={app.clearEventRegistrationPriceSchedule}
          onUpsertDiscountCode={app.upsertDiscountCode}
          onSetDiscountCodeState={app.setDiscountCodeState}
          onDeleteDiscountCode={app.deleteDiscountCode}
          onSimulatePromotionCode={app.simulatePromotionCode}
          onFetchDiscountCodeRedemptions={app.fetchDiscountCodeRedemptions}
          billingSubscriptions={app.billingSubscriptions}
          billingSubscriptionsLoading={app.billingSubscriptionsLoading}
          billingSubscriptionsError={app.billingSubscriptionsError}
          onRefreshBillingSubscriptions={app.refreshBillingSubscriptions}
          onCancelBillingSubscription={app.cancelBillingSubscription}
          onCreateSecurityUser={app.createSecurityUserAction}
          onCreateSecurityUsersBulk={app.createSecurityUsersBulkAction}
          onCreateSecurityAccessLink={app.createSecurityAccessLinkAction}
          onDeactivateAllSecurityUsers={app.deactivateAllSecurityUsersAction}
          onListSecurityUsers={app.listSecurityUsersForEventAction}
          onGetEventScanReport={app.getEventScanReportAction}
          onSetTicketAccessOverride={app.setTicketAccessOverrideAction}
          onUpdateSecurityUserStatus={app.updateSecurityUserStatusAction}
          onUpdateSecurityUserProfile={app.updateSecurityUserProfileAction}
          onListSecurityZones={app.listSecurityZonesAction}
          onCreateSecurityZone={app.createSecurityZoneAction}
          onUpdateSecurityZone={app.updateSecurityZoneAction}
          onDeleteSecurityZone={app.deleteSecurityZoneAction}
          onPresetSecurityZones={app.presetSecurityZonesAction}
          onAssignSecurityZone={app.assignSecurityZoneAction}
          onCreateUser={app.createUserAction}
          onDeleteUser={app.deleteUserAction}
          onRequestEmailChange={app.requestEmailChangeAction}
          onResetStaffPassword={app.resetStaffPasswordAction}
          onUpdateStaffProfile={app.updateStaffUserProfileAction}
          onDeleteAthlete={app.deleteAthleteAction}
          onBulkUpdateAthletes={app.bulkUpdateAthletesAction}
          onNotifyAthletesIncomplete={app.sendAthleteProfileNoticesBulkAction}
          onUpdateAthlete={app.updateAthleteAction}
          onNotifyAthleteProfile={app.sendAthleteProfileNoticeAction}
          onDeleteMembership={app.deleteMembershipAction}
          onDeleteRegistration={app.deleteRegistrationAction}
          onSetRegistrationPublicVisibility={app.setRegistrationPublicVisibilityAction}
          onCreateRole={app.createAccessRoleAction}
          onExportAdmin={app.exportAdminCsv}
          onExportPluUsa={app.exportPluUsaCsv}
          onExportLifters={app.exportLiftersXls}
          onFetchLiftersReadiness={app.fetchLiftersReadiness}
          onSaveEvent={app.saveAdminEvent}
          onDeleteEvent={app.deleteAdminEvent}
          onFetchEventDeleteImpact={app.fetchAdminEventDeleteImpact}
          onSetEventState={app.setAdminEventState}
          onSetEventLogo={app.setAdminEventLogo}
          onScheduleAssigned={app.handleScheduleAssigned}
          onSetFilters={app.setFilters}
          onUpdateUserRole={app.updateUserRoleAction}
          onBulkUpdateUserRole={app.bulkUpdateUserRoleAction}
          onUpdateUserStatus={app.updateUserStatusAction}
          onSetUserEventAccess={app.setUserEventAccessAction}
          onSetUserEventSecurityTitle={app.setUserEventSecurityTitleAction}
          onUpdateRolePermissions={app.updateAccessRolePermissionsAction}
          onUpdateRoleStatus={app.updateAccessRoleStatusAction}
          payments={app.payments}
          pendingTicketOrders={app.pendingTicketOrders}
          pendingTicketOrdersLoading={app.pendingTicketOrdersLoading}
          pendingTicketOrdersError={app.pendingTicketOrdersError}
          athletes={app.athletes}
          registrations={app.registrations}
          tickets={app.tickets}
          users={app.users}
          accessRoles={app.accessRoles}
          roleActivity={app.roleActivity}
          permissionCatalog={app.permissionCatalog}
          roleLabel={getRoleLabel(app.session)}
          isPluUsaPartner={isPluUsaPartner(app.session)}
          isCheckinOnly={false}
          onExit={() => navigate('home')}
          onOpenProfile={() => navigate('profile')}
          onReauthenticate={reauthenticateKeepingQueue}
        />
      </Suspense>
    )
  }

  const eventPageEvent = eventPageSlug
    ? (publicEvents.find((event) => event.slug === eventPageSlug) ??
      underConstructionEvents.find((event) => event.slug === eventPageSlug) ??
      null)
    : null
  const showUnderConstruction =
    view === 'events' &&
    Boolean(eventPageEvent) &&
    isUnderConstructionEvent(eventPageEvent)
  const eventPageLandingSeo = eventPageEvent ? eventLandingSeo(eventPageEvent) : null
  const showEditorialLanding =
    !showUnderConstruction &&
    ((view === 'events' && eventPageEvent && eventHasEditorialLanding(eventPageEvent)) ||
      view === 'pitbull')
  const showSubmissionLanding =
    !showUnderConstruction &&
    view === 'events' &&
    eventPageEvent &&
    eventHasSubmissionLanding(eventPageEvent)
  const showBuilderLanding =
    !showUnderConstruction &&
    view === 'events' &&
    Boolean(eventPageEvent) &&
    eventHasBuilderLanding(eventPageEvent)
  const showMeetLanding =
    !showUnderConstruction &&
    view === 'events' &&
    Boolean(eventPageEvent) &&
    eventHasMeetLanding(eventPageEvent)
  const Page = showUnderConstruction
    ? EventUnderConstructionPage
    : showBuilderLanding
    ? EventBuilderLandingPage
    : showSubmissionLanding
    ? SubmissionLandingPage
    : showEditorialLanding
      ? EventLandingEditorial
      : showMeetLanding
        ? EventMeetPage
      : view === 'competition'
        ? // Checkout por URL mientras se resuelve la sesión: espera, no 404.
          PageLoadFallback
        : PUBLIC_VIEWS[view] || NotFoundPage

  // Quien compra entradas con la sesión abierta compra "como sí mismo": sus
  // datos precargan el checkout y la compra termina en Mis entradas (el
  // backend la asocia por DNI o por mail verificado de la cuenta).
  const ticketAccount =
    view === 'tickets' && app.session?.role === 'athlete_plu'
      ? (() => {
          const athlete = app.athletes.find((item) => item.id === app.session.athleteId)
          return {
            name: athlete?.fullName ?? app.session.name ?? '',
            email: athlete?.email ?? app.session.email ?? '',
            dni: athlete?.documentId ?? '',
            emailVerified: Boolean(athlete?.emailVerifiedAt),
          }
        })()
      : null

  const editorialPageProps = {
    onNavigate: navigate,
    onSelectEvent: selectEvent,
    events: publicEvents,
    eventSlug: view === 'pitbull' ? PITBULL_CLASSIC_SLUG : eventPageSlug,
    session: app.session,
    memberships: app.memberships,
    registrations: app.registrations,
    checkoutAvailability: app.checkoutAvailability,
  }

  const pageProps = showUnderConstruction
    ? {
        event: eventPageEvent,
        backView: viewTrail.previous === 'home' ? 'home' : 'events',
        onNavigate: navigate,
        onSelectEvent: selectEvent,
        registrationEnabled: app.checkoutAvailability?.registrationEnabled !== false,
      }
    : showBuilderLanding || showSubmissionLanding
    ? {
        onNavigate: navigate,
        onSelectEvent: selectEvent,
        events: publicEvents,
        eventSlug: eventPageSlug,
        checkoutAvailability: app.checkoutAvailability,
      }
    : showEditorialLanding
    ? editorialPageProps
    : showMeetLanding
    ? {
        event: eventPageEvent,
        onNavigate: navigate,
        onSelectEvent: selectEvent,
        session: app.session,
        memberships: app.memberships,
        registrations: app.registrations,
        checkoutAvailability: app.checkoutAvailability,
      }
    : view === 'register'
      ? {
          createdOrder: app.createdOrder,
          form: app.form,
          onApprovePayment: app.handleApprovePayment,
          flow: 'profile',
          // El alta que viene de "Inscribirme" dice a qué torneo vuelve.
          resumeEventTitle:
            pendingAthleteDestination?.view === 'competition' ? (selectedEvent?.title ?? null) : null,
          onNavigate: navigate,
          onSubmit: app.registerAthlete,
          onUpdateForm: app.updateForm,
          total: 0,
          checkoutAvailability: app.checkoutAvailability,
        }
      : view === 'login'
        ? { onNavigate: navigate, onLogin: app.login }
        : view === 'events'
          ? {
              onNavigate: navigate,
              onSelectEvent: selectEvent,
              events: publicEvents,
              underConstructionEvents,
              initialEventSlug: eventPageSlug,
              session: app.session,
              memberships: app.memberships,
              registrations: app.registrations,
              checkoutAvailability: app.checkoutAvailability,
            }
          : view === 'home'
            ? {
                onNavigate: navigate,
                onSelectEvent: selectEvent,
                events: publicEvents,
                underConstructionEvents,
                session: app.session,
                memberships: app.memberships,
                registrations: app.registrations,
                checkoutAvailability: app.checkoutAvailability,
              }
            : view === 'pitbull'
              ? editorialPageProps
              : view === 'shop'
                ? { onNavigate: navigate, events: publicEvents }
                : view === 'tickets'
                  ? {
                      onNavigate: navigate,
                      event: nextEvent,
                      events: publicEvents,
                      initialEventSlug: ticketEventSlug,
                      tickets: app.tickets,
                      account: ticketAccount,
                      createdOrder: app.createdOrder,
                      onSubmitTicketPurchase: app.submitTicketPurchase,
                      onUploadPaymentProof: app.uploadTicketPaymentProofAction,
                      onUploadProofByLink: app.uploadTicketProofByLink,
                      onLookupTicketOrder: app.lookupTicketOrderAction,
                      onSwitchPaymentMethod: app.abandonTicketOrderAction,
                      onStartNewPurchase: app.clearCreatedOrder,
                      session: app.session,
                    }
                  : view === 'results'
                    ? { onNavigate: navigate, events: publicEvents }
                    : view === 'members'
                      ? {
                          memberships: app.memberships,
                          onNavigate: navigate,
                          onSelectEvent: selectEvent,
                          session: app.session,
                          events: publicEvents,
                          checkoutAvailability: app.checkoutAvailability,
                        }
                      : view === 'staffApplication'
                        ? {
                            onNavigate: navigate,
                            session: app.session,
                            athletes: app.athletes,
                          }
                        : { onNavigate: navigate }

  const showAthleteAccount =
    app.session?.role === 'athlete_plu' && (view === 'profile' || view === 'membership')

  if (showAthleteAccount) {
    return (
      <PrivateLayout
        app={app}
        shirtSeasons={shirtSeasons}
        view="profile"
        navigate={navigate}
        transitionDirection={transitionDirection}
        helpEvent={featuredEvent}
        navEvents={navEvents}
        onSelectEvent={selectEvent}
      >
        <Suspense fallback={<PageLoadFallback variant="account" />}>
          <AthleteProfilePage
            athlete={app.athletes.find((item) => item.id === app.session.athleteId)}
            memberships={app.memberships}
            onActivateMembership={app.activateDemoMembership}
            onCancelMembership={app.cancelDemoMembership}
            onStartMembershipPayment={app.startMembershipPayment}
            onStartOfferPayment={app.startOfferPayment}
            demoMode={app.demoMode}
            onNavigate={navigate}
            onSelectEvent={selectEvent}
            onUpdateProfile={app.updateAthleteProfileAction}
            onUpdatePhoto={app.updateAthletePhotoAction}
            onUploadDocument={app.uploadAthleteDocumentAction}
            onSaveMembershipFile={app.saveMembershipFileAction}
            onRemovePhoto={app.removeAthletePhotoAction}
            onReadProfileNotice={app.markAthleteProfileNoticeReadAction}
            onDismissProfileNotice={app.dismissAthleteProfileNoticeAction}
            onSaveCoach={app.saveMyCoachAction}
            shirtSeasons={shirtSeasons}
            payments={app.payments}
            registrations={app.registrations}
            session={app.session}
            events={publicEvents}
            initialTab={view === 'membership' ? ACCOUNT_MEMBERSHIP_TAB : profileTab}
            tabNonce={profileTabNonce}
            checkoutAvailability={app.checkoutAvailability}
          />
        </Suspense>
      </PrivateLayout>
    )
  }

  if (view === 'competition' && app.session?.role === 'athlete_plu') {
    const athlete = app.athletes.find((item) => item.id === app.session.athleteId)
    // Con una landing en construcción que vende, el evento no está en el
    // catálogo: sin buscarlo ahí el checkout caía en el destacado y la persona
    // terminaba pagando otro torneo.
    const competitionEvent =
      findRegistrableEvent(selectedEvent?.slug, publicEvents, underConstructionEvents) ??
      featuredEvent ??
      selectedEvent
    return (
      <PrivateLayout
        app={app}
        shirtSeasons={shirtSeasons}
        view={view}
        navigate={navigate}
        transitionDirection={transitionDirection}
        helpEvent={competitionEvent}
        navEvents={navEvents}
        onSelectEvent={selectEvent}
      >
        <Suspense fallback={<PageLoadFallback />}>
          <RegisterPage
            athlete={athlete}
            createdOrder={app.createdOrder}
            event={competitionEvent}
            flow="competition"
            form={app.form}
            memberships={app.memberships}
            onApprovePayment={app.handleApprovePayment}
            onClearCreatedOrder={app.clearCreatedOrder}
            onNavigate={navigate}
            onUploadDocument={app.uploadAthleteDocumentAction}
            onSubmit={app.submitCompetition}
            onUpdateForm={app.updateForm}
            // Con qué reconstruir la orden abierta después de una recarga: sin
            // esto el checkout sólo conocía la que se hubiera creado en esta
            // misma sesión.
            payments={app.payments}
            registrations={app.registrations}
            checkoutAvailability={app.checkoutAvailability}
            checkoutIntent={checkoutIntent}
            // El precio de la inscripción sale del evento: la RPC cobra
            // `events.price`, así que la constante fija mostraba un total que no
            // era el que se iba a cobrar apenas el panel tocaba el precio.
            total={resolveEventPricing(competitionEvent).registration}
          />
        </Suspense>
      </PrivateLayout>
    )
  }

  return (
    <div className="app-shell">
      {/* Resuelve el deep link /?verificar=<token> del email de confirmación.
          Se monta acá, fuera de PageTransition, para que el aviso no se pierda
          al cambiar de vista. */}
      <EmailVerificationNotice />
      <SessionNotice onNavigate={navigate} />
      <PaymentsMockBanner />
      <CookieConsent />
      {/* Sin sesión y con una copia del QR guardada en el teléfono: el botón
          para mostrarla en la puerta sin señal (src/lib/offlinePassCopy.js). */}
      <OfflinePassLauncher session={app.session} sessionPending={app.sessionPending} />
      <DocumentMetaSync
        view={view}
        eventSlug={view === 'events' || showEditorialLanding || showSubmissionLanding || showBuilderLanding || showMeetLanding ? eventPageSlug : null}
        eventTitle={
          (view === 'events' || showEditorialLanding || showSubmissionLanding || showBuilderLanding || showMeetLanding) && eventPageSlug
            ? eventPageEvent?.title
            : null
        }
        metaTitle={
          eventPageLandingSeo?.hasCustomTitle ? eventPageLandingSeo.title : null
        }
        metaDescription={
          eventPageLandingSeo?.hasCustomDescription
            ? eventPageLandingSeo.description
            : null
        }
        metaImage={eventPageEvent?.heroImageUrl || null}
      />
      <AnalyticsTracker view={view} />
      <NavbarPublic
        activeEventSlug={eventPageSlug}
        activeView={view}
        latestEvent={featuredEvent}
        navEvents={navEvents}
        memberships={app.memberships}
        onLogout={app.logout}
        onNavigate={navigate}
        session={app.session}
        sessionPending={app.sessionPending}
        profileNotice={athleteVisibleNotice(app)}
        profileNoticeUnread={athleteProfileNoticeUnread(app)}
        coachQuestionPending={isCoachQuestionPending(currentAthleteRecord(app))}
        shirtSeasons={shirtSeasons}
        onReadProfileNotice={app.markAthleteProfileNoticeReadAction}
      />
      <PageTransition
        viewKey={routeKey}
        direction={transitionDirection}
        id="main-content"
        tabIndex={-1}
      >
        <PageErrorBoundary onGoHome={() => navigate('home')} resetKey={routeKey}>
          <Suspense fallback={<PageLoadFallback />}>
            <Page {...pageProps} />
          </Suspense>
        </PageErrorBoundary>
      </PageTransition>
      {!['login', 'register'].includes(view) && (
        <Footer
          onNavigate={navigate}
          navEvents={navEvents}
          // El cierre a sangre depende de la página (Footer → CLOSING_BY_VIEW);
          // en Gracias no hay cierre: recién pagó. La ficha de un evento es
          // `events` con slug: tiene su propia acción, no la del calendario.
          view={view === 'events' && eventPageSlug ? 'eventPage' : view}
        />
      )}
      <MobileTabBar
        view={view}
        session={app.session}
        sessionPending={app.sessionPending}
        profileNoticeUnread={athleteProfileNoticeUnread(app) || shirtSeasons.length > 0}
        onNavigate={navigate}
      />
      {/* Fuera de PageTransition: el botón de ayuda no se desmonta al cambiar
          de pantalla, así que sigue estando donde la persona lo dejó. */}
      <HelpLayer
        event={featuredEvent}
        memberships={app.memberships}
        onNavigate={navigate}
        onSelectEvent={selectEvent}
        registrations={app.registrations}
        session={app.session}
        view={view}
      />
    </div>
  )
}

function PrivateLayout({
  app,
  shirtSeasons,
  children,
  navigate,
  view,
  transitionDirection,
  helpEvent = null,
  navEvents = [],
  onSelectEvent,
}) {
  return (
    <div className="app-shell">
      <EmailVerificationNotice />
      <SessionNotice onNavigate={navigate} />
      <PaymentsMockBanner />
      <CookieConsent />
      <DocumentMetaSync view={view} />
      <AnalyticsTracker view={view} />
      <NavbarPublic
        activeView={view}
        latestEvent={
          getFeaturedEvent(app.adminEvents.filter((event) => event.published !== false)) ??
          UPCOMING_EVENTS[0]
        }
        navEvents={navEvents}
        memberships={app.memberships}
        onLogout={async () => {
          await app.logout()
          navigate('home')
        }}
        onNavigate={navigate}
        sessionPending={app.sessionPending}
        session={app.session}
        profileNotice={athleteVisibleNotice(app)}
        profileNoticeUnread={athleteProfileNoticeUnread(app)}
        coachQuestionPending={isCoachQuestionPending(currentAthleteRecord(app))}
        shirtSeasons={shirtSeasons}
        onReadProfileNotice={app.markAthleteProfileNoticeReadAction}
      />
      <PageTransition
        viewKey={view}
        direction={transitionDirection}
        id="main-content"
        tabIndex={-1}
      >
        <PageErrorBoundary onGoHome={() => navigate('home')} resetKey={view}>
          <Suspense fallback={<PageLoadFallback />}>{children}</Suspense>
        </PageErrorBoundary>
      </PageTransition>
      <Footer
        onNavigate={navigate}
        navEvents={navEvents}
        // Área logueada: "Afiliarme ahora" le habla a quien todavía no tiene
        // cuenta, y adentro compite con la próxima acción del atleta.
        checkoutFocus
      />
      <MobileTabBar
        view={view}
        session={app.session}
        sessionPending={app.sessionPending}
        profileNoticeUnread={athleteProfileNoticeUnread(app) || shirtSeasons.length > 0}
        onNavigate={navigate}
      />
      <HelpLayer
        event={helpEvent}
        memberships={app.memberships}
        onNavigate={navigate}
        onSelectEvent={onSelectEvent}
        registrations={app.registrations}
        session={app.session}
        view={view}
      />
    </div>
  )
}
