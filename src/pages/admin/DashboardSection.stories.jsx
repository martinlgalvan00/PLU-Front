import DashboardSection from './DashboardSection.jsx'
import { AdminPreviewShell } from './adminPreviewShell.jsx'
import { buildDashboardOverview, buildPendingActions } from '../../services/adminService.js'

/**
 * Resumen del panel con una cola realista: dos cobros por validar sin
 * comprobante, dos inscripciones observadas y dos entradas pendientes.
 * Los números salen de los mismos builders que usa la app (adminService),
 * no de un objeto armado a mano.
 */

const EVENTS = [
  { slug: 'pitbull-classic-2026', title: 'Pitbull Classic', status: 'publicado' },
  { slug: 'barbell-submission', title: 'Barbell Submission', status: 'publicado' },
]

const ATHLETES = [
  { id: 'a1', fullName: 'Ximena Abril Maidana' },
  { id: 'a2', fullName: 'Ariel Santa Cruz' },
  { id: 'a3', fullName: 'Ramiro Beltrame' },
  { id: 'a4', fullName: 'Ornella Álvarez' },
]

const PAYMENTS = [
  {
    id: 'p1',
    athleteId: 'a1',
    status: 'validacion_manual',
    conceptType: 'registration',
    concept: 'Inscripción Barbell Submission',
    amount: 105000,
    method: 'manual_link',
  },
  {
    id: 'p2',
    athleteId: 'a2',
    status: 'validacion_manual',
    conceptType: 'registration',
    concept: 'Inscripción Pitbull Classic',
    amount: 92500,
    method: 'manual_link',
  },
]

const REGISTRATIONS = [
  {
    id: 'r1',
    athleteId: 'a3',
    status: 'observada',
    event: 'Pitbull Classic',
    eventSlug: 'pitbull-classic-2026',
    category: 'Raw',
  },
  {
    id: 'r2',
    athleteId: 'a4',
    status: 'observada',
    event: 'Pitbull Classic',
    eventSlug: 'pitbull-classic-2026',
    category: 'Raw',
  },
]

const TICKET_ORDERS = [
  {
    id: 't1',
    orderId: 't1',
    status: 'pendiente_pago',
    provider: 'manual',
    buyerName: 'Simón Graziano',
    eventSlug: 'pitbull-classic-2026',
    eventTitle: 'Pitbull Classic',
    total: 25000,
  },
  {
    id: 't2',
    orderId: 't2',
    status: 'pendiente_pago',
    provider: 'manual',
    buyerName: 'Daiana Galarza',
    eventSlug: 'pitbull-classic-2026',
    eventTitle: 'Pitbull Classic',
    total: 15000,
  },
]

const DATA = {
  athletes: ATHLETES,
  memberships: [],
  registrations: REGISTRATIONS,
  payments: PAYMENTS,
  events: EVENTS,
  pendingTicketOrders: TICKET_ORDERS,
}

export default {
  title: 'Admin/Resumen',
  parameters: { layout: 'fullscreen' },
}

const MOCK_METRICS = {
  period: '30d',
  kpis: {
    athletes: { total: 142, inPeriod: 18, previousPeriod: 14 },
    memberships: { active: 89, expiringSoon: 6, scheduled: 2, inPeriod: 15, previousPeriod: 11, coverageRate: 63 },
    registrations: { total: 48, confirmed: 39, pendingPayment: 7, observed: 2, inPeriod: 22, previousPeriod: 16 },
    finance: {
      baseCurrency: 'ARS',
      incomeArs: 3420000,
      expenseArs: 280000,
      balanceArs: 3140000,
      previousIncomeArs: 2710000,
      totalsByCurrency: { ARS: { income: 3420000, expense: 280000, balance: 3140000 } },
    },
  },
  membershipHealth: {
    total: 108,
    active: 89,
    expiringSoon: 6,
    scheduled: 2,
    pendingPayment: 3,
    expired: 8,
    cancelled: 6,
    coverageRate: 63,
  },
  funnel: {
    registeredAthletes: 142,
    documentsComplete: 114,
    currentMembers: 89,
    confirmedCompetitors: 39,
  },
  monthlyTrend: [
    { month: '2026-07', memberships: 12, revenueArs: 1420000 },
    { month: '2026-08', memberships: 18, revenueArs: 2150000 },
    { month: '2026-09', memberships: 15, revenueArs: 1980000 },
    { month: '2026-10', memberships: 24, revenueArs: 2940000 },
    { month: '2026-11', memberships: 19, revenueArs: 2710000 },
    { month: '2026-12', memberships: 27, revenueArs: 3420000 },
  ],
  topGyms: [
    { gym: 'Pitbull Barbell Club', count: 34 },
    { gym: 'Power House', count: 21 },
    { gym: 'Strength Is Science', count: 14 },
    { gym: 'Saiyangym', count: 11 },
    { gym: 'Eco Barbell', count: 9 },
  ],
}

export const ConCola = {
  render: () => (
    <AdminPreviewShell section="dashboard">
      <DashboardSection
        dashboardOverview={buildDashboardOverview(DATA)}
        pendingActions={buildPendingActions(DATA)}
        pendingPayments={PAYMENTS.length}
        canEdit
        canExport
        canSeeFinance
        canDismissQueueItems
        initialMetrics={MOCK_METRICS}
        onNavigate={() => {}}
      />
    </AdminPreviewShell>
  ),
}

export const SinPendientes = {
  render: () => {
    const empty = { ...DATA, payments: [], registrations: [], pendingTicketOrders: [] }
    return (
      <AdminPreviewShell section="dashboard">
        <DashboardSection
          dashboardOverview={buildDashboardOverview(empty)}
          pendingActions={[]}
          pendingPayments={0}
          canEdit
          canExport
          canSeeFinance
          initialMetrics={MOCK_METRICS}
          onNavigate={() => {}}
        />
      </AdminPreviewShell>
    )
  },
}
