/**
 * La respuesta a "¿cómo está todo?" en una línea: el peor estado manda y se
 * listan los motivos. Se calcula de lo que ya trae el tablero, sin pedir nada.
 */
export function pulseVerdict(data) {
  if (!data) return null
  const totals = data.totals ?? {}
  const reasons = []
  if (totals.openIssues > 0) reasons.push({ key: 'openIssues', count: totals.openIssues, tone: 'danger' })
  if (totals.latePeople > 0) reasons.push({ key: 'late', count: totals.latePeople, tone: 'warning' })
  // Un área en turno con gente asignada y sin una sola respuesta: punto ciego.
  if (totals.silentAreas > 0) reasons.push({ key: 'silentAreas', count: totals.silentAreas, tone: 'warning' })
  // Solo mientras el pedido está fresco: después, quien no contestó ya cuenta
  // como atrasado (o se fue) y no se lo cuenta dos veces.
  const missing = data.lastRequest && data.lastRequest.open !== false ? (data.lastRequest.missing?.length ?? 0) : 0
  if (missing > 0) reasons.push({ key: 'missing', count: missing, tone: 'warning' })
  if (totals.clientErrorsLastHour > 0) {
    reasons.push({ key: 'errors', count: totals.clientErrorsLastHour, tone: 'warning' })
  }
  if (totals.offlinePeople > 0) reasons.push({ key: 'offline', count: totals.offlinePeople, tone: 'warning' })
  if (totals.pendingOffline > 0) reasons.push({ key: 'pending', count: totals.pendingOffline, tone: 'warning' })
  // Teléfonos con otra versión que la del servidor (respuestas de < 50 min).
  if (totals.outdatedPeople > 0) reasons.push({ key: 'releases', count: totals.outdatedPeople, tone: 'warning' })
  if (reasons.some((reason) => reason.tone === 'danger')) return { tone: 'danger', reasons }
  if (reasons.length) return { tone: 'warning', reasons }
  if (!totals.activePeople) return { tone: 'neutral', reasons }
  return { tone: 'ok', reasons }
}
