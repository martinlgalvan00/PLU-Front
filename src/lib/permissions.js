export const PERMISSION_CATALOG = [
  {
    key: 'admin.dashboard.read',
    module: 'dashboard',
    moduleLabel: 'Resumen',
    action: 'read',
    actionLabel: 'Ver',
    description: 'Ver indicadores y actividad reciente del panel.',
    sortOrder: 10,
  },
  {
    key: 'admin.dashboard.write',
    module: 'dashboard',
    moduleLabel: 'Resumen',
    action: 'write',
    actionLabel: 'Gestionar',
    description: 'Descartar y restaurar ítems de la cola de trabajo compartida.',
    sortOrder: 11,
  },
  {
    key: 'admin.athletes.read',
    module: 'athletes',
    moduleLabel: 'Atletas',
    action: 'read',
    actionLabel: 'Leer',
    description: 'Consultar el padrón y el detalle de atletas.',
    sortOrder: 20,
  },
  {
    key: 'admin.athletes.write',
    module: 'athletes',
    moduleLabel: 'Atletas',
    action: 'write',
    actionLabel: 'Escribir',
    description: 'Editar datos y credenciales de atletas.',
    sortOrder: 21,
  },
  {
    key: 'admin.athletes.delete',
    module: 'athletes',
    moduleLabel: 'Atletas',
    action: 'delete',
    actionLabel: 'Eliminar',
    description: 'Eliminar definitivamente atletas y sus datos operativos asociados.',
    sortOrder: 22,
  },
  {
    key: 'admin.memberships.read',
    module: 'memberships',
    moduleLabel: 'Afiliaciones',
    action: 'read',
    actionLabel: 'Leer',
    description: 'Consultar afiliaciones, vigencias y estados.',
    sortOrder: 30,
  },
  {
    key: 'admin.memberships.write',
    module: 'memberships',
    moduleLabel: 'Afiliaciones',
    action: 'write',
    actionLabel: 'Escribir',
    description: 'Gestionar afiliaciones y renovaciones.',
    sortOrder: 31,
  },
  {
    key: 'admin.memberships.delete',
    module: 'memberships',
    moduleLabel: 'Afiliaciones',
    action: 'delete',
    actionLabel: 'Eliminar',
    description: 'Eliminar definitivamente una afiliación y sus dependencias operativas.',
    sortOrder: 32,
  },
  {
    key: 'admin.events.read',
    module: 'events',
    moduleLabel: 'Eventos',
    action: 'read',
    actionLabel: 'Leer',
    description: 'Consultar eventos, capacidad y configuración.',
    sortOrder: 40,
  },
  {
    key: 'admin.events.write',
    module: 'events',
    moduleLabel: 'Eventos',
    action: 'write',
    actionLabel: 'Escribir',
    description: 'Crear y modificar eventos.',
    sortOrder: 41,
  },
  {
    key: 'admin.events.delete',
    module: 'events',
    moduleLabel: 'Eventos',
    action: 'delete',
    actionLabel: 'Eliminar',
    description: 'Eliminar definitivamente eventos y su operación asociada.',
    sortOrder: 42,
  },
  {
    key: 'admin.registrations.read',
    module: 'registrations',
    moduleLabel: 'Inscripciones',
    action: 'read',
    actionLabel: 'Leer',
    description: 'Consultar inscripciones y sus estados.',
    sortOrder: 50,
  },
  {
    key: 'admin.registrations.write',
    module: 'registrations',
    moduleLabel: 'Inscripciones',
    action: 'write',
    actionLabel: 'Escribir',
    description: 'Modificar el estado operativo de inscripciones.',
    sortOrder: 51,
  },
  {
    key: 'admin.registrations.delete',
    module: 'registrations',
    moduleLabel: 'Inscripciones',
    action: 'delete',
    actionLabel: 'Eliminar',
    description: 'Eliminar definitivamente inscripciones y sus acreditaciones.',
    sortOrder: 52,
  },
  {
    key: 'admin.payments.read',
    module: 'payments',
    moduleLabel: 'Pagos',
    action: 'read',
    actionLabel: 'Leer',
    description: 'Consultar órdenes, conciliaciones y comprobantes.',
    sortOrder: 60,
  },
  {
    key: 'admin.payments.approve',
    module: 'payments',
    moduleLabel: 'Pagos',
    action: 'approve',
    actionLabel: 'Aprobar',
    description: 'Aprobar pagos manuales y reintentar operaciones.',
    sortOrder: 61,
  },
  {
    key: 'admin.pricing.read',
    module: 'pricing',
    moduleLabel: 'Tarifas',
    action: 'read',
    actionLabel: 'Leer',
    description: 'Consultar planes de afiliación y ofertas económicas.',
    sortOrder: 65,
  },
  {
    key: 'admin.pricing.write',
    module: 'pricing',
    moduleLabel: 'Tarifas',
    action: 'write',
    actionLabel: 'Gestionar',
    description: 'Publicar versiones de planes y ofertas económicas.',
    sortOrder: 66,
  },
  {
    key: 'admin.registration_access.read',
    module: 'registration_access',
    moduleLabel: 'Tandas de inscripción',
    action: 'read',
    actionLabel: 'Leer',
    description:
      'Consultar los códigos y ventanas de habilitación de afiliaciones e inscripciones.',
    sortOrder: 67,
  },
  {
    key: 'admin.registration_access.write',
    module: 'registration_access',
    moduleLabel: 'Tandas de inscripción',
    action: 'write',
    actionLabel: 'Gestionar',
    description: 'Abrir, cerrar y rotar códigos de habilitación por tanda.',
    sortOrder: 68,
  },
  {
    key: 'admin.shop.read',
    module: 'shop',
    moduleLabel: 'Shop',
    action: 'read',
    actionLabel: 'Leer',
    description: 'Consultar el catálogo, el stock y los pedidos.',
    sortOrder: 70,
  },
  {
    key: 'admin.shop.write',
    module: 'shop',
    moduleLabel: 'Shop',
    action: 'write',
    actionLabel: 'Escribir',
    description: 'Crear, editar y archivar productos; acreditar, entregar y cancelar pedidos; configurar el cobro.',
    sortOrder: 71,
  },
  {
    key: 'admin.results.read',
    module: 'results',
    moduleLabel: 'Resultados',
    action: 'read',
    actionLabel: 'Leer',
    description: 'Consultar resultados y planillas.',
    sortOrder: 80,
  },
  {
    key: 'admin.results.write',
    module: 'results',
    moduleLabel: 'Resultados',
    action: 'write',
    actionLabel: 'Escribir',
    description: 'Importar y publicar resultados.',
    sortOrder: 81,
  },
  {
    key: 'admin.exports.admin',
    module: 'exports',
    moduleLabel: 'Exportaciones',
    action: 'write',
    actionLabel: 'Operativas',
    description: 'Descargar exportaciones internas de PLU ARG.',
    sortOrder: 90,
  },
  {
    key: 'admin.exports.plu_usa',
    module: 'exports',
    moduleLabel: 'Exportaciones',
    action: 'read',
    actionLabel: 'PLU USA',
    description: 'Descargar el consolidado autorizado para PLU USA.',
    sortOrder: 91,
  },
  {
    key: 'admin.staff_applications.read',
    module: 'staff_applications',
    moduleLabel: 'Postulaciones de staff',
    action: 'read',
    actionLabel: 'Leer',
    description: 'Consultar postulaciones al Cuerpo de Staff y su documentación.',
    sortOrder: 95,
  },
  {
    key: 'admin.staff_applications.approve',
    module: 'staff_applications',
    moduleLabel: 'Postulaciones de staff',
    action: 'approve',
    actionLabel: 'Aprobar',
    description: 'Aprobar o rechazar postulaciones al Cuerpo de Staff.',
    sortOrder: 96,
  },
  {
    key: 'admin.checkin.execute',
    module: 'checkin',
    moduleLabel: 'Check-in',
    action: 'execute',
    actionLabel: 'Operar',
    description: 'Escanear credenciales y registrar ingresos.',
    sortOrder: 100,
  },
  {
    // No es `admin.payments.approve`: habilitar una entrada no abre
    // afiliaciones, inscripciones, tienda ni el libro de caja.
    key: 'admin.tickets.enable',
    module: 'checkin',
    moduleLabel: 'Check-in',
    action: 'approve',
    actionLabel: 'Habilitar entradas',
    description: 'Aprobar o rechazar una orden de entradas pendiente del evento asignado.',
    sortOrder: 101,
  },
  {
    // Excepción de este ingreso. Dejar una vigencia que siga abriendo pide
    // además `admin.event_team.write` (coordinador) o `admin.events.write`.
    key: 'admin.checkin.override',
    module: 'checkin',
    moduleLabel: 'Check-in',
    action: 'override',
    actionLabel: 'Excepción de ingreso',
    description: 'Forzar el ingreso de una entrada ya paga fuera de vigencia o de zona.',
    sortOrder: 102,
  },
  {
    key: 'admin.checkin.audit',
    module: 'checkin',
    moduleLabel: 'Check-in',
    action: 'audit',
    actionLabel: 'Consultar escaneos',
    description: 'Ver el seguimiento de escaneos en los eventos autorizados.',
    sortOrder: 103,
  },
  {
    key: 'admin.users.read',
    module: 'users',
    moduleLabel: 'Usuarios',
    action: 'read',
    actionLabel: 'Leer',
    description: 'Consultar cuentas del panel.',
    sortOrder: 110,
  },
  {
    key: 'admin.users.write',
    module: 'users',
    moduleLabel: 'Usuarios',
    action: 'write',
    actionLabel: 'Gestionar',
    description: 'Crear cuentas y asignar roles permitidos.',
    sortOrder: 111,
  },
  {
    key: 'admin.users.delete',
    module: 'users',
    moduleLabel: 'Usuarios',
    action: 'delete',
    actionLabel: 'Eliminar',
    description: 'Eliminar cuentas de staff administrables.',
    sortOrder: 112,
  },
  {
    key: 'admin.roles.read',
    module: 'roles',
    moduleLabel: 'Roles y permisos',
    action: 'read',
    actionLabel: 'Leer',
    description: 'Consultar roles y su matriz de permisos.',
    sortOrder: 120,
  },
  {
    key: 'admin.roles.write',
    module: 'roles',
    moduleLabel: 'Roles y permisos',
    action: 'write',
    actionLabel: 'Gestionar',
    description: 'Crear roles y modificar sus permisos.',
    sortOrder: 121,
  },
  {
    key: 'admin.audit.read',
    module: 'audit',
    moduleLabel: 'Auditoría',
    action: 'read',
    actionLabel: 'Leer',
    description: 'Consultar cambios sensibles del sistema.',
    sortOrder: 130,
  },
  {
    key: 'admin.analytics.read',
    module: 'analytics',
    moduleLabel: 'Analítica',
    action: 'read',
    actionLabel: 'Leer',
    description: 'Consultar tráfico, recorridos y mapa de calor del sitio.',
    sortOrder: 131,
  },
  {
    // Separado de `read` a propósito: el informe agregado no identifica a
    // nadie, pero el recorrido de una persona sí. Quien puede ver métricas de
    // producto no necesariamente puede abrir la navegación de un atleta con
    // nombre y apellido, y cada consulta queda registrada en la auditoría.
    key: 'admin.analytics.identity',
    module: 'analytics',
    moduleLabel: 'Analítica',
    action: 'identity',
    actionLabel: 'Ver recorrido identificado',
    description: 'Abrir el recorrido de navegación de un atleta puntual.',
    sortOrder: 132,
  },
  {
    // Distinto de `admin.users.write` a propósito: ese está reservado a Super
    // Admin y Administrador y permite crear cualquier cuenta. Este solo habilita
    // el equipo de puerta DENTRO de un evento asignado (el servidor lo limita).
    key: 'admin.event_team.write',
    // Módulo propio: dentro de `events` haría que los roles actuales (que leen y
    // escriben Eventos) figuraran con acceso parcial a ese módulo.
    module: 'event_team',
    moduleLabel: 'Equipo de puerta del evento',
    action: 'write',
    actionLabel: 'Gestionar',
    description: 'Crear y asignar cuentas de seguridad dentro de un evento asignado.',
    sortOrder: 133,
  },
]

