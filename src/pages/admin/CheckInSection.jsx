import { useEffect } from 'react'
import { CheckCircle2, ScanLine } from 'lucide-react'
import AdminCheckinScanHistory from '../../components/admin/AdminCheckinScanHistory.jsx'
import AdminIconButton from '../../components/admin/AdminIconButton.jsx'
import AdminListSection from '../../components/admin/AdminListSection.jsx'
import AdminOfflineSyncStatus from '../../components/admin/AdminOfflineSyncStatus.jsx'
import AdminQrScanner from '../../components/admin/AdminQrScanner.jsx'
import CheckInScanResult from '../../components/admin/CheckInScanResult.jsx'
import DoorSaleButton from '../../components/admin/DoorSaleButton.jsx'
import PaymentValidationAction from '../../components/admin/PaymentValidationAction.jsx'
import SecurityPdfButton from '../../components/admin/SecurityPdfButton.jsx'
import { AdminIdentityCell, AdminTableActions } from '../../components/admin/AdminTableCells.jsx'
import AdminDataTable, { StatusBadge } from '../../components/admin/AdminDataTable.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useAdminTour } from '../../providers/AdminTourProvider.jsx'
import { getCheckInTourSteps } from '../../lib/adminTourSteps.js'
import { useCheckInWorkspace } from '../../hooks/useCheckInWorkspace.js'
import { formatDocumentWithKind } from '../../lib/format.js'
import { checkinTypeLabel } from '../../services/checkinScanService.js'
import { formatCheckinRowDay } from '../../services/checkinWorkspaceService.js'

/**
 * Puerta del evento. Además del ingreso resuelve el cobro que lo traba: una
 * inscripción con orden manual abierta (efectivo en sede o transferencia con
 * comprobante) se valida en la misma fila, con el comprobante a la vista, y
 * recién entonces habilita el ingreso.
 *
 * `canValidatePayments` lo decide `admin.payments.approve`, igual que en
 * Finanzas: la puerta no gana permisos por estar acá.
 */
