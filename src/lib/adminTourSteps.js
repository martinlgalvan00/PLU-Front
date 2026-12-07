/**
 * Pasos de los recorridos guiados del panel admin. Cada paso apunta a un
 * `data-tour="..."` puesto a propósito en el componente real: un cambio de
 * clases o de layout no los rompe. `AdminTourOverlay` lo resuelve con
 * `document.querySelector`. Las únicas excepciones son las pantallas de la
 * puerta y de cobros, congeladas hasta después del Pitbull Classic (12-13/12):
 * siguen con su clase y están listadas en `FROZEN_TOUR_TARGETS`. Si un paso no encuentra su blanco
 * (viewport angosto, lista vacía, panel sin seleccionar), el overlay lo
 * salta solo -- no hace falta cubrir cada caso a mano acá.
 *
 * Para agregar el tour de una sección nueva: definir una función
 * `get<Sección>TourSteps(t)` acá y sumarla a `ADMIN_SECTION_TOURS`. El botón
 * de ayuda del shell (`AdminShell`) ya resuelve el tour de la sección activa
 * solo con eso.
 */
/**
 * Blancos que todavía son clases o ids: viven en pantallas congeladas hasta
 * después del Pitbull Classic (puerta y cobros). Pasarlos a `data-tour` es el
 * primer cambio a hacer cuando se descongelen; el test de contrato
 * (`tests/adminTourAnchors.test.js`) no acepta ningún otro selector frágil.
 */
export const FROZEN_TOUR_TARGETS = Object.freeze([
  '.admin-command-center__kpis',
  '.admin-command-center__stations',
  '.admin-paper-digitization__form',
  '.admin-payments-ops-chrome',
  '#admin-athlete-payments',
  '#admin-ticket-orders',
  '.admin-checkin-scanner',
  '.admin-offline-sync-status',
  '.admin-checkin-history',
])

export function getAdminIntroTourSteps(t) {
  return [
    {
      target: '[data-tour="admin-nav"]',
      placement: 'right',
      title: t('admin.tour.nav.title'),
      body: t('admin.tour.nav.body'),
    },
    {
      target: '[data-tour="admin-global-search"]',
      placement: 'bottom',
      title: t('admin.tour.globalSearch.title'),
      body: t('admin.tour.globalSearch.body'),
    },
    {
      target: '[data-tour="dashboard-kpis"]',
      placement: 'bottom',
      title: t('admin.tour.kpis.title'),
      body: t('admin.tour.kpis.body'),
    },
    {
      target: '[data-tour="dashboard-quicklinks"]',
      placement: 'bottom',
      title: t('admin.tour.quicklinks.title'),
      body: t('admin.tour.quicklinks.body'),
    },
    {
      target: '[data-tour="dashboard-queue"]',
      placement: 'top',
      title: t('admin.tour.queue.title'),
      body: t('admin.tour.queue.body'),
    },
    {
      target: '[data-tour="admin-help"]',
      placement: 'bottom',
      title: t('admin.tour.help.title'),
      body: t('admin.tour.help.body'),
    },
  ]
}

export function getAthletesTourSteps(t) {
  return [
    {
      target: '[data-tour="list-search"]',
      placement: 'bottom',
      title: t('admin.tour.athletes.search.title'),
      body: t('admin.tour.athletes.search.body'),
    },
    {
      target: '[data-tour="list-quick-filters"]',
      placement: 'bottom',
      title: t('admin.tour.athletes.filters.title'),
      body: t('admin.tour.athletes.filters.body'),
    },
    {
      target: '[data-tour="saved-views"]',
      placement: 'bottom',
      title: t('admin.tour.savedViews.title'),
      body: t('admin.tour.savedViews.body'),
    },
    {
      target: '[data-tour="list-stats"]',
      placement: 'bottom',
      title: t('admin.tour.athletes.stats.title'),
      body: t('admin.tour.athletes.stats.body'),
    },
    {
      target: '[data-tour="list-body"]',
      placement: 'top',
      title: t('admin.tour.athletes.table.title'),
      body: t('admin.tour.athletes.table.body'),
    },
  ]
}

