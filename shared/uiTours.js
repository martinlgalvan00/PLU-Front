/**
 * Recorridos del panel que se abren solos: una vez por cuenta, por rol y por
 * versión del contenido.
 *
 * - **Rol:** si a alguien le cambian el rol (organizador → administrador), ve
 *   el recorrido de nuevo, porque su panel cambió.
 * - **Versión:** subir `ADMIN_TOURS_VERSION` cuando cambian los pasos de forma
 *   relevante (secciones nuevas, flujos que se movieron). Cada cuenta lo ve una
 *   vez más; si no se sube, nadie vuelve a verlo.
 *
 * La marca vieja `admin_tour` (de antes de versionar) cuenta como vista la
 * versión 1 para cualquier rol: no se le vuelve a mostrar a quien ya lo vio.
 *
 * Lo usan el cliente (`AdminTourProvider`) y el servidor (`/api/ui-flags`, que
 * solo acepta la marca del rol de la sesión y de la versión vigente).
 */
export const ADMIN_TOURS_VERSION = 1

export const LEGACY_ADMIN_TOUR_FLAG = 'admin_tour'

const ROLE_KEY = /^[a-z0-9_]{1,40}$/
const ADMIN_TOUR_FLAG = /^tour:admin\.([a-z0-9_]{1,40})@([0-9]{1,3})$/

/** Marca del recorrido para un rol, o `null` si el rol no es una clave válida. */
export function adminTourFlag(roleKey, version = ADMIN_TOURS_VERSION) {
  return typeof roleKey === 'string' && ROLE_KEY.test(roleKey) ? `tour:admin.${roleKey}@${version}` : null
}

/** `{ roleKey, version }` de una marca de recorrido, o `null` si no lo es. */
export function parseAdminTourFlag(flag) {
  const match = typeof flag === 'string' ? flag.match(ADMIN_TOUR_FLAG) : null
  return match ? { roleKey: match[1], version: Number(match[2]) } : null
}

/** Marcas que, si la cuenta ya tiene alguna, cuentan como recorrido visto. */
export function adminTourSeenFlags(roleKey, version = ADMIN_TOURS_VERSION) {
  const flag = adminTourFlag(roleKey, version)
  const legacy = version === 1 ? [LEGACY_ADMIN_TOUR_FLAG] : []
  return flag ? [flag, ...legacy] : [LEGACY_ADMIN_TOUR_FLAG]
}
