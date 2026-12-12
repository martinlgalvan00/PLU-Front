/**
 * Ajustes de la cámara del puesto que se piden con `applyConstraints`:
 * linterna, enfoque continuo y zoom.
 *
 * `applyConstraints` reemplaza lo pedido antes: si el botón de la linterna
 * pide sólo `{ torch }`, el zoom (y en algunos Android el enfoque continuo)
 * vuelve al valor de fábrica. Por eso cada cambio manda los tres juntos, cada
 * uno en su propio conjunto `advanced` (un conjunto que la cámara no puede
 * cumplir se saltea sin tirar error y no arrastra a los otros).
 */

/**
 * Si la cámara no abrió en sus tres intentos (otra app la tenía, el sistema la
 * negó un momento), el puesto pasa al código y la vuelve a probar sola cada
 * tanto: la puerta no depende de que alguien toque «Reintentar».
 */
export const CAMERA_AUTO_RETRY_MS = 5000

/**
 * Visor congelado: el track sigue vivo pero no llegan cuadros (Android con la
 * pantalla atenuada, iOS después de una notificación). Pasado este tiempo sin
 * que avance el video, se vuelve a abrir la cámara.
 */
export const CAMERA_STALL_MS = 4000

/** Zoom de la puerta: el QR se ve el doble y el teléfono se puede alejar. */
export const DOOR_ZOOM_LEVEL = 2

const ZOOM_PREF_KEY = 'plu.door.zoom'

/**
 * Rango de zoom útil del track, o null si la cámara no ofrece al menos un
 * 1,25× real (sin zoom no hay botón).
 *
 * Por qué importa: muchas traseras no enfocan a menos de 15–20 cm. Quien
 * escanea acerca el teléfono para que el QR "se vea grande" y queda borroso.
 * Con 2× el QR ocupa el recuadro a 30 cm, donde la cámara sí enfoca.
 *
 * @param {MediaTrackCapabilities | undefined | null} capabilities
 * @returns {{ min: number, target: number } | null}
 */
export function doorZoomRange(capabilities) {
  const zoom = capabilities?.zoom
  if (!zoom || typeof zoom.max !== 'number' || !Number.isFinite(zoom.max)) return null
  const min = typeof zoom.min === 'number' && Number.isFinite(zoom.min) ? zoom.min : 1
  let target = Math.min(DOOR_ZOOM_LEVEL, zoom.max)
  // Algunas cámaras sólo aceptan pasos fijos (0,1 o 0,5): un valor fuera del
  // paso se rechaza y el conjunto entero se descarta.
  if (typeof zoom.step === 'number' && zoom.step > 0) {
    target = min + Math.floor((target - min) / zoom.step + 1e-9) * zoom.step
    target = Math.round(target * 1000) / 1000
  }
  if (target < min * 1.25) return null
  return { min, target }
}

/** La cámara ofrece enfoque continuo (Android; Safari no lo declara). */
export function supportsContinuousFocus(capabilities) {
  return Boolean(capabilities?.focusMode?.includes?.('continuous'))
}

/**
 * Conjuntos `advanced` para `applyConstraints` con todo lo que la puerta
 * tiene pedido: lo que no se pasa (undefined) no se pide.
 *
 * @param {{ torch?: boolean, focusContinuous?: boolean, zoom?: number }} wanted
 * @returns {MediaTrackConstraintSet[]}
 */
export function doorCameraConstraints({ torch, focusContinuous = false, zoom } = {}) {
  const sets = []
  if (typeof torch === 'boolean') sets.push({ torch })
  if (focusContinuous) sets.push({ focusMode: 'continuous' })
  if (typeof zoom === 'number' && Number.isFinite(zoom)) sets.push({ zoom })
  return sets
}

/** El zoom elegido se recuerda en el equipo: el puesto lo usa toda la jornada. */
export function readDoorZoomPref() {
  try {
    return window.localStorage.getItem(ZOOM_PREF_KEY) === '1'
  } catch {
    return false
  }
}

export function writeDoorZoomPref(on) {
  try {
    window.localStorage.setItem(ZOOM_PREF_KEY, on ? '1' : '0')
  } catch {
    // Navegación privada sin almacenamiento: vale para esta sesión.
  }
}