export function getMembershipsTourSteps(t) {
  return [
    {
      target: '[data-tour="list-search"]',
      placement: 'bottom',
      title: t('admin.tour.memberships.search.title'),
      body: t('admin.tour.memberships.search.body'),
    },
    {
      target: '[data-tour="list-filters"]',
      placement: 'bottom',
      title: t('admin.tour.memberships.filters.title'),
      body: t('admin.tour.memberships.filters.body'),
    },
    {
      target: '[data-tour="saved-views"]',
      placement: 'bottom',
      title: t('admin.tour.savedViews.title'),
      body: t('admin.tour.savedViews.body'),
    },
    {
      target: '[data-tour="list-stats"]',
      placement: 'bottom',
      title: t('admin.tour.memberships.stats.title'),
      body: t('admin.tour.memberships.stats.body'),
    },
    {
      target: '[data-tour="membership-actions"]',
      placement: 'left',
      title: t('admin.tour.memberships.actions.title'),
      body: t('admin.tour.memberships.actions.body'),
    },
  ]
}

export function getRegistrationsTourSteps(t) {
  return [
    {
      target: '[data-tour="list-search"]',
      placement: 'bottom',
      title: t('admin.tour.registrations.search.title'),
      body: t('admin.tour.registrations.search.body'),
    },
    {
      target: '[data-tour="list-quick-filters"]',
      placement: 'bottom',
      title: t('admin.tour.registrations.filters.title'),
      body: t('admin.tour.registrations.filters.body'),
    },
    {
      target: '[data-tour="list-actions"]',
      placement: 'left',
      title: t('admin.tour.registrations.exports.title'),
      body: t('admin.tour.registrations.exports.body'),
    },
    {
      target: '[data-tour="list-stats"]',
      placement: 'bottom',
      title: t('admin.tour.registrations.stats.title'),
      body: t('admin.tour.registrations.stats.body'),
    },
    {
      target: '[data-tour="list-body"]',
      placement: 'top',
      title: t('admin.tour.registrations.table.title'),
      body: t('admin.tour.registrations.table.body'),
    },
  ]
}

export function getAuditTourSteps(t) {
  return [
    {
      target: '[data-tour="audit-tabs"]',
      placement: 'bottom',
      title: t('admin.tour.audit.tabs.title'),
      body: t('admin.tour.audit.tabs.body'),
    },
    {
      target: '[data-tour="audit-flow-guide"]',
      placement: 'bottom',
      title: t('admin.tour.audit.guide.title'),
      body: t('admin.tour.audit.guide.body'),
    },
    {
      target: '[data-tour="audit-health"]',
      placement: 'bottom',
      title: t('admin.tour.audit.health.title'),
      body: t('admin.tour.audit.health.body'),
    },
    {
      target: '[data-tour="list-filters"]',
      placement: 'bottom',
      title: t('admin.tour.audit.filters.title'),
      body: t('admin.tour.audit.filters.body'),
    },
    {
      target: '[data-tour="saved-views"]',
      placement: 'bottom',
      title: t('admin.tour.savedViews.title'),
      body: t('admin.tour.savedViews.body'),
    },
    {
      target: '[data-tour="list-body"]',
      placement: 'top',
      title: t('admin.tour.audit.table.title'),
      body: t('admin.tour.audit.table.body'),
    },
  ]
}

