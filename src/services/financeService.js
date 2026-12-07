import { apiDelete, apiGet, apiPatch, apiPost } from '../lib/api.js'

/**
 * Libro del período. Con `compare: true` el servidor suma `previous`: los
 * totales del período anterior del mismo largo.
 */
export function fetchFinanceReport({ from, to, query, compare = false } = {}) {
  const params = new URLSearchParams()
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  if (query) params.set('query', query)
  if (compare) params.set('compare', 'previous')
  return apiGet(`/api/finance?${params}`)
}

/** Rubros ya usados en asientos manuales (de cualquier período), por uso. */
export async function fetchFinanceCategories() {
  const { categories } = await apiGet('/api/finance/categories')
  return Array.isArray(categories) ? categories : []
}

/** Cierre de un evento: participación, cobros, egresos y resultado. */
export function fetchEventClosing(eventId) {
  return apiGet(`/api/finance/events/${eventId}/closing`)
}

/** Asientos manuales: `expense` (egreso) o `income` (ingreso sin orden de pago). */
function entryPath(kind) {
  return kind === 'income' ? '/api/finance/incomes' : '/api/finance/expenses'
}

export function createEntry(kind, entry) {
  return apiPost(entryPath(kind), entry)
}

export function updateEntry(kind, id, entry) {
  return apiPatch(`${entryPath(kind)}/${id}`, entry)
}

export function deleteEntry(kind, id) {
  return apiDelete(`${entryPath(kind)}/${id}`)
}

/** Carga por lote (pegado desde Excel): `entries` lleva `kind` en cada fila. */
export function createEntries(entries) {
  return apiPost('/api/finance/entries/bulk', { entries })
}
