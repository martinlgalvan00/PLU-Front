import { describe, expect, it } from 'vitest'
import {
  canApproveManualPayments,
  canDeleteAthletes,
  canDeleteMemberships,
  canDeleteRegistrations,
  canDeleteUsers,
  canEditOperationalData,
  canEnableTicketOrders,
  canSellAtDoor,
  canExport,
  canOverrideCheckIn,
  canExportPluUsa,
  canManageEventTeam,
  canManageRoles,
  canManageUsers,
  canSetTicketAccessWindow,
  canViewAdmin,
  getRoleLabel,
  isCheckinOnly,
  isKnownRole,
  isStaffSession,
  resolveSessionIdentity,
} from '../src/lib/roles.js'
import {
  canAccessSecurityEvent,
  canManageRoleLifecycle,
  canManageRolePermissions,
  getAllowedAdminSections,
  getDefaultPermissionsForRole,
  getRoleHierarchyLevel,
  hasEventScopeAccess,
  isEventScopedSession,
  hasPermission,
  ROLE_HIERARCHY,
} from '../src/lib/permissions.js'

describe('roles', () => {
  it('distingue sesión staff de atleta', () => {
    expect(isStaffSession({ id: 'usr-1', role: 'admin_plu_arg' })).toBe(true)
    expect(isStaffSession({ id: 'usr-2', role: 'seguridad_plu_arg' })).toBe(true)
    expect(isStaffSession({ role: 'athlete_plu', athleteId: 'ath-1' })).toBe(false)
    expect(isStaffSession(null)).toBe(false)
  })

  it('resuelve identidad de menú/perfil con rol real y bridge', () => {
    expect(resolveSessionIdentity({ role: 'athlete_plu' })).toEqual({
      mode: 'athlete',
      roleLabel: null,
      staffAccess: false,
    })
    expect(
      resolveSessionIdentity({ role: 'athlete_plu', staffAvailable: true }),
    ).toEqual({
      mode: 'athlete_bridge',
      roleLabel: null,
      staffAccess: true,
    })
    expect(resolveSessionIdentity({ role: 'admin_plu_arg', roleKey: 'admin_plu_arg' })).toEqual({
      mode: 'admin',
      roleLabel: 'Administrador',
      staffAccess: false,
    })
  })

  it('mantiene los cuatro roles base de la jerarquía', () => {
    expect(ROLE_HIERARCHY).toEqual([
      'admin_maximal',
      'admin_plu_arg',
      'plu_arg',
      'seguridad_plu_arg',
    ])
    expect(ROLE_HIERARCHY.every((role) => isKnownRole(role))).toBe(true)
    expect(isKnownRole('operador_plu_arg')).toBe(false)
    expect(isKnownRole('viewer_plu_usa')).toBe(false)
  })

  it('ordena la jerarquía desde Super Admin hasta Seguridad', () => {
    expect(getRoleHierarchyLevel('admin_maximal')).toBe(1)
    expect(getRoleHierarchyLevel('admin_plu_arg')).toBe(2)
    expect(getRoleHierarchyLevel('plu_arg')).toBe(3)
    expect(getRoleHierarchyLevel('seguridad_plu_arg')).toBe(4)
    expect(getRoleHierarchyLevel('custom_prensa')).toBe(3)
  })

  it('permite ver el panel a los cuatro roles según su matriz', () => {
    expect(canViewAdmin('admin_maximal')).toBe(true)
    expect(canViewAdmin('admin_plu_arg')).toBe(true)
    expect(canViewAdmin('plu_arg')).toBe(true)
    expect(canViewAdmin('seguridad_plu_arg')).toBe(true)
  })

  it('protege operación y usuarios en los niveles superiores por defecto', () => {
    expect(canEditOperationalData('admin_maximal')).toBe(true)
    expect(canEditOperationalData('admin_plu_arg')).toBe(true)
    expect(canEditOperationalData('plu_arg')).toBe(false)
    expect(canApproveManualPayments('plu_arg')).toBe(false)
    expect(canManageUsers('admin_maximal')).toBe(true)
    expect(canManageUsers('admin_plu_arg')).toBe(true)
    expect(canManageUsers('plu_arg')).toBe(false)
    expect(canManageRoles('admin_plu_arg')).toBe(true)
    expect(canDeleteUsers('admin_maximal')).toBe(true)
    // Borrado definitivo (cascada de datos, sin vuelta atrás): reservado a
    // Super Admin. Administrador tiene acceso total para todo lo demás.
    expect(canDeleteUsers('admin_plu_arg')).toBe(false)
    expect(canDeleteAthletes('admin_plu_arg')).toBe(false)
    expect(canDeleteMemberships('admin_plu_arg')).toBe(false)
    expect(canDeleteRegistrations('admin_plu_arg')).toBe(false)
    expect(
      canDeleteUsers({
        role: 'admin_plu_arg',
        roleKey: 'admin_plu_arg',
        permissions: ['admin.users.write'],
      }),
    ).toBe(false)
  })

  it('permite administrar permisos de roles operativos base y personalizados', () => {
    expect(canManageRolePermissions('admin_maximal', 'plu_arg')).toBe(true)
    expect(canManageRolePermissions('admin_maximal', 'seguridad_plu_arg')).toBe(true)
    expect(canManageRolePermissions('admin_plu_arg', 'plu_arg')).toBe(true)
    expect(canManageRolePermissions('admin_plu_arg', 'seguridad_plu_arg')).toBe(true)
    expect(
      canManageRolePermissions('admin_plu_arg', {
        key: 'custom_prensa',
        isProtected: false,
        active: true,
      }),
    ).toBe(true)
    expect(canManageRolePermissions('admin_plu_arg', 'admin_maximal')).toBe(false)
    expect(canManageRolePermissions('plu_arg', 'seguridad_plu_arg')).toBe(false)
  })

  it('permite pausar y reactivar roles operativos sin exponer los protegidos', () => {
    expect(canManageRoleLifecycle('admin_plu_arg', { key: 'custom_prensa', active: false })).toBe(
      true,
    )
    expect(canManageRoleLifecycle('admin_plu_arg', { key: 'plu_arg', active: true })).toBe(true)
    expect(canManageRoleLifecycle('admin_plu_arg', { key: 'admin_maximal', active: true })).toBe(
      false,
    )
    expect(canManageRoleLifecycle('plu_arg', { key: 'custom_prensa', active: true })).toBe(false)
  })

  it('autoriza el portal de seguridad por permiso y alcance de evento', () => {
    const globalAdmin = {
      roleKey: 'admin_maximal',
      permissions: ['admin.checkin.execute'],
      eventId: null,
      eventSlug: null,
    }
    const scopedOperator = {
      roleKey: 'custom_acceso',
      permissions: ['admin.checkin.execute'],
      eventId: 'evt-spring',
      eventSlug: 'spring-classic-2025',
    }

    expect(canAccessSecurityEvent(globalAdmin, 'cualquier-evento')).toBe(true)
    expect(canAccessSecurityEvent(scopedOperator, 'spring-classic-2025')).toBe(true)
    expect(canAccessSecurityEvent(scopedOperator, 'otro-evento')).toBe(false)
    expect(hasEventScopeAccess(scopedOperator, { eventId: 'evt-spring' })).toBe(true)
    expect(hasEventScopeAccess(scopedOperator, { eventId: 'evt-otro' })).toBe(false)
    expect(
      canAccessSecurityEvent(
        { ...scopedOperator, permissions: ['admin.events.read'] },
        'spring-classic-2025',
      ),
    ).toBe(false)
  })

  it('mantiene exportación institucional para PLU', () => {
    expect(canExport('plu_arg')).toBe(true)
    expect(canExportPluUsa('plu_arg')).toBe(false)
    expect(canExportPluUsa('admin_maximal')).toBe(true)
  })

  it('devuelve etiquetas seguras y consistentes', () => {
    expect(getRoleLabel('admin_maximal')).toBe('Super Admin')
    expect(getRoleLabel('admin_plu_arg')).toBe('Administrador')
    expect(getRoleLabel('plu_arg')).toBe('PLU')
    expect(getRoleLabel('unknown')).toBe('Sin rol')
  })

  it('usa la matriz de sesión por encima del rol base', () => {
    const plu = {
      role: 'operador_plu_arg',
      roleKey: 'plu_arg',
      permissions: ['admin.events.read', 'admin.results.read'],
    }

    expect(hasPermission(plu, 'admin.events.read')).toBe(true)
    expect(hasPermission(plu, 'admin.events.write')).toBe(false)
    expect(canEditOperationalData(plu)).toBe(false)
    expect(getAllowedAdminSections(plu)).toEqual(['events', 'results'])
  })

  describe('organizador (rol por evento)', () => {
    const organizer = {
      roleKey: 'organizador_evento',
      eventScoped: true,
      eventAccess: [],
      permissions: [
        'admin.events.read',
        'admin.events.write',
        'admin.registrations.read',
        'admin.payments.read',
        'admin.payments.approve',
        'admin.event_team.write',
      ],
    }

    it('solo ve la sección Eventos, aunque sus permisos abrirían Personas, Pagos y Finanzas', () => {
      expect(getAllowedAdminSections(organizer)).toEqual(['events'])
      expect(canViewAdmin(organizer)).toBe(true)
    })

    it('lo reconoce por el flag de la sesión o, de respaldo, por la clave del rol', () => {
      expect(isEventScopedSession({ eventScoped: true })).toBe(true)
      expect(isEventScopedSession({ roleKey: 'organizador_evento' })).toBe(true)
      expect(isEventScopedSession({ roleKey: 'plu_arg' })).toBe(false)
      expect(isEventScopedSession(null)).toBe(false)
    })

    it('no cae en la pantalla de puerta, que es de Seguridad', () => {
      expect(isCheckinOnly(organizer)).toBe(false)
      expect(
        isCheckinOnly({
          roleKey: 'seguridad_plu_arg',
          permissions: ['admin.events.read', 'admin.checkin.execute'],
        }),
      ).toBe(true)
    })

    it('el coordinador de puerta no cae en el escáner y habilita entradas sin abrir Finanzas', () => {
      const coordinator = {
        roleKey: 'coordinador_seguridad',
        eventScoped: true,
        permissions: getDefaultPermissionsForRole('coordinador_seguridad'),
      }
      expect(coordinator.permissions).toEqual([
        'admin.events.read',
        'admin.checkin.execute',
        'admin.checkin.audit',
        'admin.event_team.write',
        'admin.checkin.override',
        'admin.tickets.enable',
      ])
      // 12/12, decisión del usuario: todo Seguridad aprueba QRs, también al
      // escanear (migración 20280126120000). Cobros sigue cerrado: la sección
      // de abajo sigue siendo sólo Eventos.
      expect(canEnableTicketOrders(coordinator)).toBe(true)
      // Excepción del 12/12: la venta en puerta (con su comprobante) sí.
      expect(canSellAtDoor(coordinator)).toBe(true)
      expect(getAllowedAdminSections(coordinator)).toEqual(['events'])
      expect(isCheckinOnly(coordinator)).toBe(false)
      expect(
        canAccessSecurityEvent(
          {
            ...coordinator,
            eventAccess: [{ eventId: 'evt-pitbull', eventSlug: 'pitbull-classic-2026' }],
          },
          'pitbull-classic-2026',
        ),
      ).toBe(true)
      expect(
        canAccessSecurityEvent(
          {
            ...coordinator,
            eventAccess: [{ eventId: 'evt-pitbull', eventSlug: 'pitbull-classic-2026' }],
          },
          'otro-evento',
        ),
      ).toBe(false)
      expect(canAccessSecurityEvent(coordinator, 'pitbull-classic-2026')).toBe(false)
      expect(canManageEventTeam(coordinator)).toBe(true)
      expect(canManageUsers(coordinator)).toBe(false)
      expect(canApproveManualPayments(coordinator)).toBe(false)
      expect(canOverrideCheckIn(coordinator)).toBe(true)
      expect(canSetTicketAccessWindow(coordinator)).toBe(true)
      expect(
        canSetTicketAccessWindow({
          permissions: ['admin.checkin.override'],
        }),
      ).toBe(false)
      expect(hasPermission(coordinator, 'admin.events.write')).toBe(false)
      expect(
        isCheckinOnly({
          roleKey: 'seguridad_plu_arg',
          permissions: getDefaultPermissionsForRole('seguridad_plu_arg'),
        }),
      ).toBe(true)
      expect(
        canManageEventTeam({
          roleKey: 'seguridad_plu_arg',
          permissions: getDefaultPermissionsForRole('seguridad_plu_arg'),
        }),
      ).toBe(false)
    })

    it('el Super Admin y los demás roles no cambian', () => {
      expect(getAllowedAdminSections({ roleKey: 'admin_maximal' })).toContain('payments')
      expect(getAllowedAdminSections({ roleKey: 'admin_maximal' })).toContain('users')
    })
  })
})

describe('canSellAtDoor', () => {
  it('abre la venta en puerta a quien opera la puerta y a Finanzas, no a un lector', () => {
    expect(canSellAtDoor({ permissions: ['admin.checkin.execute'] })).toBe(true)
    expect(canSellAtDoor({ permissions: ['admin.tickets.enable'] })).toBe(true)
    expect(canSellAtDoor({ permissions: ['admin.payments.approve'] })).toBe(true)
    expect(canSellAtDoor({ permissions: ['admin.events.read', 'admin.exports.admin'] })).toBe(false)
    expect(canSellAtDoor(null)).toBe(false)
  })
})