export function getEventsTourSteps(t) {
  return [
    {
      target: '[data-tour="events-actions"]',
      placement: 'left',
      title: t('admin.tour.events.create.title'),
      body: t('admin.tour.events.create.body'),
    },
    {
      target: '[data-tour="events-kpis"]',
      placement: 'bottom',
      title: t('admin.tour.events.kpis.title'),
      body: t('admin.tour.events.kpis.body'),
    },
    {
      target: '[data-tour="events-list"]',
      placement: 'right',
      title: t('admin.tour.events.list.title'),
      body: t('admin.tour.events.list.body'),
    },
    {
      target: '[data-tour="event-row"]',
      placement: 'left',
      title: t('admin.tour.events.preview.title'),
      body: t('admin.tour.events.preview.body'),
    },
    // El día del torneo: estos paneles viven dentro del evento abierto. Se
    // suman solo si ya están montados: un paso sin blanco espera más de un
    // segundo antes de saltearse, y cuatro seguidos serían una pausa muerta.
    ...mountedOnly([
      {
        target: '.admin-command-center__kpis',
        placement: 'bottom',
        title: t('admin.tour.events.commandCenter.title'),
        body: t('admin.tour.events.commandCenter.body'),
      },
      {
        target: '.admin-command-center__stations',
        placement: 'top',
        title: t('admin.tour.events.stations.title'),
        body: t('admin.tour.events.stations.body'),
      },
      {
        target: '.admin-paper-digitization__form',
        placement: 'top',
        title: t('admin.tour.events.paper.title'),
        body: t('admin.tour.events.paper.body'),
      },
      {
        target: '[data-tour="event-exports-filters"]',
        placement: 'top',
        title: t('admin.tour.events.exports.title'),
        body: t('admin.tour.events.exports.body'),
      },
    ]),
  ]
}

function mountedOnly(steps) {
  if (typeof document === 'undefined') return []
  return steps.filter((step) => document.querySelector(step.target))
}

export function getPaymentsTourSteps(t) {
  return [
    {
      target: '.admin-payments-ops-chrome',
      placement: 'bottom',
      title: t('admin.tour.payments.kpis.title'),
      body: t('admin.tour.payments.kpis.body'),
    },
    {
      target: '#admin-athlete-payments',
      placement: 'top',
      title: t('admin.tour.payments.athletes.title'),
      body: t('admin.tour.payments.athletes.body'),
    },
    {
      target: '#admin-ticket-orders',
      placement: 'top',
      title: t('admin.tour.payments.tickets.title'),
      body: t('admin.tour.payments.tickets.body'),
    },
  ]
}

export function getPricingTourSteps(t) {
  return [
    {
      target: '[data-tour="pricing-hero"]',
      placement: 'bottom',
      title: t('admin.tour.pricing.intro.title'),
      body: t('admin.tour.pricing.intro.body'),
    },
    {
      target: '[data-tour="pricing-plans"]',
      placement: 'top',
      title: t('admin.tour.pricing.plans.title'),
      body: t('admin.tour.pricing.plans.body'),
    },
    {
      target: '[data-tour="pricing-codes"]',
      placement: 'top',
      title: t('admin.tour.pricing.codes.title'),
      body: t('admin.tour.pricing.codes.body'),
    },
    // Los combos se crean como códigos (tipo combo): no tienen bloque propio.
    {
      target: '[data-tour="pricing-codes"]',
      placement: 'top',
      title: t('admin.tour.pricing.combos.title'),
      body: t('admin.tour.pricing.combos.body'),
    },
    {
      target: '[data-tour="pricing-subscriptions"]',
      placement: 'top',
      title: t('admin.tour.pricing.subscriptions.title'),
      body: t('admin.tour.pricing.subscriptions.body'),
    },
  ]
}

export function getAccessGatesTourSteps(t) {
  return [
    {
      target: '[data-tour="access-header"]',
      placement: 'bottom',
      title: t('admin.tour.accessGates.intro.title'),
      body: t('admin.tour.accessGates.intro.body'),
    },
    {
      target: '[data-tour="access-toggles"]',
      placement: 'top',
      title: t('admin.tour.accessGates.toggles.title'),
      body: t('admin.tour.accessGates.toggles.body'),
    },
    {
      target: '[data-tour="access-private-gates"]',
      placement: 'top',
      title: t('admin.tour.accessGates.gates.title'),
      body: t('admin.tour.accessGates.gates.body'),
    },
  ]
}

/**
 * Puerta del evento: pantalla de alto riesgo (opera en vivo el día de la
 * competencia, con gente esperando para entrar) que hasta ahora no tenía
 * ningún recorrido guiado.
 */