export default function CheckInSection({
  athletes,
  canCheckIn,
  canEnableTickets = false,
  canForceCheckIn = false,
  canValidatePayments = false,
  eventDays = [],
  eventSlug = 'pitbull-classic-2026',
  eventTitle = null,
  memberships = [],
  onApprovePayment,
  onApproveTicketOrder,
  onCheckInRegistration,
  onCheckInTicket,
  onReauthenticate = null,
  onRedeemTicketAddon,
  onRefreshRegistrations,
  onRefreshTickets,
  onRejectPayment,
  onRejectTicketOrder,
  payments = [],
  registrations,
  ticketTypes = [],
  tickets,
  /** Venta en puerta (ver DoorSaleButton): sin `onSellAtDoor`, no se ofrece. */
  onSellAtDoor = null,
  onDiscardDoorSale = null,
  getDoorSaleDraft = null,
  onGrantDoorCourtesy = null,
}) {
  const { locale, t } = useI18n()
  const { startTour } = useAdminTour()

  useEffect(() => {
    startTour('admin-checkin', getCheckInTourSteps(t))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al montar
  }, [])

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
    memberships,
    payments,
    registrations,
    ticketTypes,
    tickets,
  })

  return (
    <AdminListSection
      variant="checkin"
      // El escáner, la sincronización y los últimos escaneos van arriba de la
      // lista: fijos, se comían todo el alto y la tabla quedaba en 0 px. La
      // página fluye entera, como Eventos.
      pinned={false}
      actions={canCheckIn && eventSlug ? (
        <>
          <DoorSaleButton
            eventSlug={eventSlug}
            eventTitle={eventTitle ?? ''}
            ticketTypes={ticketTypes}
            onSell={onSellAtDoor}
            onDiscard={onDiscardDoorSale}
            getDraft={getDoorSaleDraft}
            onCourtesy={onGrantDoorCourtesy}
          />
          <SecurityPdfButton
            kind="entry"
            disabled={!workspace.allRows.length}
            options={{
              rows: workspace.allRows,
              eventDays,
              eventSlug,
              eventTitle,
              snapshot: workspace.offlineSync.isOnline ? null : workspace.offlineSync.lastDownloadedAt,
              offline: !workspace.offlineSync.isOnline,
              pendingCount: workspace.offlineSync.pendingCount + workspace.offlineSync.failedCount,
            }}
          />
        </>
      ) : null}
      beforeFilters={
        <>
          {workspace.addonReport.hasActivity && workspace.addonReport.pending > 0 ? (
            <div className="admin-checkin-addon-summary" role="status">
              <strong>{t('admin.eventEditor.ticketAddonReport.title')}</strong>
              <span>
                {t('admin.eventEditor.ticketAddonReport.pending')}: {workspace.addonReport.pending}
              </span>
              <span>
                {t('admin.eventEditor.ticketAddonReport.redeemed')}:{' '}
                {workspace.addonReport.redeemed}
              </span>
            </div>
          ) : null}

          <AdminOfflineSyncStatus
            conflictCount={workspace.offlineSync.conflictCount}
            conflicts={workspace.offlineSync.conflicts}
            downloadAllowlist={workspace.downloadWorkspaceAllowlist}
            isOnline={workspace.offlineSync.isOnline}
            lastDownloadedAt={workspace.offlineSync.lastDownloadedAt}
            lastSyncedAt={workspace.offlineSync.lastSyncedAt}
            failedCount={workspace.offlineSync.failedCount}
            onReloadAndSync={workspace.reloadAndSync}
            pendingCount={workspace.offlineSync.pendingCount}
            queueLog={workspace.offlineSync.queueLog}
            onReauthenticate={onReauthenticate ? () => onReauthenticate(eventSlug) : null}
            onRetryExhausted={workspace.offlineSync.continueExhausted}
            syncIssue={workspace.offlineSync.syncIssue}
            syncNow={workspace.offlineSync.syncNow}
            syncing={workspace.offlineSync.syncing}
            workList={!workspace.offlineSync.isOnline || workspace.offlineSync.pendingCount > 0}
          />

          <CheckInScanResult
            canCheckIn={canCheckIn}
            canEnableTickets={canEnableTickets}
            canForceCheckIn={canForceCheckIn}
            locale={locale}
            onDismiss={workspace.dismissScanResult}
            onEnableTicket={workspace.handleEnableTicket}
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
          />

          <AdminQrScanner
            busy={workspace.scanBusy}
            disabled={!canCheckIn}
            feedbackPrefs={workspace.feedbackPrefs}
            onFeedbackPrefsChange={workspace.persistFeedbackPrefs}
            onScan={workspace.handleScan}
          />

          <AdminCheckinScanHistory
            items={workspace.scanHistory.map((item) => ({
              ...item,
              active: item.id === workspace.activeHistoryId,
            }))}
            onClear={() => {
              workspace.setScanHistory([])
              workspace.setActiveHistoryId(null)
            }}
            onSelect={workspace.handleHistorySelect}
          />
        </>
      }
      filteredCount={workspace.rows.length}
      placeholder={t('admin.checkin.searchPlaceholder')}
      query={workspace.query}
      showHeader
      showStats
      eyebrow={t('admin.sections.checkin.eyebrow')}
      title={t('admin.sections.checkin.title')}
      subtitle={
        eventTitle
          ? t('admin.sections.checkin.subtitleForEvent', { event: eventTitle })
          : t('admin.sections.checkin.subtitle')
      }
      stats={[
        {
          label: t('admin.checkin.statReady'),
          value: workspace.statusCounts.ready,
          tone: 'success',
        },
        { label: t('admin.checkin.statDone'), value: workspace.statusCounts.done, tone: 'default' },
        // Entradas pagas para un día que todavía no llegó: no son "sin
        // habilitar". Sólo aparece si hay (antes del torneo, o el Día 1).
        ...(workspace.statusCounts.upcoming > 0
          ? [
              {
                label: t('admin.checkin.statUpcoming'),
                value: workspace.statusCounts.upcoming,
                tone: 'default',
              },
            ]
          : []),
        {
          label: t('admin.checkin.statPending'),
          value: workspace.statusCounts.pending,
          tone: 'warning',
        },
        // Solo cuando hay algo que cobrar: un cero permanente compite con los
        // tres contadores que sí describen el estado de la puerta.
        ...(workspace.statusCounts.toValidate > 0
          ? [
              {
                label: t('admin.checkin.statToValidate'),
                value: workspace.statusCounts.toValidate,
                tone: 'warning',
              },
            ]
          : []),
      ]}
      totalCount={workspace.allRows.length}
      filters={[
        {
          id: 'type',
          label: t('admin.checkin.type'),
          value: workspace.type,
          onChange: workspace.setType,
          options: workspace.typeOptions,
        },
        {
          id: 'day',
          label: t('admin.checkin.dayLabel'),
          value: workspace.day,
          onChange: workspace.setDay,
          options: workspace.dayOptions,
        },
        {
          id: 'checkinStatus',
          label: t('admin.checkin.statusLabelShort'),
          value: workspace.checkinStatus,
          onChange: workspace.setCheckinStatus,
          options: workspace.statusOptions,
        },
      ]}
      onQueryChange={workspace.setQuery}
    >
      <AdminDataTable
        variant="admin"
        pageResetKey={[
          workspace.query,
          workspace.type,
          workspace.day,
          workspace.checkinStatus,
        ].join('|')}
        getRowClassName={(row) =>
          row.id === workspace.highlightRowId ? 'data-table__row--selected' : ''
        }
        columns={[
          {
            key: 'name',
            label: t('admin.columns.attendee'),
            mobile: 'primary',
            render: (row) => (
              <AdminIdentityCell
                name={row.name}
                sub={formatDocumentWithKind(row.document)}
                subMono
              />
            ),
          },
          {
            key: 'type',
            label: t('admin.checkin.type'),
            mobile: 'default',
            render: (row) => checkinTypeLabel(row, t),
          },
          { key: 'meta', label: t('admin.columns.category'), mobile: 'default' },
          {
            key: 'day',
            label: t('admin.checkin.dayLabel'),
            mobile: 'default',
            render: (row) => formatCheckinRowDay(row, eventDays, t),
          },
          {
            key: 'status',
            label: t('admin.columns.status'),
            mobile: 'badge',
            render: (row) => <StatusBadge value={row.status} />,
          },
          {
            key: 'action',
            label: t('admin.columns.action'),
            mobile: 'action',
            render: (row) => {
              if (row.status === 'usada') {
                const at =
                  row.checkedInAt && row.checkedInAt !== 'offline' ? new Date(row.checkedInAt) : null
                const valid = at && !Number.isNaN(at.getTime())
                if (!valid) {
                  return (
                    <span className="admin-checkin__done">
                      <CheckCircle2 size={15} aria-hidden />
                      <span className="admin-checkin__done-time">{t('admin.checkin.admittedAt')}</span>
                    </span>
                  )
                }
                const timeLabel = t('admin.checkin.checkedInAt', {
                  time: new Intl.DateTimeFormat(undefined, {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  }).format(at),
                })

                return (
                  <span className="admin-checkin__done" title={timeLabel}>
                    <CheckCircle2 size={15} aria-hidden />
                    <span className="admin-checkin__done-time">
                      {new Intl.DateTimeFormat(undefined, {
                        hour: '2-digit',
                        minute: '2-digit',
                      }).format(at)}
                    </span>
                  </span>
                )
              }

              return (
                <AdminTableActions>
                  {/* Va antes del ingreso porque es su condición: mientras la
                      orden esté abierta el botón de ingreso no se habilita. */}
                  {canValidatePayments && row.pendingOrder ? (
                    <PaymentValidationAction
                      athlete={{ fullName: row.name, documentId: row.document }}
                      detail={row.meta || undefined}
                      label={t('admin.checkin.settleAtDoor')}
                      onApprove={onApprovePayment}
                      onReject={onRejectPayment}
                      order={row.pendingOrder}
                    />
                  ) : null}
                  <AdminIconButton
                    disabled={!canCheckIn || row.status !== 'pagada'}
                    icon={ScanLine}
                    label={t('admin.checkin.markEntry')}
                    onClick={() => workspace.handleCheckIn(row)}
                    variant={row.pendingOrder ? 'ghost' : 'celeste'}
                  />
                </AdminTableActions>
              )
            },
          },
        ]}
        rows={workspace.rows}
        emptyMessage={t('admin.checkin.empty')}
      />
    </AdminListSection>
  )
}
