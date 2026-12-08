/**
 * Prefijo de las lecturas del panel en `resourceCache`. Todo lo que se guarda
 * con este prefijo se borra al cambiar de sesión (useAppData → setSession).
 */
export const ADMIN_RESOURCE_PREFIX = 'admin:'

/** Clave de caché del panel: `adminResourceKey('analytics', 30)` → 'admin:analytics:30'. */
export function adminResourceKey(...parts) {
  return `${ADMIN_RESOURCE_PREFIX}${parts.join(':')}`
}
