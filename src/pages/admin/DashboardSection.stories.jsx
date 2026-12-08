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

export const ConCola = {
  render: () => (
    <AdminPreviewShell section="dashboard">
      <DashboardSection
        dashboardOverview={buildDashboardOverview(DATA)}
        pendingActions={buildPendingActions(DATA)}
        pendingPayments={PAYMENTS.length}
        canEdit
        canDismissQueueItems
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
          onNavigate={() => {}}
        />
      </AdminPreviewShell>
    )
  },
}
