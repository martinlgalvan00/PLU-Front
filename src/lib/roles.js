import { ROLES } from './constants.js'
import {
  ACCESS_ROLE_TEMPLATES,
  getAllowedAdminSections,
  hasAnyPermission,
  hasPermission,
  isEventScopedSession,
} from './permissions.js'

const ROLE_LABELS = Object.fromEntries(ACCESS_ROLE_TEMPLATES.map(({ key, name }) => [key, name]))

export function isKnownRole(role) {
  return Boolean(ROLES[role] || ROLE_LABELS[role])
}

export function getRoleLabel(subject) {
  if (subject && typeof subject === 'object') {
    return (
      subject.roleLabel ?? ROLE_LABELS[subject.roleKey] ?? ROLES[subject.role]?.label ?? 'Sin rol'
    )
  }
  return ROLES[subject]?.label ?? ROLE_LABELS[subject] ?? 'Sin rol'
}

export function canViewAdmin(subject) {
  return getAllowedAdminSections(subject).length > 0
}

/**
 * Identidad de sesión para menú de perfil / hero de cuenta.
 * - athlete_bridge: atleta con acceso staff (eyebrow atleta + hint operativo)
 * - admin: staff con permisos → label real vía getRoleLabel
 * - athlete: atleta puro
 */
export function resolveSessionIdentity(session) {
  const athleteWithStaffBridge = session?.role === 'athlete_plu' && Boolean(session?.staffAvailable)
  if (athleteWithStaffBridge) {
    return { mode: 'athlete_bridge', roleLabel: null, staffAccess: true }
  }
  if (canViewAdmin(session)) {
    const roleLabel = getRoleLabel(session)
    return {
      mode: 'admin',
      roleLabel: roleLabel && roleLabel !== 'Sin rol' ? roleLabel : null,
      staffAccess: false,
    }
  }
  return { mode: 'athlete', roleLabel: null, staffAccess: false }
}

/** Sesión Prisma de staff (no atleta). Incluye seguridad y roles custom. */
export function isStaffSession(subject) {
  if (!subject || typeof subject !== 'object') return false
  if (subject.role === 'athlete_plu') return false
  return Boolean(subject.id)
}

/** Cuenta que el header puede mostrar. Un objeto vacío no cuenta. */
export function hasAccountSession(session) {
  if (!session || typeof session !== 'object') return false
  return Boolean(session.role || session.id)
}

export function canEditOperationalData(subject) {
  return hasAnyPermission(subject, [
    'admin.athletes.write',
    'admin.memberships.write',
    'admin.events.write',
    'admin.registrations.write',
    'admin.payments.approve',
    'admin.shop.write',
    'admin.results.write',
  ])
}

export function canManageUsers(subject) {
  return hasPermission(subject, 'admin.users.write')
}

export function canViewScanReport(subject) {
  return hasPermission(subject, 'admin.checkin.audit') ||
    (!isEventScopedSession(subject) && hasPermission(subject, 'admin.audit.read'))
}

export function canDeleteUsers(subject) {
  return hasPermission(subject, 'admin.users.delete')
}

// Mismo criterio que canDeleteUsers: borrar un atleta con toda su historia
// (pagos, inscripciones, credenciales) es la accion mas destructiva del panel.
export function canDeleteAthletes(subject) {
  return hasPermission(subject, 'admin.athletes.delete')
}

export function canDeleteMemberships(subject) {
  return hasPermission(subject, 'admin.memberships.delete')
}

export function canDeleteRegistrations(subject) {
  return hasPermission(subject, 'admin.registrations.delete')
}

// Mismo criterio que canDeleteAthletes: borrar un evento se lleva puestas sus
// inscripciones, entradas y acreditaciones. `admin.events.write` alcanza para
// editarlo y cerrarlo, no para hacerlo desaparecer.
export function canDeleteEvents(subject) {
  return hasPermission(subject, 'admin.events.delete')
}

/**
 * Equipo de puerta de un evento (cuentas de seguridad). Lo arma quien administra usuarios
 * y el organizador sobre SUS eventos: el servidor limita cada ruta a los eventos asignados.
 */
export function canManageEventTeam(subject) {
  return hasAnyPermission(subject, ['admin.users.write', 'admin.event_team.write'])
}

export function canManageRoles(subject) {
  return hasPermission(subject, 'admin.roles.write')
}

export function canExport(subject) {
  return hasAnyPermission(subject, ['admin.exports.admin', 'admin.exports.plu_usa'])
}

export function canExportPluUsa(subject) {
  return hasPermission(subject, 'admin.exports.plu_usa')
}

export function isPluUsaPartner(subject) {
  const roleKey = typeof subject === 'string' ? subject : (subject?.roleKey ?? subject?.role)
  return roleKey === 'viewer_plu_usa'
}

export function canApproveManualPayments(subject) {
  return hasPermission(subject, 'admin.payments.approve')
}

export function canCheckIn(subject) {
  return hasPermission(subject, 'admin.checkin.execute')
}

/** Aprobar o rechazar una orden de entradas. No abre el resto de Finanzas. */
export function canEnableTicketOrders(subject) {
  return hasAnyPermission(subject, ['admin.tickets.enable', 'admin.payments.approve'])
}

/**
 * Venta en puerta: el puesto, el Administrador de Seguridad, Finanzas y
 * Administración. El servidor limita cada venta al evento de la cuenta.
 */
export function canSellAtDoor(subject) {
  return hasAnyPermission(subject, [
    'admin.payments.approve',
    'admin.tickets.enable',
    'admin.checkin.execute',
  ])
}

/** Forzar este ingreso de una entrada ya paga, fuera de vigencia o de zona. */
export function canOverrideCheckIn(subject) {
  return hasPermission(subject, 'admin.checkin.override')
}

/**
 * Vigencia individual que queda en la credencial. El puesto de puerta no:
 * hace falta editar el evento o coordinar el equipo de ese evento.
 */
export function canSetTicketAccessWindow(subject) {
  return (
    hasPermission(subject, 'admin.events.write') ||
    (hasPermission(subject, 'admin.checkin.override') &&
      hasPermission(subject, 'admin.event_team.write'))
  )
}

export function canApproveStaffApplications(subject) {
  return hasPermission(subject, 'admin.staff_applications.approve')
}

// Rol de solo escaneo (ej. seguridad en la puerta): entra al panel admin
// pero no tiene ninguna otra tarea -- el nav completo (Atletas, Pagos,
// Usuarios...) le queda al pedo y encima expone datos que no necesita ver.
export function isCheckinOnly(subject) {
  const allowedSections = getAllowedAdminSections(subject)
  // Tiene que tener `checkin`: el organizador (solo `events`) no es un puesto de escaneo
  // y no debe caer en la pantalla de puerta.
  return (
    allowedSections.includes('checkin') &&
    allowedSections.every((section) => ['events', 'checkin'].includes(section))
  )
}
