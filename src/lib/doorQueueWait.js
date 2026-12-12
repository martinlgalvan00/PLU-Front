// Una foto de transferencia es alguien parado en la puerta esperando: pasado
// este rato sin revisar, el botón se pone ámbar y dice hace cuánto.
export const PROOF_STALE_MS = 10 * 60_000

/**
 * Minutos que lleva esperando la foto más vieja sin revisar, o null si
 * ninguna pasó el umbral. Solo las fotos: el efectivo y la transferencia sin
 * foto esperan a que la persona llegue a la puerta, no al guardia.
 */
export function staleProofMinutes(orders, now = Date.now()) {
  let oldest = Infinity
  for (const order of orders ?? []) {
    if (order?.kind !== 'proof') continue
    const at = Date.parse(order.proofUploadedAt ?? order.createdAt ?? '')
    if (Number.isFinite(at) && at < oldest) oldest = at
  }
  const waited = now - oldest
  return Number.isFinite(waited) && waited >= PROOF_STALE_MS ? Math.floor(waited / 60_000) : null
}

/** "12 min", "1 h 5 min", "5 h": corto, para que entre en el botón. */
export function waitLabel(minutes) {
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} h ${rest} min` : `${hours} h`
}
