import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import '../styles/layout/admin-shell.css'
import '../styles/pages/admin.css'
import '../styles/pages/admin-institutional.css'
import '../styles/pages/admin-minimal.css'
import '../styles/pages/admin-dashboard-bento.css'
import '../styles/pages/admin-audit.css'
import '../styles/pages/admin-analytics.css'
import '../styles/pages/admin-pricing.css'
import '../styles/pages/admin-event-console.css'
import '../styles/pages/admin-modals.css'
import '../styles/pages/admin-account.css'
import '../styles/pages/admin-staff-applications.css'
import AdminShell from '../components/layout/AdminShell.jsx'
import AccountDialog from '../components/admin/AccountDialog.jsx'
import AdminActionToasts from '../components/admin/AdminActionToasts.jsx'
import AdminLiveSyncBadge from '../components/admin/AdminLiveSyncBadge.jsx'
import PageLoadFallback from '../components/ui/PageLoadFallback.jsx'
import PageSkeleton from '../components/ui/PageSkeleton.jsx'
import ErrorState from '../components/ui/ErrorState.jsx'
import lazyWithRetry from '../lib/lazyWithRetry.js'
import { withPendingCount } from '../lib/documentMeta.js'
// `DashboardSection` es la vista de entrada para casi todos los roles, así
// que queda eager -- lazy-cargarla solo agregaría un flash de Suspense sin
// bajar bytes reales. El resto de las secciones se cargan bajo demanda: un
// operador que solo usa Atletas y Pagos no tiene por qué bajar el código de
// Roles, Auditoría, Tienda o PLU USA.
import DashboardSection from './admin/DashboardSection.jsx'
import {
  clearAdminEventRoute,
  pushAdminEventRoute,
  shouldClearAdminEventWorkspace,
} from '../lib/adminEventRoute.js'
import {
  getAccessRoleKey,
  hasAnyPermission,
  hasPermission,
  isEventScopedSession,
} from '../lib/permissions.js'
import { canEnableTicketOrders, canManageEventTeam, canOverrideCheckIn } from '../lib/roles.js'
import { findUnreconciledApprovedPayments } from '../services/paymentReconciliationService.js'
import { searchPaymentOrders } from '../services/paymentService.js'
import { useI18n } from '../i18n/I18nProvider.jsx'
import { preloadUiFlags } from '../services/uiFlagsService.js'
import { useAdminTour } from '../providers/AdminTourProvider.jsx'
import { useAdminMaintenanceTick } from '../hooks/useAdminMaintenanceTick.js'

const AthleteDetailSection = lazyWithRetry(() => import('./admin/AthleteDetailSection.jsx'))
const AthletesSection = lazyWithRetry(() => import('./admin/AthletesSection.jsx'))
const PeopleSection = lazyWithRetry(() => import('./admin/PeopleSection.jsx'))
const AuditSection = lazyWithRetry(() => import('./admin/AuditSection.jsx'))
const StaffApplicationsSection = lazyWithRetry(() => import('./admin/StaffApplicationsSection.jsx'))
const SystemStatusSection = lazyWithRetry(() => import('./admin/SystemStatusSection.jsx'))
const AnalyticsSection = lazyWithRetry(() => import('./admin/AnalyticsSection.jsx'))
const EventsSection = lazyWithRetry(() => import('./admin/EventsSection.jsx'))
const ExportsSection = lazyWithRetry(() => import('./admin/ExportsSection.jsx'))
const MembershipsSection = lazyWithRetry(() => import('./admin/MembershipsSection.jsx'))
const RecordsAdminSection = lazyWithRetry(() => import('./admin/RecordsAdminSection.jsx'))
const PluUsaSection = lazyWithRetry(() => import('./admin/PluUsaSection.jsx'))
const RegistrationsSection = lazyWithRetry(() => import('./admin/RegistrationsSection.jsx'))
const ScheduleBoardSection = lazyWithRetry(() => import('./admin/ScheduleBoardSection.jsx'))
const CheckInSection = lazyWithRetry(() => import('./admin/CheckInSection.jsx'))
const PaymentsOperationsSection = lazyWithRetry(
  () => import('./admin/PaymentsOperationsSection.jsx'),
)
const FinanceSection = lazyWithRetry(() => import('./admin/FinanceSection.jsx'))
const PricingSection = lazyWithRetry(() => import('./admin/PricingSection.jsx'))
const RegistrationAccessSection = lazyWithRetry(
  () => import('./admin/RegistrationAccessSection.jsx'),
)
const ShopSection = lazyWithRetry(() => import('./admin/ShopSection.jsx'))
const UsersSection = lazyWithRetry(() => import('./admin/UsersSection.jsx'))
const RolesSection = lazyWithRetry(() => import('./admin/RolesSection.jsx'))