export const PERMISSION_KEYS = Object.freeze(PERMISSION_CATALOG.map(({ key }) => key))

export const ROLE_HIERARCHY = Object.freeze([
  'admin_maximal',
  'admin_plu_arg',
  'plu_arg',
  'seguridad_plu_arg',
])

export const CONFIGURABLE_ROLE_KEYS = Object.freeze(['plu_arg', 'seguridad_plu_arg'])

/**
 * Alcance de un AccessRole. Fuente de verdad en DB (`AccessRole.scope`); el
 * fallback por clave cubre bases sin migrar y sujetos que solo traen `roleKey`.
 */
export const ACCESS_ROLE_SCOPE = Object.freeze({
  global: 'global',
  event: 'event',
})

/** Claves de roles por evento — respaldo si la sesión todavía no trae `scope`. */
export const EVENT_SCOPED_ROLE_KEYS = Object.freeze([
  'organizador_evento',
  'coordinador_seguridad',
])

/**
 * Resuelve el alcance de un rol/sesión: mira `scope` del AccessRole y, si no
 * hay, la clave conocida. No infiere por permisos: una cuenta por evento sin
 * grants sigue siendo por evento.
 */
export function resolveAccessRoleScope(subject) {
  if (subject && typeof subject === 'object') {
    const direct = subject.scope ?? subject.accessRole?.scope ?? null
    if (direct === ACCESS_ROLE_SCOPE.event || direct === ACCESS_ROLE_SCOPE.global) {
      return direct
    }
  }

  const key =
    typeof subject === 'string'
      ? subject
      : (subject?.roleKey ?? subject?.key ?? subject?.accessRole?.key ?? null)

  return EVENT_SCOPED_ROLE_KEYS.includes(key) ? ACCESS_ROLE_SCOPE.event : ACCESS_ROLE_SCOPE.global
}