export function getCheckInTourSteps(t) {
  return [
    {
      target: '.admin-checkin-scanner',
      placement: 'bottom',
      title: t('admin.tour.checkin.scanner.title'),
      body: t('admin.tour.checkin.scanner.body'),
    },
    {
      target: '.admin-offline-sync-status',
      placement: 'bottom',
      title: t('admin.tour.checkin.offline.title'),
      body: t('admin.tour.checkin.offline.body'),
    },
    {
      target: '[data-tour="list-stats"]',
      placement: 'bottom',
      title: t('admin.tour.checkin.stats.title'),
      body: t('admin.tour.checkin.stats.body'),
    },
    {
      target: '.admin-checkin-history',
      placement: 'top',
      title: t('admin.tour.checkin.history.title'),
      body: t('admin.tour.checkin.history.body'),
    },
    {
      target: '[data-tour="list-body"]',
      placement: 'top',
      title: t('admin.tour.checkin.table.title'),
      body: t('admin.tour.checkin.table.body'),
    },
  ]
}

/**
 * Matriz de permisos: pantalla de alto riesgo (define qué puede tocar cada
 * rol en el resto del panel) que hasta ahora no tenía ningún recorrido
 * guiado.
 */
export function getRolesTourSteps(t) {
  return [
    {
      target: '[data-tour="roles-views"]',
      placement: 'bottom',
      title: t('admin.tour.roles.tabs.title'),
      body: t('admin.tour.roles.tabs.body'),
    },
    {
      target: '[data-tour="roles-compare"]',
      placement: 'top',
      title: t('admin.tour.roles.compare.title'),
      body: t('admin.tour.roles.compare.body'),
    },
    {
      target: '[data-tour="roles-toolbar"]',
      placement: 'bottom',
      title: t('admin.tour.roles.search.title'),
      body: t('admin.tour.roles.search.body'),
    },
    {
      target: '[data-tour="roles-table"]',
      placement: 'top',
      title: t('admin.tour.roles.matrix.title'),
      body: t('admin.tour.roles.matrix.body'),
    },
    {
      target: '[data-tour="roles-changebar"]',
      placement: 'top',
      title: t('admin.tour.roles.save.title'),
      body: t('admin.tour.roles.save.body'),
    },
    {
      target: '[data-tour="roles-history"]',
      placement: 'top',
      title: t('admin.tour.roles.activity.title'),
      body: t('admin.tour.roles.activity.body'),
    },
  ]
}

/** Sección activa (key de `ADMIN_SECTIONS`) -> id de tour + pasos. Usado por
 * el botón de ayuda del shell para repetir el tour de lo que se está viendo. */
export const ADMIN_SECTION_TOURS = {
  dashboard: { id: 'admin-intro', getSteps: getAdminIntroTourSteps },
  // "Personas" no sabe qué pestaña interna está activa (el shell solo conoce
  // la sección) -- ofrece el recorrido de Atletas, la pestaña por defecto.
  people: { id: 'admin-athletes', getSteps: getAthletesTourSteps },
  athletes: { id: 'admin-athletes', getSteps: getAthletesTourSteps },
  memberships: { id: 'admin-memberships', getSteps: getMembershipsTourSteps },
  registrations: { id: 'admin-registrations', getSteps: getRegistrationsTourSteps },
  audit: { id: 'admin-audit', getSteps: getAuditTourSteps },
  events: { id: 'admin-events', getSteps: getEventsTourSteps },
  payments: { id: 'admin-payments', getSteps: getPaymentsTourSteps },
  pricing: { id: 'admin-pricing', getSteps: getPricingTourSteps },
  'access-gates': { id: 'admin-access-gates', getSteps: getAccessGatesTourSteps },
  checkin: { id: 'admin-checkin', getSteps: getCheckInTourSteps },
  roles: { id: 'admin-roles', getSteps: getRolesTourSteps },
}

export function getTourForSection(sectionKey, t) {
  const entry = ADMIN_SECTION_TOURS[sectionKey]
  if (!entry) return null
  return { id: entry.id, steps: entry.getSteps(t) }
}
