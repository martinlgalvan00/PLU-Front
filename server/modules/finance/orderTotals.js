/**
 * Totales de una bandeja de órdenes (Cobros, Entradas) sobre el filtro entero:
 * cuántas y cuánta plata, por estado y por moneda. Las filas son
 * `{ status, amount, currency }`; nunca se suman monedas distintas.
 */
export function summarizeOrderTotals(rows = []) {
  const totals = { count: 0, amounts: {}, byStatus: {} }
  for (const row of rows) {
    const currency = row.currency ?? 'ARS'
    const amount = Number(row.amount) || 0
    totals.count += 1
    totals.amounts[currency] = (totals.amounts[currency] ?? 0) + amount
    const bucket = (totals.byStatus[row.status] ??= { count: 0, amounts: {} })
    bucket.count += 1
    bucket.amounts[currency] = (bucket.amounts[currency] ?? 0) + amount
  }
  return totals
}

/** Tope de una exportación: un año entero de órdenes entra holgado. */
export const ORDER_EXPORT_MAX = 20000