export function isEventScopedRole(subject) {
  return resolveAccessRoleScope(subject) === ACCESS_ROLE_SCOPE.event
}

/**
 * Permisos que no se delegan a roles operativos: sólo Super Admin y
 * Administrador los tienen. El servidor rechaza cualquier matriz que los
 * incluya (`assertMutablePermissionSet`) y la UI los muestra bloqueados; las
 * dos capas leen esta misma lista para que no se desalineen.
 */
export const RESERVED_PERMISSION_KEYS = Object.freeze([
  'admin.users.write',
  'admin.roles.write',
  'admin.pricing.write',
  'admin.registration_access.write',
])

/**
 * Borrado definitivo (cascada de datos, sin vuelta atrás): reservado a Super
 * Admin. Administrador tiene "acceso total" para todo lo demás, pero no esto.
 */
const SUPER_ADMIN_ONLY_PERMISSIONS = Object.freeze([
  'admin.athletes.delete',
  'admin.memberships.delete',
  'admin.events.delete',
  'admin.registrations.delete',
  'admin.users.delete',
])

export const DEFAULT_ROLE_PERMISSIONS = Object.freeze({
  admin_maximal: PERMISSION_KEYS,
  admin_plu_arg: Object.freeze(
    PERMISSION_KEYS.filter((key) => !SUPER_ADMIN_ONLY_PERMISSIONS.includes(key)),
  ),
  plu_arg: [
    'admin.dashboard.read',
    'admin.athletes.read',
    'admin.memberships.read',
    'admin.events.read',
    'admin.registrations.read',
    'admin.results.read',
    'admin.exports.admin',
    'admin.staff_applications.read',
  ],
  seguridad_plu_arg: [
    'admin.events.read',
    'admin.checkin.execute',
    'admin.tickets.enable',
    'admin.checkin.override',
  ],
  // Rol "por evento": estos permisos valen SOLO sobre los eventos asignados a la
  // cuenta. El servidor le niega cualquier ruta que no filtre por evento (ver
  // `requireAuth` y `eventScope`). No hay `admin.users.*`, `admin.pricing.*`,
  // `admin.events.delete` ni nada global.
  organizador_evento: [
    'admin.events.read',
    'admin.events.write',
    'admin.registrations.read',
    'admin.payments.read',
    'admin.payments.approve',
    'admin.event_team.write',
  ],
  // Puerta de los eventos asignados: equipo, zonas, lista, escaneo, seguimiento
  // de escaneos, forzar un ingreso pago y habilitar entradas (12/12, decisión
  // del usuario: todo Seguridad aprueba QRs, como el puesto). Sin Finanzas: ni
  // Cobros, ni cobros de atletas, inscripciones ni edición del evento.
  coordinador_seguridad: [
    'admin.events.read',
    'admin.checkin.execute',
    'admin.checkin.audit',
    'admin.event_team.write',
    'admin.checkin.override',
    'admin.tickets.enable',
  ],
})

