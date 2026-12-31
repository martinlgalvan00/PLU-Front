/**
 * shopOrdersSummary.js — PLU ARG
 *
 * Agregador puro de métricas y conteos para pedidos de la tienda.
 * Compartido entre `GET /api/shop/admin/orders` y `ShopOrdersPanel.jsx` para
 * garantizar consistencia exacta entre API y panel admin.
 */

export function summarizeShopOrders(orders = []) {
  const list = Array.isArray(orders) ? orders : []
  const counts = {
    all: list.length,
    pendiente: 0,
    aprobado: 0,
    cancelado: 0,
    vencido: 0,
    entregado: 0,
  }
  let pendingFulfillment = 0
  let collectedAmount = 0
  let pendingAmount = 0
  let needsRefund = 0

  for (const order of list) {
    const status = order?.status ?? ''
    if (status === 'pendiente') {
      counts.pendiente += 1
      pendingAmount += Number(order?.amount) || 0
    } else if (status === 'aprobado') {
      counts.aprobado += 1
      collectedAmount += Number(order?.amount) || 0
      if (order?.fulfilledAt) counts.entregado += 1
      else pendingFulfillment += 1
    } else if (status === 'cancelado') {
      counts.cancelado += 1
    } else if (status === 'vencido') {
      counts.vencido += 1
    }
    if (order?.needsRefund) needsRefund += 1
  }

  return {
    total: list.length,
    counts,
    pendingFulfillment,
    collectedAmount,
    pendingAmount,
    needsRefund,
  }
}

export function filterShopOrders(orders = [], { status = 'all', query = '' } = {}) {
  const list = Array.isArray(orders) ? orders : []
  const needle = String(query ?? '')
    .trim()
    .toLowerCase()

  return list.filter((order) => {
    if (status && status !== 'all' && order.status !== status) return false
    if (!needle) return true
    const haystack = [
      order.reference,
      order.buyerName,
      order.buyerEmail,
      order.buyerPhone,
      order.buyerNote,
      ...(order.items ?? []).map((item) => `${item.title ?? ''} ${item.sizeLabel ?? ''}`),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return haystack.includes(needle)
  })
}
