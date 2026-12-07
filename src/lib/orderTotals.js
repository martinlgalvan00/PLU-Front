import { money } from './format.js'

export const OPEN_STATUSES = ['pendiente', 'validacion_manual', 'creado']

/** `{ ARS: 1000, USD: 20 }` → "$ 1.000 · US$ 20", pesos primero. */
export function formatAmounts(amounts = {}, locale) {
  return Object.entries(amounts)
    .filter(([, value]) => value > 0)
    .sort(([a], [b]) => (a === 'ARS' ? -1 : b === 'ARS' ? 1 : a.localeCompare(b)))
    .map(([currency, value]) => money(value, locale, currency))
    .join(' · ')
}

export function sumStatusAmounts(byStatus = {}, statuses) {
  const result = {}
  for (const status of statuses) {
    for (const [currency, value] of Object.entries(byStatus[status]?.amounts ?? {})) {
      result[currency] = (result[currency] ?? 0) + value
    }
  }
  return result
}
