/**
 * Resumen de la cola de órdenes de entradas abiertas, para el encabezado de
 * Cobros.
 *
 * - `count`: órdenes abiertas (con o sin comprobante).
 * - `toValidate`: las que ya mandaron comprobante; son el trabajo de Finanzas.
 *   Igual criterio que `pendingWithProof` en `TicketOrdersSection`.
 * - `amount`/`currency`: importe de las órdenes por validar. Sólo suma una
 *   misma moneda: sumar pesos con dólares daría un número que no es de nadie,
 *   así que con monedas mezcladas queda en `null` y la pantalla muestra "—".
 *
 * @param {{ amount?: number|string|null, currency?: string|null, paymentProofPath?: string|null }[]|null|undefined} orders
 * @returns {{ count: number, toValidate: number, amount: number|null, currency: string|null }}
 */
export function summarizePendingTicketOrders(orders) {
  const list = Array.isArray(orders) ? orders : []
  const withProof = list.filter((order) => Boolean(order?.paymentProofPath))
  if (!withProof.length) {
    return { count: list.length, toValidate: 0, amount: 0, currency: null }
  }

  const currencies = new Set(withProof.map((order) => order.currency || 'ARS'))
  if (currencies.size > 1) {
    return { count: list.length, toValidate: withProof.length, amount: null, currency: null }
  }

  const [currency] = currencies
  const amount = withProof.reduce((sum, order) => {
    const value = Number(order.amount)
    return Number.isFinite(value) ? sum + value : sum
  }, 0)
  return { count: list.length, toValidate: withProof.length, amount, currency }
}
