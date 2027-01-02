/**
 * Filtros compartibles en la URL (público y panel).
 * Conserva parámetros ajenos (pago, meet, sección, evento, ref, k, claim).
 * Un valor vacío borra la clave para no ensuciar el address.
 */

export function readAllowedParam(name, allowed, fallback, search = '') {
  const value = new URLSearchParams(search).get(name)?.trim() ?? ''
  return allowed.includes(value) ? value : fallback
}

export function readTextParam(name, search = '', { maxLength = 80 } = {}) {
  const value = new URLSearchParams(search).get(name) ?? ''
  return value.slice(0, maxLength)
}

/**
 * @param {Record<string, string | null | undefined>} patch
 * @param {{ replace?: boolean, pathname?: string }} [options]
 */
export function writeSearchParams(patch, { replace = true, pathname } = {}) {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  if (pathname) url.pathname = pathname
  for (const [key, value] of Object.entries(patch)) {
    const next = value == null ? '' : String(value).trim()
    if (!next) url.searchParams.delete(key)
    else url.searchParams.set(key, next)
  }
  const target = `${url.pathname}${url.search}${url.hash}`
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`
  if (target === current) return
  window.history[replace ? 'replaceState' : 'pushState'](window.history.state, '', target)
}

export const EVENT_FILTERS = Object.freeze(['all', 'open', 'soon', 'done'])
export const RESULTS_FILTERS = Object.freeze(['all', 'published', 'pending'])
export const RESULTS_SORTS = Object.freeze(['recent', 'oldest', 'name'])
export const RECORDS_VIEWS = Object.freeze(['current', 'history'])
export const RECORDS_LIFTS = Object.freeze(['all', 'squat', 'bench', 'deadlift', 'total'])
export const RECORDS_SEX = Object.freeze(['all', 'men', 'women'])

export function omitDefault(value, fallback = 'all') {
  return !value || value === fallback ? '' : value
}