export const ACCESS_ROLE_TEMPLATES = Object.freeze([
  {
    key: 'admin_maximal',
    name: 'Super Admin',
    description: 'Control total del panel, roles y permisos.',
    baseRole: 'admin_maximal',
    scope: ACCESS_ROLE_SCOPE.global,
    isSystem: true,
    isProtected: true,
    assignableByAdmin: false,
    hierarchyLevel: 1,
  },
  {
    key: 'admin_plu_arg',
    name: 'Administrador',
    description: 'Acceso total y supervisión de permisos para PLU y Seguridad.',
    baseRole: 'admin_plu_arg',
    scope: ACCESS_ROLE_SCOPE.global,
    isSystem: true,
    isProtected: true,
    assignableByAdmin: false,
    hierarchyLevel: 2,
  },
  {
    key: 'plu_arg',
    name: 'PLU',
    description: 'Representación operativa de la federación con permisos configurables.',
    baseRole: 'operador_plu_arg',
    scope: ACCESS_ROLE_SCOPE.global,
    isSystem: true,
    isProtected: false,
    assignableByAdmin: true,
    hierarchyLevel: 3,
  },
  {
    key: 'seguridad_plu_arg',
    name: 'Seguridad',
    description: 'Control de acceso y check-in con alcance configurable.',
    baseRole: 'seguridad_plu_arg',
    scope: ACCESS_ROLE_SCOPE.global,
    isSystem: true,
    isProtected: false,
    assignableByAdmin: true,
    hierarchyLevel: 4,
  },
  {
    key: 'organizador_evento',
    name: 'Organizador',
    description: 'Gestiona solo los eventos que se le asignan: ventas, cobros y equipo de puerta.',
    baseRole: 'operador_plu_arg',
    scope: ACCESS_ROLE_SCOPE.event,
    isSystem: true,
    isProtected: false,
    assignableByAdmin: true,
    // Como cualquier rol fuera de la jerarquía fija: nivel operativo.
    hierarchyLevel: 3,
  },
  {
    key: 'coordinador_seguridad',
    name: 'Administrador de Seguridad',
    description:
      'Administra el equipo, los puestos y el seguimiento de escaneos de sus eventos.',
    baseRole: 'operador_plu_arg',
    scope: ACCESS_ROLE_SCOPE.event,
    isSystem: true,
    isProtected: false,
    assignableByAdmin: true,
    hierarchyLevel: 3,
  },
])

