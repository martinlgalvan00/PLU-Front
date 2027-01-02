import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import lazyWithRetry from '../../lib/lazyWithRetry.js'
import { AlertTriangle, BadgeCheck, PencilLine, Plus, QrCode, Shirt, Trash2 } from 'lucide-react'
import { env } from '../../config/env.js'
import { useMembershipShirtCopy } from '../../hooks/useMembershipShirtCopy.js'
import Button from '../../components/ui/Button.jsx'
import TableSkeleton from '../../components/ui/TableSkeleton.jsx'
import AdminListSection from '../../components/admin/AdminListSection.jsx'
import AdminEmptyState from '../../components/admin/AdminEmptyState.jsx'
import AdminPaymentReconciliationAlert from '../../components/admin/AdminPaymentReconciliationAlert.jsx'
import AdminDataTable from '../../components/admin/AdminDataTable.jsx'
import { EntitlementStateCell } from '../../components/admin/AdminStateCell.jsx'
import AdminIconButton from '../../components/admin/AdminIconButton.jsx'
import AdminDeleteConfirmDialog from '../../components/admin/AdminDeleteConfirmDialog.jsx'
import AdminSavedViews from '../../components/admin/AdminSavedViews.jsx'
import MembershipCredentialModal from '../../components/admin/MembershipCredentialModal.jsx'
import MembershipManualStatusDialog from '../../components/admin/MembershipManualStatusDialog.jsx'
import ManualMembershipDialog from '../../components/admin/ManualMembershipDialog.jsx'
import MembershipsPdfExportControl from '../../components/admin/MembershipsPdfExportControl.jsx'
import { AdminAthleteDocumentsDialog } from '../../components/admin/AdminAthleteDocuments.jsx'
import PaymentRecoveryAction from '../../components/admin/PaymentRecoveryAction.jsx'
import {
  AdminIdentityCell,
  AdminMonoCell,
  AdminValidityCell,
  AdminActionOverflow,
  AdminTableActions,
  AdminTableActionsEmpty,
} from '../../components/admin/AdminTableCells.jsx'
import { canForceSettleOrder } from '../../services/paymentValidationService.js'
import {
  fetchPlatformFeatureToggles,
  VALIDATION_DISABLED_CODES,
} from '../../services/platformSettingsAdminService.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { translateFilterOptions } from '../../i18n/adminHelpers.js'
import { useAdminTour } from '../../providers/AdminTourProvider.jsx'
import { getMembershipsTourSteps } from '../../lib/adminTourSteps.js'
import {
  MEMBERSHIP_EXPIRING_FILTER_OPTIONS,
  MEMBERSHIP_FILTER_STATUSES,
  MEMBERSHIP_TOURNAMENT_FILTER_OPTIONS,
} from '../../lib/constants.js'
import { formatShortMemberCode, tidyPersonName } from '../../lib/format.js'
import {
  filterMemberships,
  getMembershipStats,
  MEMBERSHIP_LIFECYCLE,
  projectMembershipStatus,
} from '../../services/membershipService.js'
import { groupRegistrationsByAthlete } from '../../services/registrationAdminService.js'
import {
  findEntitlementOrder,
  resolveStateBacking,
} from '../../services/stateCoherenceService.js'
import { findMatchingView, useAdminSavedFilterViews } from '../../hooks/useAdminSavedFilterViews.js'
import {
  buildAdminFacetOptions,
  normalizeAdminFacetValue,
} from '../../lib/adminPeopleFilters.js'
import { isDocumentPackComplete } from '../../lib/athleteDocuments.js'
import {
  downloadAffiliatesExcel,
  downloadAffiliatesPdf,
} from '../../services/membershipExportService.js'

const MembershipShirtsPanel = lazyWithRetry(
  () => import('../../components/admin/MembershipShirtsPanel.jsx'),
)

// Una inscripción cancelada o todavía en borrador no cuenta como "inscripto
// a un torneo" — el socio no tiene ahí una participación real en curso.
const NON_TOURNAMENT_REGISTRATION_STATUSES = new Set(['cancelada', 'borrador'])

