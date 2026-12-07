import { CHECKIN_SYNC } from '../lib/checkinSyncConfig.js'
import { withDoorDeadline } from './doorRetry.js'

/**
 * Resuelve un escaneo de puerta sin hacer esperar la fila a un request colgado.
 *
 * Con señal, el servidor gana si contesta dentro de `scanBudgetMs`. Si no,
 * se devuelve la foto local y `onNetwork` recibe el veredicto real cuando
 * llega: el servidor sigue siendo quien decide si el ingreso vale. `pending`
 * es ese mismo pedido, para que "Registrar" pueda esperarlo en vez de encolar.
 * Sin señal no se abre el request.
 *
 * La red tiene un tope (`networkCapMs`): un QR que no está en la lista local
 * no deja la cámara en pausa esperando un pedido colgado.
 */
export async function resolveDoorScan({
  online,
  budgetMs = CHECKIN_SYNC.scanBudgetMs,
  networkCapMs = CHECKIN_SYNC.doorRequestTimeoutMs,
  readLocal,
  readNetwork,
  onNetwork,
}) {
  if (!online) {
    const local = await Promise.resolve()
      .then(() => readLocal())
      .catch(() => null)
    return { source: 'local', local }
  }

  let timeoutId
  const budget = new Promise((resolve) => {
    timeoutId = setTimeout(() => resolve({ source: 'budget' }), budgetMs)
  })
  const networkTask = withDoorDeadline(
    Promise.resolve().then(() => readNetwork()),
    networkCapMs,
  ).then(
    (value) => ({ source: 'network', value }),
    (error) => ({ source: 'network-error', error }),
  )

  const first = await Promise.race([networkTask, budget])
  clearTimeout(timeoutId)

  if (first.source === 'network' || first.source === 'network-error') {
    return first
  }

  // Recién ahora se toca la foto: un escaneo que la red resolvió al toque
  // no abre IndexedDB.
  const local = await Promise.resolve()
    .then(() => readLocal())
    .catch(() => null)
  if (!local) return networkTask

  networkTask.then((result) => {
    onNetwork?.(result)
  })
  return { source: 'local', local, pending: networkTask }
}