export const ADMIN_SECTION_PERMISSIONS = Object.freeze({
  dashboard: ['admin.dashboard.read'],
  // "Personas" es el ítem de menú único para Atletas/Afiliaciones/
  // Inscripciones: visible si el rol puede leer al menos una de las tres
  // (cada pestaña interna sigue gateada por su propio permiso específico,
  // ver `handleSectionChange`/`PeopleSection` en AdminPage).
  people: ['admin.athletes.read', 'admin.memberships.read', 'admin.registrations.read'],
  athletes: ['admin.athletes.read'],
  memberships: ['admin.memberships.read'],
  events: ['admin.events.read'],
  registrations: ['admin.registrations.read'],
  grid: ['admin.registrations.read'],
  checkin: ['admin.checkin.execute'],
  staff_applications: ['admin.staff_applications.read'],
  results: ['admin.results.read'],
  shop: ['admin.shop.read'],
  payments: ['admin.payments.read'],
  // Finanzas reutiliza la lectura/aprobación de pagos: los ingresos salen del
  // ledger canónico y sólo quien puede validar pagos puede registrar egresos.
  finance: ['admin.payments.read'],
  pricing: ['admin.pricing.read'],
  'access-gates': ['admin.registration_access.read'],
  exports: ['admin.exports.admin', 'admin.exports.plu_usa'],
  users: ['admin.users.read'],
  roles: ['admin.roles.read'],
  audit: ['admin.audit.read'],
  analytics: ['admin.analytics.read'],
  // Estado del sistema: sólo lectura, con el permiso de auditoría (grupo Acceso).
  'system-status': ['admin.audit.read'],
  'plu-usa': ['admin.exports.plu_usa'],
})

function subjectPermissionKeys(subject) {
  if (Array.isArray(subject)) return subject
  if (subject && typeof subject === 'object' && Array.isArray(subject.permissions)) {
    return subject.permissions
  }

  const roleKey =
    typeof subject === 'string'
      ? subject
      : (subject?.roleKey ?? subject?.accessRole?.key ?? subject?.role)

  return DEFAULT_ROLE_PERMISSIONS[roleKey] ?? DEFAULT_ROLE_PERMISSIONS[subject?.role] ?? []
}