/**
 * Mismo criterio que en Inscripciones y Finanzas: revalidar aplica a
 * cualquier orden de Mercado Pago sin importar el permiso (no acredita nada
 * por sí sola); acreditar a mano exige el permiso de Finanzas.
 */
function documentPackStatus(athlete) {
  const pack = isDocumentPackComplete(athlete, athlete?.documents)
  if (pack.unavailable) return 'unknown'
  if (pack.complete) return 'complete'
  return 'pending'
}

function canRecoverMembershipPayment(payment, canForceSettle) {
  if (!payment) return false
  return payment.method === 'mercado_pago' || (canForceSettle && canForceSettleOrder(payment))
}

export default function MembershipsSection({
  memberships,
  payments = [],
  registrations = [],
  onSelectAthlete,
  onSetMembershipStatus,
  onForceSettlePayment,
  onRefreshAthleteData,
  onDelete,
  canForceSettle = false,
  canManage = false,
  canExport = false,
  canDelete = false,
  unreconciledPayments = [],
}) {
  const { t, locale } = useI18n()
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const { startTour } = useAdminTour()

  useEffect(() => {
    startTour('admin-memberships', getMembershipsTourSteps(t))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al montar
  }, [])
  const [expiring, setExpiring] = useState('all')
  const [registeredToTournament, setRegisteredToTournament] = useState('all')
  const [gym, setGym] = useState('all')
  const [division, setDivision] = useState('all')
  const { views: savedViews, saveView, removeView } = useAdminSavedFilterViews('memberships')
  // Credencial abierta en modal. Guardamos id + nombre para el encabezado
  // sin esperar al fetch; solo una abierta a la vez.
  const [credentialTarget, setCredentialTarget] = useState(null)
  const [pendingId, setPendingId] = useState(null)
  const [actionError, setActionError] = useState('')
  // Un solo estado para las dos decisiones manuales: las dos abren el mismo
  // diálogo y las dos exigen motivo. `{ id, athlete, status }`.
  const [manualTarget, setManualTarget] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [manualEntryOpen, setManualEntryOpen] = useState(false)
  const [documentsTarget, setDocumentsTarget] = useState(null)
  const [pdfExporting, setPdfExporting] = useState(false)
  const [pdfNotice, setPdfNotice] = useState('')
  const { t: shirtT } = useMembershipShirtCopy()
  const [shirtsOpen, setShirtsOpen] = useState(false)
  const shirtsTriggerRef = useRef(null)
  const returnFocusToShirts = useRef(false)
  const canOpenShirts = !env.demoMode

  useEffect(() => {
    if (shirtsOpen || !returnFocusToShirts.current) return
    returnFocusToShirts.current = false
    shirtsTriggerRef.current?.focus()
  }, [shirtsOpen])
  // Default abierto: si el GET falla no bloqueamos la pantalla. Un `false`
  // explícito del interruptor es lo único que congela Activar / Dar de baja.
  const [validationEnabled, setValidationEnabled] = useState(true)

  useEffect(() => {
    let cancelled = false
    fetchPlatformFeatureToggles()
      .then((toggles) => {
        if (!cancelled) setValidationEnabled(toggles.membershipValidationEnabled !== false)
      })
      .catch(() => {
        if (!cancelled) setValidationEnabled(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  /**
   * `reason` y `channel` no son opcionales: la RPC los exige (ver
   * 20260910100000) y el 400 del backend es la última palabra. El diálogo no
   * habilita el botón sin ellos, así que esto no debería poder llamarse sin
   * motivo -- pero si pasa, falla del lado del servidor y no en silencio.
   */
  async function applyStatus(membershipId, nextStatus, { reason, channel } = {}) {
    if (!validationEnabled) {
      setActionError(t('admin.sections.memberships.validationPaused'))
      return false
    }
    setPendingId(membershipId)
    setActionError('')
    try {
      const result = await onSetMembershipStatus?.(membershipId, nextStatus, { reason, channel })
      if (result?.error) {
        // El toggle pudo apagarse después de montar la sección (el fetch de
        // arriba corre una sola vez al entrar): si el backend confirma que la
        // validación está pausada, sincronizamos el estado local -- así el
        // callout y los botones deshabilitados quedan al día en vez de dejar
        // el 409 crudo como único rastro.
        if (result.code === VALIDATION_DISABLED_CODES.membership) {
          setValidationEnabled(false)
          setActionError(t('admin.sections.memberships.validationPaused'))
        } else {
          setActionError(result.error)
        }
        return false
      }
      setManualTarget(null)
      return true
    } catch (error) {
      setActionError(error?.message ?? t('admin.sections.memberships.actionError'))
      return false
    } finally {
      setPendingId(null)
    }
  }

  async function deleteMembership() {
    if (!deleteTarget || !onDelete) return
    setPendingId(deleteTarget.id)
    setActionError('')
    try {
      await onDelete(deleteTarget.id)
      setDeleteTarget(null)
    } catch (error) {
      setActionError(error?.message ?? 'No se pudo eliminar la afiliación.')
    } finally {
      setPendingId(null)
    }
  }

  // Inscripciones agrupadas por atleta, una sola pasada (mismo patrón que
  // AthletesSection): responder "¿este socio está inscripto a un torneo?"
  // no debería recorrer todo `registrations` por cada afiliación.
  const registrationsByAthlete = useMemo(
    () => groupRegistrationsByAthlete(registrations),
    [registrations],
  )

  // Proyecta lifecycle + operationalStatus + si tiene inscripción vigente a
  // un torneo, todo en una sola pasada por afiliación: antes lifecycle y
  // operationalStatus se recalculaban por separado en statusCounts, adentro
  // de filterMemberships y de nuevo al armar cada fila visible.
  const projectedMemberships = useMemo(
    () =>
      memberships.map((item) => {
        const athleteRegistrations = registrationsByAthlete.get(item.athleteId)
        const hasTournamentRegistration = Boolean(
          athleteRegistrations?.some(
            (registration) => !NON_TOURNAMENT_REGISTRATION_STATUSES.has(registration.status),
          ),
        )
        return { ...item, ...projectMembershipStatus(item), hasTournamentRegistration }
      }),
    [memberships, registrationsByAthlete],
  )

  const statusCounts = useMemo(() => {
    const counts = Object.create(null)
    for (const item of projectedMemberships) {
      counts[item.operationalStatus] = (counts[item.operationalStatus] ?? 0) + 1
    }
    return counts
  }, [projectedMemberships])

  const statusOptions = useMemo(
    () =>
      translateFilterOptions(MEMBERSHIP_FILTER_STATUSES, t).map(([value, label]) => [
        value,
        label,
        value === 'all' ? memberships.length : (statusCounts[value] ?? 0),
      ]),
    [memberships.length, statusCounts, t],
  )

  const metrics = useMemo(() => getMembershipStats(memberships), [memberships])

  const expiringOptions = useMemo(
    () =>
      translateFilterOptions(MEMBERSHIP_EXPIRING_FILTER_OPTIONS, t).map(([value, label]) =>
        value === 'soon'
          ? [value, t('admin.stats.expiringSoon'), metrics.expiringSoon]
          : [value, label],
      ),
    [metrics.expiringSoon, t],
  )

  const tournamentRegisteredCount = useMemo(
    () => projectedMemberships.filter((item) => item.hasTournamentRegistration).length,
    [projectedMemberships],
  )

  const tournamentOptions = useMemo(
    () =>
      translateFilterOptions(MEMBERSHIP_TOURNAMENT_FILTER_OPTIONS, t).map(([value, label]) =>
        value === 'yes' ? [value, label, tournamentRegisteredCount] : [value, label],
      ),
    [tournamentRegisteredCount, t],
  )

  const gymOptions = useMemo(
    () =>
      buildAdminFacetOptions(
        projectedMemberships,
        (item) => item.athlete?.gym,
        t('admin.filters.allGyms'),
      ),
    [projectedMemberships, t],
  )
  const divisionOptions = useMemo(
    () =>
      buildAdminFacetOptions(
        projectedMemberships,
        (item) => item.athlete?.division,
        t('admin.filters.allDivisions'),
      ),
    [projectedMemberships, t],
  )

  const savedViewSnapshot = useMemo(
    () => ({ query, status, expiring, registeredToTournament, gym, division }),
    [query, status, expiring, registeredToTournament, gym, division],
  )
  const activeSavedView = useMemo(
    () => findMatchingView(savedViews, savedViewSnapshot),
    [savedViews, savedViewSnapshot],
  )
  const hasFiltersToSave =
    query.trim() !== '' ||
    status !== 'all' ||
    expiring !== 'all' ||
    registeredToTournament !== 'all' ||
    gym !== 'all' ||
    division !== 'all'

  function applySavedView(view) {
    setQuery(view.snapshot.query ?? '')
    setStatus(view.snapshot.status ?? 'all')
    setExpiring(view.snapshot.expiring ?? 'all')
    setRegisteredToTournament(view.snapshot.registeredToTournament ?? 'all')
    setGym(view.snapshot.gym ?? 'all')
    setDivision(view.snapshot.division ?? 'all')
  }

  function clearSavedView() {
    setQuery('')
    setStatus('all')
    setExpiring('all')
    setRegisteredToTournament('all')
    setGym('all')
    setDivision('all')
  }

  const rows = useMemo(
    () =>
      filterMemberships(projectedMemberships, {
        query,
        status,
        expiring,
        registeredToTournament,
      })
        .filter((item) => {
          const gymMatch = gym === 'all' || normalizeAdminFacetValue(item.athlete?.gym) === gym
          const divisionMatch =
            division === 'all' || normalizeAdminFacetValue(item.athlete?.division) === division
          return gymMatch && divisionMatch
        })
        .map((item) => ({
        id: item.id,
        athlete: tidyPersonName(item.athlete?.fullName) || '—',
        athleteId: item.athleteId,
        document: item.athlete?.documentId ?? '—',
        gym: item.athlete?.gym ?? '',
        photoUrl: item.athlete?.photoUrl ?? null,
        documentsAthlete: item.athlete
          ? {
              id: item.athlete.id ?? item.athleteId,
              fullName: tidyPersonName(item.athlete.fullName),
              birthDate: item.athlete.birthDate ?? null,
              documents: item.athlete.documents ?? null,
              documentsGrandfathered: item.athlete.documentsGrandfathered === true,
            }
          : null,
        memberCode: item.memberCode,
        year: item.year,
        status: item.status,
        operationalStatus: item.operationalStatus,
        lifecycle: item.lifecycle,
        hasTournamentRegistration: item.hasTournamentRegistration,
        // Una activación o una baja hecha a mano deja motivo, autor y fecha. La
        // ficha del atleta ya los mostraba; la lista, que es donde se opera,
        // mostraba sólo el badge y obligaba a entrar socio por socio.
        stateBacking: resolveStateBacking(item, payments),
        startDate: item.startDate,
        expirationDate: item.expirationDate,
        payment: findEntitlementOrder(item, payments),
        canViewCredential: [MEMBERSHIP_LIFECYCLE.CURRENT, MEMBERSHIP_LIFECYCLE.EXPIRING].includes(
          item.lifecycle,
        ),
        canActivate: item.status !== 'activa' && item.lifecycle !== MEMBERSHIP_LIFECYCLE.REFUNDED,
        canCancel: [
          MEMBERSHIP_LIFECYCLE.CURRENT,
          MEMBERSHIP_LIFECYCLE.EXPIRING,
          MEMBERSHIP_LIFECYCLE.SCHEDULED,
        ].includes(item.lifecycle),
      })),
    [projectedMemberships, payments, query, status, expiring, registeredToTournament, gym, division],
  )

  async function handleExportAffiliates(mode = 'all', format = 'pdf') {
    if (!canExport || pdfExporting) return
    setPdfExporting(true)
    setActionError('')
    setPdfNotice('')
    try {
      const activeFilters =
        mode === 'filtered' && hasFiltersToSave
          ? {
              query,
              status,
              expiring,
              registeredToTournament,
              gym,
              gymLabel: gymOptions.find(([value]) => value === gym)?.[1] ?? gym,
              division,
              divisionLabel: divisionOptions.find(([value]) => value === division)?.[1] ?? division,
            }
          : null

      const exporter = format === 'xlsx' ? downloadAffiliatesExcel : downloadAffiliatesPdf
      const result = await exporter({
        locale,
        filters: activeFilters,
        fallbackRows: projectedMemberships,
      })
      if (result.empty) {
        setActionError(t('admin.sections.memberships.exportPdf.empty'))
        return
      }
      setPdfNotice(
        result.truncated
          ? t('admin.sections.memberships.exportPdf.successTruncated', { count: result.count })
          : t('admin.sections.memberships.exportPdf.success', { count: result.count }),
      )
    } catch (error) {
      setActionError(error?.message ?? t('admin.sections.memberships.exportPdf.error'))
    } finally {
      setPdfExporting(false)
    }
  }

  const isGloballyEmpty = memberships.length === 0
  const isFilteredEmpty = !isGloballyEmpty && rows.length === 0
  const emptyMessage = isGloballyEmpty ? (
    <AdminEmptyState
      icon={BadgeCheck}
      title={t('admin.sections.memberships.emptyTitle')}
      lead={t('admin.sections.memberships.emptyLead')}
    />
  ) : isFilteredEmpty ? (
    <AdminEmptyState
      icon={BadgeCheck}
      filtered
      title={t('admin.sections.memberships.emptyFilteredTitle')}
      lead={t('admin.sections.memberships.emptyFiltered')}
      actionLabel={t('admin.sections.memberships.clearFilters')}
      onAction={clearSavedView}
    />
  ) : null

  if (shirtsOpen) {
    return (
      <Suspense fallback={<TableSkeleton rows={8} columns={6} label={shirtT('admin.loading')} />}>
        <MembershipShirtsPanel
          canManage={canManage}
          canExport={canExport}
          onBack={() => {
            returnFocusToShirts.current = true
            setShirtsOpen(false)
          }}
        />
      </Suspense>
    )
  }

  return (
    <>
      <AdminPaymentReconciliationAlert
        entries={unreconciledPayments}
        onSelectAthlete={onSelectAthlete}
      />
      {!validationEnabled ? (
        <div className="admin-payments-ops-callout" role="status">
          <AlertTriangle size={16} aria-hidden />
          <div className="admin-payments-ops-callout__body">
            <strong>{t('admin.sections.memberships.validationPaused')}</strong>
            <p>{t('admin.sections.memberships.validationPausedLead')}</p>
          </div>
        </div>
      ) : null}
      <AdminListSection
        variant="memberships"
        filterLayout="toolbar"
        compactHeader
        filteredCount={rows.length}
        placeholder={t('admin.search.membership')}
        query={query}
        showHeader
        showStats={false}
        eyebrow={t('admin.sections.memberships.eyebrow')}
        title={t('admin.sections.memberships.title')}
        subtitle={t('admin.sections.memberships.subtitle')}
        readOnlyHint={!canManage ? t('admin.sections.memberships.readOnlyHint') : null}
        totalCount={memberships.length}
        actions={
          canExport || canManage || canOpenShirts ? (
            <>
              {canOpenShirts ? (
                <Button
                  ref={shirtsTriggerRef}
                  type="button"
                  variant="ghost"
                  className="btn--small"
                  onClick={() => setShirtsOpen(true)}
                >
                  <Shirt size={15} aria-hidden />
                  {shirtT('admin.open')}
                </Button>
              ) : null}
              {canExport ? (
                <MembershipsPdfExportControl
                  busy={pdfExporting}
                  disabled={isGloballyEmpty}
                  filteredCount={rows.length}
                  hasActiveFilters={hasFiltersToSave}
                  onExportAll={() => void handleExportAffiliates('all', 'pdf')}
                  onExportFiltered={() => void handleExportAffiliates('filtered', 'pdf')}
                  onExportExcel={() => void handleExportAffiliates('filtered', 'xlsx')}
                />
              ) : null}
              {canManage ? (
                <Button
                  type="button"
                  variant="gold"
                  className="btn--small"
                  onClick={() => setManualEntryOpen(true)}
                >
                  <Plus size={15} aria-hidden />
                  {t('admin.manualEntry.open.membership')}
                </Button>
              ) : null}
            </>
          ) : null
        }
        filters={[
          {
            id: 'status',
            surface: 'rail',
            label: t('admin.filters.status'),
            value: status,
            onChange: setStatus,
            options: statusOptions,
          },
          {
            id: 'expiring',
            label: t('admin.filters.expiration'),
            ariaLabel: t('admin.filters.expiringSoon'),
            value: expiring,
            onChange: setExpiring,
            options: expiringOptions,
            variant: 'toggle',
          },
          {
            id: 'registeredToTournament',
            label: t('admin.filters.registeredToTournament'),
            ariaLabel: t('admin.filters.registeredToTournament'),
            value: registeredToTournament,
            onChange: setRegisteredToTournament,
            options: tournamentOptions,
            variant: 'toggle',
            advanced: true,
          },
          {
            id: 'gym',
            label: t('admin.filters.gym'),
            value: gym,
            onChange: setGym,
            options: gymOptions,
            variant: 'select',
            advanced: true,
          },
          {
            id: 'division',
            label: t('admin.filters.division'),
            value: division,
            onChange: setDivision,
            options: divisionOptions,
            variant: 'select',
            advanced: true,
          },
        ]}
        onQueryChange={setQuery}
        beforeFilters={
          <AdminSavedViews
            views={savedViews}
            activeViewId={activeSavedView?.id ?? null}
            allLabel={t('admin.savedViews.all')}
            caption={t('admin.savedViews.caption')}
            addLabel={t('admin.savedViews.add')}
            namePlaceholder={t('admin.savedViews.namePlaceholder')}
            removeAriaLabel={(label) => t('admin.savedViews.remove', { label })}
            canSave={hasFiltersToSave && !activeSavedView}
            onApply={applySavedView}
            onClear={clearSavedView}
            onSave={(label) => saveView(label, savedViewSnapshot)}
            onRemove={removeView}
          />
        }
      >
        <AdminDataTable
          className="admin-data-table--memberships"
          variant="admin"
          density="compact"
          fit
          columns={[
            {
              key: 'athlete',
              label: t('admin.columns.athlete'),
              mobile: 'primary',
              desktop: 'primary',
              sortable: true,
              defaultSort: 'asc',
              render: (row) => (
                <AdminIdentityCell
                  name={row.athlete}
                  photoUrl={row.photoUrl}
                  sub={row.gym || row.document}
                  subMono={!row.gym}
                />
              ),
            },
            {
              key: 'memberCode',
              label: t('admin.columns.code'),
              width: 132,
              mobile: 'default',
              mobileSortLabel: t('admin.columns.code'),
              className: 'data-table__column--mono data-table__column--code',
              sortable: true,
              mobileSortable: false,
              render: (row) => (
                <AdminMonoCell title={row.memberCode}>
                  {formatShortMemberCode(row.memberCode)}
                </AdminMonoCell>
              ),
              mobileRender: (row) => (
                <AdminMonoCell title={row.memberCode}>{row.memberCode}</AdminMonoCell>
              ),
            },
            {
              key: 'expirationDate',
              label: t('admin.columns.period'),
              width: 212,
              mobile: 'default',
              mobileSortLabel: t('admin.columns.expiration'),
              className: 'data-table__column--period',
              sortable: true,
              mobileSortable: false,
              sortAccessor: (row) => row.expirationDate,
              render: (row) => (
                <AdminValidityCell
                  start={row.startDate}
                  end={row.expirationDate}
                  lifecycle={row.lifecycle}
                  locale={locale}
                />
              ),
            },
            {
              key: 'status',
              label: t('admin.columns.status'),
              width: 196,
              mobile: 'badge',
              desktop: 'status',
              sortable: true,
              mobileSortable: false,
              sortAccessor: (row) =>
                `${row.operationalStatus}${row.hasTournamentRegistration ? '-1' : '-0'}`,
              render: (row) => (
                <EntitlementStateCell
                  backing={row.stateBacking}
                  badge={
                    // Dato de contexto, no un segundo estado: como pastilla con
                    // punto se leía "Activa ● Torneo", dos estados seguidos.
                    row.hasTournamentRegistration ? (
                      <span className="admin-state-cell__tag">
                        {t('admin.sections.memberships.registeredToTournamentBadge')}
                      </span>
                    ) : null
                  }
                  status={row.operationalStatus}
                />
              ),
            },
            {
              key: 'documents',
              label: t('admin.athleteDetail.documents.column'),
              width: 128,
              mobile: 'default',
              className: 'data-table__column--meta',
              sortable: false,
              mobileSortable: false,
              render: (row) => {
                const status = documentPackStatus(row.documentsAthlete)
                const label =
                  status === 'unknown'
                    ? t('admin.athleteDetail.documents.unavailableShort')
                    : status === 'complete'
                      ? t('admin.athleteDetail.documents.complete')
                      : t('admin.athleteDetail.documents.pending')
                return (
                  <button
                    type="button"
                    className={`athlete-documents-admin__peek is-${status}`}
                    disabled={!row.documentsAthlete}
                    onClick={(event) => {
                      event.stopPropagation()
                      setDocumentsTarget(row.documentsAthlete)
                    }}
                  >
                    <span className="athlete-documents-admin__peek-status">{label}</span>
                    <span className="athlete-documents-admin__peek-action">
                      {t('admin.athleteDetail.documents.open')}
                    </span>
                  </button>
                )
              },
            },
            {
              key: 'actions',
              label: t('admin.columns.action'),
              width: 84,
              mobile: 'action',
              sortable: false,
              mobileSortable: false,
              className: 'data-table__column--actions',
              render: (row) => {
                const canRecover = canRecoverMembershipPayment(row.payment, canForceSettle)
                const editableStatuses = [
                  ...(row.canActivate ? ['activa'] : []),
                  ...(row.canCancel ? ['cancelada'] : []),
                ]
                const hasActions =
                  row.canViewCredential ||
                  (canManage && editableStatuses.length > 0) ||
                  canRecover ||
                  canDelete
                if (!hasActions) return <AdminTableActionsEmpty />
                const pausedLabel = t('admin.sections.memberships.validationPaused')
                const actionList = [
                  row.canViewCredential ? (
                    <AdminIconButton
                      key="credential"
                      className={credentialTarget?.id === row.id ? 'is-active' : ''}
                      icon={QrCode}
                      label={t('admin.sections.memberships.viewCredential')}
                      onClick={() =>
                        setCredentialTarget({ id: row.id, athleteName: row.athlete })
                      }
                      variant="ghost"
                    />
                  ) : null,
                  canManage && editableStatuses.length > 0 ? (
                    <AdminIconButton
                      key="status"
                      disabled={pendingId === row.id || !validationEnabled}
                      icon={PencilLine}
                      spinning={pendingId === row.id}
                      label={
                        pendingId === row.id
                          ? t('admin.sections.memberships.applying')
                          : validationEnabled
                            ? t('admin.registrationStatus.action')
                            : pausedLabel
                      }
                      // Activar a mano es otorgar un derecho sin cobro que lo
                      // respalde: pasa por el diálogo que pide canal y motivo,
                      // igual que la baja.
                      onClick={() => {
                        setActionError('')
                        setManualTarget({ ...row, editableStatuses })
                      }}
                      variant="ghost"
                    />
                  ) : null,
                  canRecover ? (
                    /* "El pago figura cancelado pero la plata entró": las mismas
                       dos vías de Finanzas, sin salir de Afiliaciones. */
                    <PaymentRecoveryAction
                      key="recover"
                      athlete={{ fullName: row.athlete, documentId: row.document }}
                      canForceSettle={canForceSettle}
                      detail={row.memberCode}
                      onForceSettlePayment={onForceSettlePayment}
                      onRefreshAthleteData={onRefreshAthleteData}
                      order={row.payment}
                    />
                  ) : null,
                  canDelete ? (
                    <AdminIconButton
                      key="delete"
                      disabled={pendingId === row.id}
                      icon={Trash2}
                      label="Eliminar afiliación"
                      onClick={() => {
                        setActionError('')
                        setDeleteTarget(row)
                      }}
                      variant="danger"
                    />
                  ) : null,
                ].filter(Boolean)
                // Una acción a la vista y el resto en «más»: una fila con cuatro
                // íconos sueltos se leía como una barra de herramientas por socio.
                // stopPropagation: la fila entera navega a la ficha del atleta.
                return (
                  <AdminTableActions
                    className="admin-membership-actions"
                    data-tour="membership-actions"
                    onClick={(event) => event.stopPropagation()}
                  >
                    {actionList.slice(0, 1)}
                    {actionList.length > 1 ? (
                      <AdminActionOverflow label={t('admin.actions.more')}>
                        {actionList.slice(1)}
                      </AdminActionOverflow>
                    ) : null}
                  </AdminTableActions>
                )
              },
            },
          ]}
          rows={rows}
          emptyMessage={emptyMessage}
          onRowClick={(row) => row.athleteId && onSelectAthlete?.(row.athleteId)}
          rowClassName="data-table__row--clickable data-table__row--membership"
        />

        {pdfNotice ? (
          <p className="admin-memberships-export-status" role="status">
            {pdfNotice}
          </p>
        ) : null}

        {actionError ? (
          <p className="form-submit-error" role="alert">
            {actionError}
          </p>
        ) : null}

        {documentsTarget ? (
          <AdminAthleteDocumentsDialog
            athlete={documentsTarget}
            onClose={() => setDocumentsTarget(null)}
          />
        ) : null}

        {credentialTarget ? (
          <MembershipCredentialModal
            athleteName={credentialTarget.athleteName}
            canRotate={canManage}
            membershipId={credentialTarget.id}
            onClose={() => setCredentialTarget(null)}
          />
        ) : null}

        {manualTarget ? (
          <MembershipManualStatusDialog
            athleteName={manualTarget.athlete}
            busy={pendingId === manualTarget.id}
            error={actionError}
            onCancel={() => {
              if (pendingId !== manualTarget.id) setManualTarget(null)
            }}
            onConfirm={({ status: nextStatus, reason, channel }) =>
              applyStatus(manualTarget.id, nextStatus, { reason, channel })
            }
            currentStatus={manualTarget.status}
            statusOptions={manualTarget.editableStatuses}
          />
        ) : null}

        {deleteTarget ? (
          <AdminDeleteConfirmDialog
            busy={pendingId === deleteTarget.id}
            error={actionError}
            onCancel={() => {
              if (pendingId !== deleteTarget.id) setDeleteTarget(null)
            }}
            onConfirm={deleteMembership}
            title="Eliminar afiliación"
            description={`Vas a eliminar definitivamente la afiliación de ${deleteTarget.athlete}.`}
            warning="Se quitarán sus ciclos y suscripciones operativas. Los pagos y la auditoría se conservan."
            cancelLabel="Cancelar"
            confirmLabel="Eliminar definitivamente"
            busyLabel="Eliminando…"
          />
        ) : null}

        {manualEntryOpen ? (
          <ManualMembershipDialog
            canSettle={canForceSettle}
            onClose={() => setManualEntryOpen(false)}
            onCreated={() => void onRefreshAthleteData?.()}
          />
        ) : null}
      </AdminListSection>
    </>
  )
}