export default function AdminPage({
  accessRoles,
  roleActivity,
  adminEvents,
  adminEventsLoading,
  adminEventsError,
  athleteDataLoading = false,
  athleteDataRefreshing = false,
  athleteDataSyncedAt = null,
  athleteDataError = null,
  allowedSections = [],
  authorization,
  canDeleteAthletes,
  canDeleteEvents,
  canDeleteMemberships,
  canDeleteRegistrations,
  canDeleteUsers,
  canManageUsers,
  canViewScanReport,
  dashboardOverview,
  filters,
  filteredRegistrations,
  gatePendingIds,
  enrichedMemberships,
  pendingActions,
  dismissedQueueItemsLoading,
  onDismissQueueItem,
  onUndismissQueueItem,
  adminNavBadges,
  adminEventWorkspaceSlug,
  getAthleteDetail,
  onApprovePayment,
  onForceSettlePayment,
  onRejectPayment,
  onSetMembershipStatus,
  onSetRegistrationStatus,
  onBulkSetRegistrationStatus,
  onNotifyRegistrations,
  onPreviewRegistrationNotification,
  onApproveTicketPurchase,
  onReopenTicketOrder,
  onSettleTicketOrder,
  onRejectTicketOrder,
  /** Venta en puerta (App decide con `canSellAtDoor`): llega solo si se puede. */
  onSellAtDoor = null,
  onDiscardDoorSale = null,
  getDoorSaleDraft = null,
  onGrantDoorCourtesy = null,
  onCreateManualTicketOrder,
  onRefreshPendingTicketOrders,
  canCheckIn = false,
  onCheckInRegistration,
  onCheckInTicket,
  onRedeemTicketAddon,
  onRefreshTickets,
  onRefreshAdminEvents,
  onRefreshAthleteData,
  onRefreshPricing,
  onCreateMembershipPlanVersion,
  onSetEventRegistrationPrice,
  onClearEventPriceSchedule,
  onDeleteMembershipPlan,
  onSetMembershipPlanActive,
  onSetMembershipPlanRetirement,
  onUpsertDiscountCode,
  onSetDiscountCodeState,
  onDeleteDiscountCode,
  onSimulatePromotionCode,
  onFetchDiscountCodeRedemptions,
  billingSubscriptions,
  billingSubscriptionsLoading,
  billingSubscriptionsError,
  onRefreshBillingSubscriptions,
  onCancelBillingSubscription,
  onCreateSecurityUser,
  onCreateSecurityUsersBulk,
  onCreateSecurityAccessLink,
  onDeactivateAllSecurityUsers,
  onListSecurityUsers,
  onGetEventScanReport,
  onSetTicketAccessOverride,
  onUpdateSecurityUserStatus,
  onUpdateSecurityUserProfile,
  onListSecurityZones,
  onCreateSecurityZone,
  onUpdateSecurityZone,
  onDeleteSecurityZone,
  onPresetSecurityZones,
  onAssignSecurityZone,
  onCreateUser,
  onDeleteUser,
  onDeleteAthlete,
  onBulkUpdateAthletes,
  onNotifyAthletesIncomplete,
  onUpdateAthlete,
  onNotifyAthleteProfile,
  onDeleteMembership,
  onDeleteRegistration,
  onSetRegistrationPublicVisibility,
  onDeleteEvent,
  onFetchEventDeleteImpact,
  onCreateRole,
  onExportAdmin,
  onExportPluUsa,
  onExportLifters,
  onFetchLiftersReadiness,
  onSaveEvent,
  onScheduleAssigned,
  onSetEventState,
  onSetEventLogo,
  onSetFilters,
  onUpdateUserRole,
  onBulkUpdateUserRole,
  onUpdateUserStatus,
  onSetUserEventAccess,
  onSetUserEventSecurityTitle,
  onUpdateRolePermissions,
  onUpdateRoleStatus,
  permissionCatalog,
  payments,
  pendingTicketOrders,
  pendingTicketOrdersLoading,
  pendingTicketOrdersError,
  pricingConfiguration,
  pricingLoading,
  pricingError,
  registrationAccessConfiguration,
  registrationAccessLoading,
  registrationAccessError,
  onRefreshRegistrationAccess,
  onSaveRegistrationAccessGate,
  onDeleteRegistrationAccessGate,
  onRefreshCheckoutAvailability,
  athletes,
  registrations,
  tickets,
  users,
  roleLabel,
  isPluUsaPartner = false,
  isCheckinOnly = false,
  onRequestEmailChange,
  onResetStaffPassword,
  onUpdateStaffProfile,
  onExit,
  onOpenProfile,
  onReauthenticate,
}) {
  const { t } = useI18n()
  const [accountOpen, setAccountOpen] = useState(false)
  const preferredSection = isPluUsaPartner ? 'plu-usa' : isCheckinOnly ? 'checkin' : 'dashboard'
  const [section, setSection] = useState(() => {
    if (adminEventWorkspaceSlug && allowedSections.includes('events')) return 'events'
    return allowedSections.includes(preferredSection)
      ? preferredSection
      : (allowedSections[0] ?? preferredSection)
  })
  const [selectedAthleteId, setSelectedAthleteId] = useState(null)
  // "Personas" (nav.people) reemplaza los antiguos ítems de menú Atletas /
  // Afiliaciones / Inscripciones por uno solo con pestañas internas. Todo
  // código que todavía navega con esas tres claves (Dashboard, EventsSection,
  // el buscador del resumen) sigue funcionando sin tocarlo: handleSectionChange
  // las normaliza a section='people' + la pestaña correspondiente.
  const PEOPLE_TABS = ['athletes', 'memberships', 'registrations']
  const [peopleTab, setPeopleTab] = useState('athletes')
  // Vista de Cobros y de Shop: la elige el submenú de la barra lateral.
  const [paymentsTab, setPaymentsTab] = useState('athletes')

  // Lo que espera en Cobros (el mismo número del menú) también en la pestaña.
  const pendingInCobros = Number(adminNavBadges?.payments) || 0
  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    document.title = withPendingCount(document.title, pendingInCobros)
    return () => {
      document.title = withPendingCount(document.title, 0)
    }
  }, [pendingInCobros])
  const [shopTab, setShopTab] = useState('catalog')
  const [paymentEventScope, setPaymentEventScope] = useState('')
  const [paymentFocusId, setPaymentFocusId] = useState(null)
  // Pago elegido en el buscador global (Ctrl K): Pagos lo abre igual que si
  // se hubiera elegido en su propio buscador cruzado.
  const [paymentSearchSelection, setPaymentSearchSelection] = useState(null)
  // Rol con el que se abre Usuarios cuando se llega desde «Ver usuarios» en Roles.
  const [usersRoleFilter, setUsersRoleFilter] = useState(null)
  // Evento cuya puerta se está operando. Se fija al entrar desde la consola de
  // Eventos; sin eso, el primero que todavía no terminó.
  const [checkinEventSlug, setCheckinEventSlug] = useState(null)

  const pendingPayments = payments.filter(
    (payment) => payment.status === 'pendiente' || payment.status === 'validacion_manual',
  ).length

  // Pagos aprobados (plata cobrada) sin la afiliación/inscripción que
  // deberían haber activado -- ver paymentReconciliationService. Se calcula
  // acá porque memberships/registrations/payments/athletes ya están todos
  // cargados en el snapshot admin; las secciones solo filtran su mitad.
  const unreconciledPayments = useMemo(
    () =>
      findUnreconciledApprovedPayments({
        memberships: enrichedMemberships,
        registrations,
        payments,
        athletes,
      }),
    [enrichedMemberships, registrations, payments, athletes],
  )
  // Ctrl K busca también por código de afiliado: el código vive en la
  // afiliación, no en el atleta, así que se cuelga acá una sola vez.
  const searchableAthletes = useMemo(() => {
    const codesByAthlete = new Map()
    for (const membership of enrichedMemberships ?? []) {
      if (!membership?.memberCode || !membership.athleteId) continue
      const codes = codesByAthlete.get(membership.athleteId) ?? []
      codes.push(membership.memberCode)
      codesByAthlete.set(membership.athleteId, codes)
    }
    if (codesByAthlete.size === 0) return athletes
    return athletes.map((athlete) =>
      codesByAthlete.has(athlete.id)
        ? { ...athlete, memberCodes: codesByAthlete.get(athlete.id) }
        : athlete,
    )
  }, [athletes, enrichedMemberships])
  // Puerta activa: la elegida desde Eventos, o el primer evento que todavía no
  // terminó. Sin resolverlo, la sección tomaba el slug por defecto y podía
  // estar acreditando gente de otro evento.
  const checkinEvent = useMemo(() => {
    if (!adminEvents?.length) return null
    if (checkinEventSlug) {
      const chosen = adminEvents.find((event) => event.slug === checkinEventSlug)
      if (chosen) return chosen
    }
    const open = [...adminEvents]
      .filter((event) => !['finalizado', 'cerrado'].includes(event.status))
      .sort((left, right) =>
        String(left.startsAt ?? '').localeCompare(String(right.startsAt ?? '')),
      )
    return open[0] ?? adminEvents[0] ?? null
  }, [adminEvents, checkinEventSlug])

  const unreconciledMembershipPayments = useMemo(
    () => unreconciledPayments.filter((entry) => entry.missingMembership),
    [unreconciledPayments],
  )
  const unreconciledRegistrationPayments = useMemo(
    () => unreconciledPayments.filter((entry) => entry.missingRegistration),
    [unreconciledPayments],
  )

  // Las marcas de recorridos de la cuenta, antes de que la primera sección
  // pida su tour: así decide sin esperar a la red.
  useEffect(() => {
    preloadUiFlags('staff')
  }, [])

  // Las tareas programadas (pagos, vencimientos, mails) corren con el panel
  // abierto: no dependen de CRON_SECRET. Las cuentas por evento no las disparan.
  useAdminMaintenanceTick(
    hasPermission(authorization, 'admin.dashboard.read') && !isEventScopedSession(authorization),
  )

  // El recorrido automático es por rol (shared/uiTours.js). Layout effect: corre
  // antes de los effects de las secciones que lo arrancan al montar.
  const { setTourAudience } = useAdminTour()
  const tourRoleKey = getAccessRoleKey(authorization)
  useLayoutEffect(() => {
    setTourAudience(tourRoleKey)
  }, [setTourAudience, tourRoleKey])

  const previousWorkspaceSlugRef = useRef(adminEventWorkspaceSlug)
  useEffect(() => {
    const previousSlug = previousWorkspaceSlugRef.current
    previousWorkspaceSlugRef.current = adminEventWorkspaceSlug
    const appeared = Boolean(adminEventWorkspaceSlug) && adminEventWorkspaceSlug !== previousSlug
    if (appeared && allowedSections.includes('events') && section !== 'events') {
      setSection('events')
    }
  }, [adminEventWorkspaceSlug, allowedSections, section])

  useEffect(() => {
    if (allowedSections.length > 0 && !allowedSections.includes(section)) {
      setSection(allowedSections[0])
      setSelectedAthleteId(null)
    }
  }, [allowedSections, section])

  // Marca la superficie para que los tokens monocromo del admin (dark.css /
  // light.css) alcancen también a portales y toasts, que viven fuera de
  // `.admin-shell`.
  useEffect(() => {
    const root = document.documentElement
    root.dataset.surface = 'admin'
    return () => {
      delete root.dataset.surface
    }
  }, [])

  function leaveEventWorkspaceIfNeeded(nextSection) {
    if (
      !shouldClearAdminEventWorkspace({
        workspaceSlug: adminEventWorkspaceSlug,
        currentSection: section,
        nextSection,
      })
    ) {
      return
    }
    clearAdminEventRoute()
  }

  const canSearchPayments =
    hasPermission(authorization, 'admin.payments.read') && allowedSections.includes('payments')

  const searchPaymentsForShell = useCallback(async (term) => {
    const { results } = await searchPaymentOrders(term, { limit: 5 })
    return results ?? []
  }, [])

  function handleSelectPaymentResult(result) {
    handleSectionChange('payments')
    setPaymentSearchSelection({ ...result, selectedAt: Date.now() })
  }

  function handleSectionChange(navKey, focusId = null) {
    // Un hijo del submenú llega como `padre:vista`. En Personas la vista es
    // la clave de permiso de siempre ('registrations'), así que sigue el
    // camino de los deep links viejos.
    const [parentSection, subView] = String(navKey).split(':')
    if (subView && parentSection === 'people') {
      handleSectionChange(subView, focusId)
      return
    }
    const nextSection = parentSection
    if (!allowedSections.includes(nextSection)) return
    if (subView && nextSection === 'payments') setPaymentsTab(subView)
    if (subView && nextSection === 'shop') setShopTab(subView)
    // Deep links viejos (Dashboard, EventsSection) todavía piden 'athletes' /
    // 'memberships' / 'registrations' directamente -- se resuelven a la
    // pestaña correspondiente de 'people' en vez de tocar cada llamador.
    const isPeopleTab = PEOPLE_TABS.includes(nextSection)
    const targetSection = isPeopleTab ? 'people' : nextSection
    leaveEventWorkspaceIfNeeded(targetSection)
    if (isPeopleTab) setPeopleTab(nextSection)
    if (nextSection === 'payments') setPaymentEventScope('')
    // Entrar a Usuarios por el menú los muestra a todos; sólo el atajo de Roles filtra
    // (y ese no pasa por acá).
    setUsersRoleFilter(null)
    setPaymentFocusId(nextSection === 'payments' ? focusId : null)
    setSection(targetSection)
    if (targetSection !== 'people') {
      setSelectedAthleteId(null)
    }
  }

  function handleSelectAthlete(athleteId) {
    if (!allowedSections.includes('athletes')) return
    leaveEventWorkspaceIfNeeded('people')
    setSelectedAthleteId(athleteId)
    // Igual que antes de unificar el menú: cerrar la ficha siempre vuelve al
    // listado de Atletas, sin importar desde qué pestaña se abrió.
    setPeopleTab('athletes')
    setSection('people')
  }

  function handleManageEventRegistrations(event) {
    if (!allowedSections.includes('registrations')) return
    onSetFilters((current) => ({
      ...current,
      event: event.slug || event.title,
      query: '',
      status: 'all',
    }))
    leaveEventWorkspaceIfNeeded('people')
    setPeopleTab('registrations')
    setSection('people')
  }

  function handleManageEventPayments(event) {
    if (!allowedSections.includes('payments')) return
    leaveEventWorkspaceIfNeeded('payments')
    setPaymentEventScope(event.slug || event.title || '')
    setSection('payments')
  }

  function handleManageEventCheckin(event) {
    if (!allowedSections.includes('checkin')) return
    leaveEventWorkspaceIfNeeded('checkin')
    setCheckinEventSlug(event?.slug ?? null)
    setSection('checkin')
  }

  function renderSection() {
    const athleteDataSections = ['dashboard', 'people', 'plu-usa']
    if (athleteDataSections.includes(section)) {
      if (athleteDataLoading) return <PageSkeleton variant="admin" />
      if (athleteDataError) {
        return <ErrorState message={athleteDataError} onRetry={onRefreshAthleteData} />
      }
    }

    if (section === 'dashboard') {
      return (
        <DashboardSection
          dashboardOverview={dashboardOverview}
          pendingActions={pendingActions}
          pendingPayments={pendingPayments}
          onNavigate={handleSectionChange}
          onApprovePayment={onApprovePayment}
          onRejectPayment={onRejectPayment}
          onApproveTicketOrder={onApproveTicketPurchase}
          onRejectTicketOrder={onRejectTicketOrder}
          canEdit={hasPermission(authorization, 'admin.payments.approve')}
          canDismissQueueItems={hasPermission(authorization, 'admin.dashboard.write')}
          onDismissItem={onDismissQueueItem}
          onUndismissItem={onUndismissQueueItem}
          dismissedQueueItemsLoading={dismissedQueueItemsLoading}
          canDeleteAthletes={canDeleteAthletes}
          onDeleteAthlete={onDeleteAthlete}
          onSelectAthlete={handleSelectAthlete}
          getAthleteDetail={getAthleteDetail}
          canViewAnalytics={hasPermission(authorization, 'admin.analytics.read')}
          canExport={hasPermission(authorization, 'admin.exports.admin')}
          canSeeFinance={hasPermission(authorization, 'admin.payments.read')}
          canSeeResults={hasPermission(authorization, 'admin.results.read')}
        />
      )
    }

    if (section === 'people') {
      if (selectedAthleteId) {
        return (
          <AthleteDetailSection
            accessRoles={accessRoles}
            detail={getAthleteDetail(selectedAthleteId)}
            onBack={() => setSelectedAthleteId(null)}
            canEdit={hasPermission(authorization, 'admin.athletes.write')}
            canGrantAccess={Boolean(canManageUsers)}
            onCreateUser={onCreateUser}
            onOpenUsers={
              allowedSections.includes('users') ? () => handleSectionChange('users') : undefined
            }
            users={users}
            canRotateCredential={hasPermission(authorization, 'admin.memberships.write')}
            canDelete={canDeleteAthletes && Boolean(onDeleteAthlete)}
            // Acreditar no es editar la ficha: la validación tiene su propio
            // permiso y hasta ahora el botón salía habilitado con el de atletas.
            canValidatePayments={hasPermission(authorization, 'admin.payments.approve')}
            onDelete={async (athleteId) => {
              await onDeleteAthlete?.(athleteId)
              setSelectedAthleteId(null)
            }}
            onUpdate={onUpdateAthlete}
            onNotifyProfile={onNotifyAthleteProfile}
            onApprovePayment={onApprovePayment}
            onRejectPayment={onRejectPayment}
          />
        )
      }

      const peopleTabs = [
        allowedSections.includes('athletes') && { id: 'athletes', label: t('admin.nav.athletes') },
        allowedSections.includes('memberships') && {
          id: 'memberships',
          label: t('admin.nav.memberships'),
        },
        allowedSections.includes('registrations') && {
          id: 'registrations',
          label: t('admin.nav.registrations'),
        },
      ].filter(Boolean)
      const activePeopleTab = peopleTabs.some((tab) => tab.id === peopleTab)
        ? peopleTab
        : (peopleTabs[0]?.id ?? 'athletes')

      return (
        <PeopleSection
          activeTab={activePeopleTab}
          onTabChange={setPeopleTab}
          tabs={peopleTabs}
          navDriven
        >
          {activePeopleTab === 'athletes' && (
            <AthletesSection
              athletes={athletes}
              registrations={registrations}
              payments={payments}
              gatePendingIds={gatePendingIds}
              onSelectAthlete={handleSelectAthlete}
              canEdit={hasPermission(authorization, 'admin.athletes.write')}
              onBulkUpdate={onBulkUpdateAthletes}
              onNotifyIncomplete={onNotifyAthletesIncomplete}
            />
          )}
          {activePeopleTab === 'memberships' && (
            <MembershipsSection
              memberships={enrichedMemberships}
              payments={payments}
              registrations={registrations}
              unreconciledPayments={unreconciledMembershipPayments}
              onSelectAthlete={handleSelectAthlete}
              onSetMembershipStatus={onSetMembershipStatus}
              onForceSettlePayment={onForceSettlePayment}
              onRefreshAthleteData={onRefreshAthleteData}
              canForceSettle={hasPermission(authorization, 'admin.payments.approve')}
              canManage={hasPermission(authorization, 'admin.memberships.write')}
              canExport={hasPermission(authorization, 'admin.exports.admin')}
              canDelete={canDeleteMemberships && Boolean(onDeleteMembership)}
              onDelete={onDeleteMembership}
            />
          )}
          {activePeopleTab === 'registrations' && (
            <RegistrationsSection
              canAssignSchedule={hasPermission(authorization, 'admin.registrations.write')}
              canEdit={hasAnyPermission(authorization, [
                'admin.registrations.write',
                'admin.payments.approve',
              ])}
              filters={filters}
              filteredRegistrations={filteredRegistrations}
              gatePendingIds={gatePendingIds}
              athletes={athletes}
              payments={payments}
              registrations={registrations}
              registrationsCount={registrations.length}
              unreconciledPayments={unreconciledRegistrationPayments}
              onApprovePayment={onApprovePayment}
              onForceSettlePayment={onForceSettlePayment}
              onRejectPayment={onRejectPayment}
              onSetRegistrationStatus={onSetRegistrationStatus}
              onBulkSetRegistrationStatus={onBulkSetRegistrationStatus}
              onNotifyRegistrations={onNotifyRegistrations}
              onPreviewRegistrationNotification={onPreviewRegistrationNotification}
              onDismissQueueItem={onDismissQueueItem}
              canSetStatus={hasPermission(authorization, 'admin.registrations.write')}
              canValidatePayments={hasPermission(authorization, 'admin.payments.approve')}
              canForceSettle={hasPermission(authorization, 'admin.payments.approve')}
              canDelete={canDeleteRegistrations && Boolean(onDeleteRegistration)}
              onDelete={onDeleteRegistration}
              canManageVisibility={hasPermission(authorization, 'admin.registrations.write')}
              onSetPublicVisibility={onSetRegistrationPublicVisibility}
              onExportAdmin={onExportAdmin}
              onExportPluUsa={onExportPluUsa}
              onExportLifters={onExportLifters}
              onFetchLiftersReadiness={onFetchLiftersReadiness}
              onNotifyAthletesIncomplete={onNotifyAthletesIncomplete}
              onGoToEvents={() => setSection('events')}
              onRefreshAthleteData={onRefreshAthleteData}
              onScheduleAssigned={onScheduleAssigned}
              onSelectAthlete={handleSelectAthlete}
              onSetFilters={onSetFilters}
              manualEntryEvents={adminEvents}
            />
          )}
        </PeopleSection>
      )
    }

    if (section === 'grid') {
      return (
        <ScheduleBoardSection
          adminEvents={adminEvents}
          canEdit={hasPermission(authorization, 'admin.registrations.write')}
          canEditStructure={hasPermission(authorization, 'admin.events.write')}
          onGoToEvents={() => setSection('events')}
        />
      )
    }

    if (section === 'events') {
      return (
        <EventsSection
          adminEvents={adminEvents}
          onRefreshAthleteData={onRefreshAthleteData}
          adminEventWorkspaceSlug={adminEventWorkspaceSlug}
          athletes={athletes}
          isLoading={adminEventsLoading}
          loadError={adminEventsError}
          canEdit={hasPermission(authorization, 'admin.events.write')}
          canReadResults={hasPermission(authorization, 'admin.results.read')}
          canViewEventClosing={hasPermission(authorization, 'admin.payments.read')}
          canExportDashboard={hasPermission(authorization, 'admin.exports.admin')}
          canSeeRevenue={hasPermission(authorization, 'admin.payments.read')}
          canWriteResults={hasPermission(authorization, 'admin.results.write')}
          canManageUsers={canManageUsers}
          canManageEventTeam={canManageEventTeam(authorization)}
          eventScoped={isEventScopedSession(authorization)}
          canViewScanReport={canViewScanReport}
          canViewIncidents={
            hasPermission(authorization, 'admin.audit.read') && !isEventScopedSession(authorization)
          }
          canValidatePayments={hasPermission(authorization, 'admin.payments.approve')}
          canSetRegistrationStatus={hasPermission(authorization, 'admin.registrations.write')}
          canExportParticipants={hasPermission(authorization, 'admin.exports.admin')}
          users={users}
          onCreateUser={onCreateUser}
          onSetEventAccess={onSetUserEventAccess}
          onSetSecurityTitle={onSetUserEventSecurityTitle}
          onApprovePayment={onApprovePayment}
          onApproveTicketOrder={onApproveTicketPurchase}
          onCreateManualTicketOrder={onCreateManualTicketOrder}
          onSetRegistrationStatus={onSetRegistrationStatus}
          onCreateSecurityUser={onCreateSecurityUser}
          onCreateSecurityUsersBulk={onCreateSecurityUsersBulk}
          onCreateSecurityAccessLink={onCreateSecurityAccessLink}
          onDeactivateAllSecurityUsers={onDeactivateAllSecurityUsers}
          onListSecurityUsers={onListSecurityUsers}
          onGetEventScanReport={onGetEventScanReport}
          onSetTicketAccessOverride={onSetTicketAccessOverride}
          onManageCheckin={
            allowedSections.includes('checkin') ? handleManageEventCheckin : undefined
          }
          onOpenFinanceForEvent={
            allowedSections.includes('payments') ? handleManageEventPayments : undefined
          }
          onManageRegistrations={
            allowedSections.includes('registrations') ? handleManageEventRegistrations : undefined
          }
          onListSecurityZones={onListSecurityZones}
          onCreateSecurityZone={onCreateSecurityZone}
          onUpdateSecurityZone={onUpdateSecurityZone}
          onDeleteSecurityZone={onDeleteSecurityZone}
          onPresetSecurityZones={onPresetSecurityZones}
          onAssignSecurityZone={onAssignSecurityZone}
          onRefresh={onRefreshAdminEvents}
          onRefreshPayments={onRefreshPendingTicketOrders}
          onRejectPayment={onRejectPayment}
          onRejectTicketOrder={onRejectTicketOrder}
          onSaveEvent={onSaveEvent}
          canDeleteEvents={canDeleteEvents}
          onDeleteEvent={onDeleteEvent}
          onFetchDeleteImpact={onFetchEventDeleteImpact}
          onSetEventRegistrationPrice={onSetEventRegistrationPrice}
          onClearEventPriceSchedule={onClearEventPriceSchedule}
          // Publicar, ocultar y abrir/cerrar inscripciones no son del organizador: sin esta
          // acción desaparecen la barra de estado, el control de Datos y la selección en lote.
          onSetEventState={isEventScopedSession(authorization) ? undefined : onSetEventState}
          onSetEventLogo={onSetEventLogo}
          onUpdateSecurityUserStatus={onUpdateSecurityUserStatus}
          onUpdateSecurityUserProfile={onUpdateSecurityUserProfile}
          gatePendingIds={gatePendingIds}
          payments={payments}
          pendingTicketOrders={pendingTicketOrders}
          registrations={registrations}
          tickets={tickets}
        />
      )
    }

    if (section === 'users') {
      return (
        <UsersSection
          key={usersRoleFilter ?? 'all'}
          accessRoles={accessRoles}
          adminEvents={adminEvents}
          athletes={athletes}
          canDeleteUsers={canDeleteUsers}
          canManageUsers={canManageUsers}
          initialRoleFilter={usersRoleFilter}
          onBulkUpdateRole={onBulkUpdateUserRole}
          onCreateSecurityUser={onCreateSecurityUser}
          onCreateUser={onCreateUser}
          onDeleteUser={onDeleteUser}
          onNavigateRoles={
            allowedSections.includes('roles') ? () => setSection('roles') : undefined
          }
          onOpenAthlete={allowedSections.includes('athletes') ? handleSelectAthlete : undefined}
          onResetPassword={onResetStaffPassword}
          onUpdateProfile={onUpdateStaffProfile}
          onUpdateRole={onUpdateUserRole}
          onUpdateStatus={onUpdateUserStatus}
          onSetEventAccess={onSetUserEventAccess}
          permissionCatalog={permissionCatalog}
          users={users}
        />
      )
    }

    if (section === 'roles') {
      return (
        <RolesSection
          activity={roleActivity}
          authorization={authorization}
          onCreateRole={onCreateRole}
          onUpdatePermissions={onUpdateRolePermissions}
          onUpdateStatus={onUpdateRoleStatus}
          onViewUsers={
            allowedSections.includes('users')
              ? (roleKey) => {
                  setUsersRoleFilter(roleKey)
                  setSection('users')
                }
              : undefined
          }
          permissionCatalog={permissionCatalog}
          roles={accessRoles}
        />
      )
    }

    if (section === 'payments') {
      return (
        <PaymentsOperationsSection
          canEdit={hasPermission(authorization, 'admin.payments.approve')}
          activeTab={paymentsTab}
          onTabChange={setPaymentsTab}
          highlightOrderId={paymentFocusId}
          searchSelection={paymentSearchSelection}
          ticketOrderEventScope={paymentEventScope}
          pendingTicketOrders={pendingTicketOrders}
          isLoading={pendingTicketOrdersLoading}
          loadError={pendingTicketOrdersError}
          ticketEvents={adminEvents}
          onApprovePayment={onApprovePayment}
          onForceSettlePayment={onForceSettlePayment}
          onRejectPayment={onRejectPayment}
          onApproveTicketOrder={onApproveTicketPurchase}
          onReopenTicketOrder={onReopenTicketOrder}
          onSettleTicketOrder={onSettleTicketOrder}
          onRejectTicketOrder={onRejectTicketOrder}
          onCreateManualTicketOrder={onCreateManualTicketOrder}
          onRefresh={onRefreshPendingTicketOrders}
        />
      )
    }
    if (section === 'finance')
      return <FinanceSection canEdit={hasPermission(authorization, 'admin.payments.approve')} />

    if (section === 'pricing') {
      return (
        <PricingSection
          canEdit={hasPermission(authorization, 'admin.pricing.write')}
          canEditSubscriptions={hasPermission(authorization, 'admin.payments.approve')}
          configuration={pricingConfiguration}
          error={pricingError}
          isLoading={pricingLoading}
          onCreatePlanVersion={onCreateMembershipPlanVersion}
          onDeletePlan={onDeleteMembershipPlan}
          onRefresh={onRefreshPricing}
          onSetPlanActive={onSetMembershipPlanActive}
          onSetPlanRetirement={onSetMembershipPlanRetirement}
          onSetEventRegistrationPrice={onSetEventRegistrationPrice}
          onClearEventPriceSchedule={onClearEventPriceSchedule}
          onUpsertDiscountCode={onUpsertDiscountCode}
          onSetDiscountCodeState={onSetDiscountCodeState}
          onDeleteDiscountCode={onDeleteDiscountCode}
          onSimulatePromotionCode={onSimulatePromotionCode}
          onFetchDiscountCodeRedemptions={onFetchDiscountCodeRedemptions}
          subscriptions={billingSubscriptions}
          subscriptionsLoading={billingSubscriptionsLoading}
          subscriptionsError={billingSubscriptionsError}
          onRefreshSubscriptions={onRefreshBillingSubscriptions}
          onCancelSubscription={onCancelBillingSubscription}
        />
      )
    }

    if (section === 'access-gates') {
      return (
        <RegistrationAccessSection
          adminEvents={adminEvents}
          canEdit={hasPermission(authorization, 'admin.registration_access.write')}
          configuration={registrationAccessConfiguration}
          error={registrationAccessError}
          isLoading={registrationAccessLoading}
          onRefresh={onRefreshRegistrationAccess}
          onSave={onSaveRegistrationAccessGate}
          onDelete={onDeleteRegistrationAccessGate}
          onToggleSaved={onRefreshCheckoutAvailability}
          canReadPaymentAccounts={hasPermission(authorization, 'admin.events.read')}
          canEditPaymentAccounts={hasPermission(authorization, 'admin.events.write')}
        />
      )
    }

    if (section === 'shop') {
      return (
        <ShopSection
          canEdit={hasPermission(authorization, 'admin.shop.write')}
          events={adminEvents}
          activeTab={shopTab}
        />
      )
    }

    if (section === 'plu-usa') {
      return (
        <PluUsaSection
          athletes={athletes}
          memberships={enrichedMemberships}
          registrations={registrations}
          onExportPluUsa={onExportPluUsa}
        />
      )
    }

    if (section === 'staff_applications') {
      return (
        <StaffApplicationsSection
          canEdit={hasPermission(authorization, 'admin.staff_applications.approve')}
        />
      )
    }

    if (section === 'audit') {
      return (
        <AuditSection
          canEdit={hasPermission(authorization, 'admin.payments.approve')}
          ticketEvents={adminEvents}
        />
      )
    }

    if (section === 'system-status') {
      return <SystemStatusSection />
    }

    if (section === 'analytics') {
      // `athletes` habilita el recorrido identificado: el buscador necesita la
      // lista para resolver un nombre a su id. El acceso real lo decide el
      // backend con `admin.analytics.identity`; la prop solo evita ofrecer un
      // panel que iba a responder 403.
      return (
        <AnalyticsSection
          athletes={athletes}
          events={adminEvents}
          canViewIdentity={hasPermission(authorization, 'admin.analytics.identity')}
          canViewPaymentFailures={hasPermission(authorization, 'admin.payments.read')}
          canViewMeetResults={hasPermission(authorization, 'admin.results.read')}
          onNavigate={handleSectionChange}
          onOpenEvent={
            allowedSections.includes('events')
              ? (slug) => pushAdminEventRoute(slug)
              : undefined
          }
        />
      )
    }

    if (section === 'checkin') {
      return (
        <CheckInSection
          key={checkinEvent?.slug}
          athletes={athletes}
          canCheckIn={canCheckIn}
          canEnableTickets={canEnableTicketOrders(authorization)}
          canForceCheckIn={canOverrideCheckIn(authorization)}
          // Acreditar una orden de atleta sigue siendo de Finanzas. Las
          // entradas del evento usan canEnableTickets, más arriba.
          canValidatePayments={hasPermission(authorization, 'admin.payments.approve')}
          eventDays={checkinEvent?.eventDays ?? []}
          eventSlug={checkinEvent?.slug ?? undefined}
          eventTitle={checkinEvent?.title ?? null}
          memberships={enrichedMemberships}
          onApprovePayment={onApprovePayment}
          onApproveTicketOrder={onApproveTicketPurchase}
          onCheckInRegistration={onCheckInRegistration}
          onCheckInTicket={onCheckInTicket}
          onReauthenticate={onReauthenticate}
          onRedeemTicketAddon={onRedeemTicketAddon}
          onRefreshRegistrations={onRefreshAthleteData}
          onRefreshTickets={onRefreshTickets}
          onRejectPayment={onRejectPayment}
          onRejectTicketOrder={onRejectTicketOrder}
          payments={payments}
          registrations={registrations}
          ticketTypes={checkinEvent?.ticketTypes ?? []}
          tickets={tickets}
          onSellAtDoor={onSellAtDoor}
          onDiscardDoorSale={onDiscardDoorSale}
          getDoorSaleDraft={getDoorSaleDraft}
          onGrantDoorCourtesy={onGrantDoorCourtesy}
        />
      )
    }

    if (section === 'exports') {
      return (
        <ExportsSection
          events={adminEvents}
          canExportAdmin={hasPermission(authorization, 'admin.exports.admin')}
          canExportPluUsa={hasPermission(authorization, 'admin.exports.plu_usa')}
          onExportAdmin={onExportAdmin}
          onExportPluUsa={onExportPluUsa}
          onExportLifters={onExportLifters}
        />
      )
    }

    if (section === 'results') {
      return (
        <RecordsAdminSection
          adminEvents={adminEvents}
          canWrite={hasPermission(authorization, 'admin.results.write')}
        />
      )
    }

    return null
  }

  const allowedPeopleTabs = PEOPLE_TABS.filter((tab) => allowedSections.includes(tab))
  const navPeopleTab = allowedPeopleTabs.includes(peopleTab) ? peopleTab : allowedPeopleTabs[0]
  const activeNavKey =
    section === 'people' && allowedPeopleTabs.length > 1
      ? `people:${navPeopleTab}`
      : section === 'payments'
        ? `payments:${paymentsTab}`
        : section === 'shop'
          ? `shop:${shopTab}`
          : section

  return (
    <AdminShell
      activeSection={section}
      activeNavKey={activeNavKey}
      onSectionChange={handleSectionChange}
      onExit={onExit}
      onOpenProfile={onOpenProfile}
      navBadges={adminNavBadges}
      roleLabel={roleLabel}
      accountName={authorization?.name || authorization?.email}
      allowedSections={allowedSections}
      onOpenAccount={onRequestEmailChange ? () => setAccountOpen(true) : undefined}
      restrictedNav={isPluUsaPartner ? 'pluUsa' : isCheckinOnly ? 'checkin' : false}
      athletes={searchableAthletes}
      events={adminEvents}
      onSelectAthlete={handleSelectAthlete}
      onSelectEvent={handleManageEventRegistrations}
      onSearchPayments={canSearchPayments ? searchPaymentsForShell : undefined}
      onSelectPayment={canSearchPayments ? handleSelectPaymentResult : undefined}
    >
      {accountOpen ? (
        <AccountDialog
          session={authorization}
          onRequestEmailChange={onRequestEmailChange}
          onClose={() => setAccountOpen(false)}
        />
      ) : null}
      <AdminLiveSyncBadge refreshing={athleteDataRefreshing} syncedAt={athleteDataSyncedAt} />
      <div
        className="admin-page admin-section-enter"
        key={`${section}-${section === 'people' ? peopleTab : ''}-${selectedAthleteId ?? 'list'}`}
      >
        <Suspense fallback={<PageLoadFallback variant="admin" />}>{renderSection()}</Suspense>
      </div>
      <AdminActionToasts />
    </AdminShell>
  )
}
