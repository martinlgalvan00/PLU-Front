/** Evita que la cámara lea dos veces el mismo QR mientras sigue en el recuadro. */
export const SCAN_COOLDOWN_MS = 2200

/**
 * El operador en la puerta no puede perder el QR siguiente porque el anterior
 * todavía está en cooldown. La cámara sí tiene que ignorar el mismo código
 * un par de segundos; un Verificar a mano es intención explícita y pasa.
 *
 * `hold`: mientras el resultado del QR anterior sigue en pantalla, la cámara
 * no vuelve a leer ese mismo código aunque pase el cooldown. Un QR distinto sí
 * entra: es la persona siguiente.
 */
export function shouldAcceptScan({
  value,
  disabled = false,
  busy = false,
  source = 'camera',
  lastValue = '',
  lastAt = 0,
  now = Date.now(),
  cooldownMs = SCAN_COOLDOWN_MS,
  hold = false,
}) {
  if (!value || disabled || busy) return false
  if (source === 'manual') return true
  if (hold && lastValue === value) return false
  return lastValue !== value || now - lastAt >= cooldownMs
}

/**
 * ¿La cámara retiene el QR que sigue en el recuadro? En el puesto, mientras se
 * lo siga viendo y su resultado esté en pantalla. Salvo que el resultado pida
 * volver a leerlo (`rescanReady`: "no pudimos confirmar, escaneá el mismo
 * código"): ahí el mismo QR quieto se vuelve a leer al pasar el cooldown, sin
 * obligar a sacarlo y volver a ponerlo.
 */
export function scanHoldActive({
  holdRepeat = false,
  privateStation = false,
  rescanReady = false,
  now = Date.now(),
  lastAt = 0,
  cooldownMs = SCAN_COOLDOWN_MS,
}) {
  if (!holdRepeat || rescanReady) return false
  return !privateStation || now - lastAt < cooldownMs
}
