/**
 * Qué parte del cuadro de la cámara mira jsQR en cada pasada (el decoder de
 * respaldo, cuando el navegador no tiene BarcodeDetector: Safari / iPhone).
 *
 * Un ciclo de cuatro pasadas, una por cuadro de cámara:
 * 0. el cuadro entero, lado largo a 480 px: el QR cercano, que llena la pantalla;
 * 1. el centro, 360 px sin reducir: el QR lejano, a un brazo de distancia
 *    (reducido quedaba en ~100 px y no se encontraba). El visor guía a centrarlo;
 * 2. el cuadro entero a 640 px: el QR a media distancia;
 * 3. el centro de 720 px reducido a 480: el QR mediano, con el ruido de la
 *    cámara ya promediado.
 *
 * Por qué así (banco del puesto, 10/12/2026: QR de credencial PT1 de 185
 * caracteres en un cuadro de 1280x720, 8 tamaños de 110 a 560 px, 4 QR por
 * tamaño, 8 condiciones de puerta): el ciclo anterior (entero a 480 y centro
 * de 480 sin reducir) leía 119 de 256 y tardaba ~100 ms por ciclo; este lee
 * 138 y ~63 ms. La mayor diferencia, el QR inclinado 25° (de 7 a 19 de 32):
 * en la fila casi nadie lo muestra derecho. Con ruido de cámara, el centro de
 * 480 sin reducir no leía un QR de 300 px que el centro de 720 reducido sí.
 *
 * Las medidas van sobre el lado largo: el teléfono puede entregar el cuadro
 * vertical (720x1280) y el costo tiene que ser el mismo.
 *
 * @param {number} videoWidth
 * @param {number} videoHeight
 * @param {number} pass  número de pasada (0, 1, 2…)
 * @returns {{ sx: number, sy: number, sw: number, sh: number, dw: number, dh: number }}
 */
export function qrScanRegion(videoWidth, videoHeight, pass) {
  const step = ((pass % QR_SCAN_CYCLE) + QR_SCAN_CYCLE) % QR_SCAN_CYCLE
  if (step === 0) return wholeFrame(videoWidth, videoHeight, 480)
  if (step === 2) return wholeFrame(videoWidth, videoHeight, 640)
  const short = Math.min(videoWidth, videoHeight)
  const side = Math.min(step === 1 ? 360 : 720, short)
  const out = step === 1 ? side : Math.min(480, side)
  return {
    sx: Math.round((videoWidth - side) / 2),
    sy: Math.round((videoHeight - side) / 2),
    sw: side,
    sh: side,
    dw: out,
    dh: out,
  }
}

/** Pasadas de un ciclo completo de `qrScanRegion`. */
export const QR_SCAN_CYCLE = 4

function wholeFrame(videoWidth, videoHeight, longSide) {
  const scale = Math.min(1, longSide / Math.max(videoWidth, videoHeight))
  return {
    sx: 0,
    sy: 0,
    sw: videoWidth,
    sh: videoHeight,
    dw: Math.round(videoWidth * scale),
    dh: Math.round(videoHeight * scale),
  }
}

/**
 * Cómo mira jsQR en cada pasada: normal, salvo un ciclo de cada cuatro, que
 * busca el QR con los colores invertidos.
 *
 * La credencial siempre se dibuja oscura sobre blanco, pero hay teléfonos que
 * la muestran invertida (modo oscuro forzado del navegador, inversión de
 * colores de accesibilidad). Con `dontInvert` ese QR no se leía nunca (0 de 8
 * en el banco del puesto); buscarlo en todas las pasadas cuesta el doble, así
 * que va en uno de cada cuatro ciclos y lo normal sigue igual de rápido.
 *
 * @param {number} pass  número de pasada (0, 1, 2…), el mismo de qrScanRegion
 * @returns {'dontInvert' | 'onlyInvert'}
 */
export function qrScanInversion(pass) {
  return Math.floor(pass / QR_SCAN_CYCLE) % 4 === 3 ? 'onlyInvert' : 'dontInvert'
}