export function getAccessRoleKey(subject) {
  if (typeof subject === 'string') return subject
  return subject?.roleKey ?? subject?.accessRole?.key ?? subject?.key ?? subject?.role ?? null
}

export function getRoleHierarchyLevel(subject) {
  const roleKey = getAccessRoleKey(subject)
  const index = ROLE_HIERARCHY.indexOf(roleKey)
  // Los roles personalizados comparten el nivel operativo de PLU. No crean
  // escalones de autoridad nuevos: Super Admin y Administrador siguen siendo
  // los únicos niveles capaces de administrar matrices.
  return index === -1 ? 3 : index + 1
}

export function canManageRolePermissions(actor, targetRole) {
  const actorLevel = getRoleHierarchyLevel(actor)
  const targetKey = getAccessRoleKey(targetRole)
  const targetLevel = getRoleHierarchyLevel(targetRole)
  const targetIsProtected =
    targetRole?.isProtected === true || ['admin_maximal', 'admin_plu_arg'].includes(targetKey)
  const targetIsActive = targetRole?.active !== false

  return (
    actorLevel <= 2 &&
    targetIsActive &&
    Boolean(targetKey) &&
    !targetIsProtected &&
    actorLevel < targetLevel
  )
}

export function canManageRoleLifecycle(actor, targetRole) {
  const actorLevel = getRoleHierarchyLevel(actor)
  const targetKey = getAccessRoleKey(targetRole)
  const protectedRole =
    targetRole?.isProtected === true || ['admin_maximal', 'admin_plu_arg'].includes(targetKey)
  return (
    actorLevel <= 2 &&
    Boolean(targetKey) &&
    !protectedRole &&
    actorLevel < getRoleHierarchyLevel(targetRole)
  )
}

export function hasPermission(subject, permissionKey) {
  return subjectPermissionKeys(subject).includes(permissionKey)
}

export function hasAnyPermission(subject, permissionKeys) {
  return permissionKeys.some((permissionKey) => hasPermission(subject, permissionKey))
}

export function hasEventScopeAccess(subject, { eventId = null, eventSlug = null } = {}) {
  if (!hasPermission(subject, 'admin.checkin.execute')) return false
  if (!subject || typeof subject !== 'object') return false

  // Cuenta por evento: la lista de grants es la misma que usa el servidor.
  // Sin eventId/eventSlug en el usuario (el coordinador vive así) no se
  // interpreta como "cualquier evento".
  if (subject.eventScoped || isEventScopedRole(subject)) {
    const access = Array.isArray(subject.eventAccess) ? subject.eventAccess : []
    if (!eventId && !eventSlug) return false
    return access.some(
      (grant) =>
        (eventId ? grant.eventId === eventId : true) &&
        (eventSlug ? grant.eventSlug === eventSlug : true),
    )
  }

  const assignedEventId = subject.eventId ?? null
  const assignedEventSlug = subject.eventSlug ?? null

  if (!assignedEventId && !assignedEventSlug) return true
  if (assignedEventId && eventId) return assignedEventId === eventId
  if (assignedEventSlug && eventSlug) return assignedEventSlug === eventSlug
  return false
}

export function canAccessSecurityEvent(subject, eventSlug) {
  if (!eventSlug) return false
  return hasEventScopeAccess(subject, { eventSlug })
}

/**
 * ¿La sesión es de una cuenta por evento (organizador)? Mira el flag que manda el servidor
 * y, de respaldo, la clave del rol: una cuenta por evento SIN eventos asignados sigue
 * siéndolo.
 */
export function isEventScopedSession(subject) {
  return subject?.eventScoped === true || isEventScopedRole(subject)
}

export function getAllowedAdminSections(subject) {
  const sections = Object.entries(ADMIN_SECTION_PERMISSIONS)
    .filter(([, permissionKeys]) => hasAnyPermission(subject, permissionKeys))
    .map(([section]) => section)
  // El organizador solo trabaja en Eventos, sobre los suyos. Sus permisos (leer
  // inscripciones, ver pagos) abrirían Personas, Grilla, Pagos y Finanzas, que traen
  // datos de TODOS los eventos y el servidor le niega: se recorta acá, en la fuente.
  return isEventScopedSession(subject) ? sections.filter((section) => section === 'events') : sections
}

export function getDefaultPermissionsForRole(roleKey) {
  return [...(DEFAULT_ROLE_PERMISSIONS[roleKey] ?? [])]
}
