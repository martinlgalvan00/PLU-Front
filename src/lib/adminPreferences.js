/**
 * Preferencias del panel que elige cada persona y quedan en este navegador:
 * la densidad de las tablas y las secciones fijadas arriba de la barra
 * lateral. El modo de la barra (completa, solo íconos, oculta) ya vive en
 * AdminShell con su propia clave y no se mueve.
 *
 * Son preferencias de vista: no tocan permisos ni datos. Una sección fijada
 * que la persona ya no puede ver simplemente no aparece (AdminShell filtra
 * contra las secciones permitidas antes de dibujar).
 */

// 'auto' respeta lo que decidió cada pantalla (la mayoría de las tablas del
// panel ya nacen compactas); 'compact' y 'comfortable' lo pisan en todas.
export const ADMIN_DENSITIES = ['auto', 'compact', 'comfortable']
export const MAX_PINNED_SECTIONS = 5

const DENSITY_KEY = 'plu-admin-density'
const PINNED_KEY = 'plu-admin-pinned-sections'

export function readPreference(key) {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writePreference(key, value) {
  try {
    if (value == null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
  } catch {
    // Modo privado o almacenamiento lleno: la preferencia dura la sesión.
  }
}

export function readAdminDensity() {
  const stored = readPreference(DENSITY_KEY)
  return ADMIN_DENSITIES.includes(stored) ? stored : 'auto'
}

export function writeAdminDensity(density) {
  writePreference(
    DENSITY_KEY,
    density !== 'auto' && ADMIN_DENSITIES.includes(density) ? density : null,
  )
}

export function readPinnedSections() {
  const stored = readPreference(PINNED_KEY)
  if (!stored) return []
  try {
    const parsed = JSON.parse(stored)
    if (!Array.isArray(parsed)) return []
    return [...new Set(parsed.filter((key) => typeof key === 'string' && key))].slice(
      0,
      MAX_PINNED_SECTIONS,
    )
  } catch {
    return []
  }
}

export function writePinnedSections(keys) {
  const clean = [...new Set(keys)].slice(0, MAX_PINNED_SECTIONS)
  writePreference(PINNED_KEY, clean.length ? JSON.stringify(clean) : null)
}

/** Agrega o saca una sección; respeta el tope y devuelve la lista nueva. */
export function togglePinnedSection(current, key) {
  if (current.includes(key)) return current.filter((item) => item !== key)
  if (current.length >= MAX_PINNED_SECTIONS) return current
  return [...current, key]
}

export function resetAdminPreferences() {
  writePreference(DENSITY_KEY, null)
  writePreference(PINNED_KEY, null)
}
