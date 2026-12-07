/**
 * Qué parte del cuadro de la cámara mira jsQR en cada pasada (el decoder de
 * respaldo, cuando el navegador no tiene BarcodeDetector: Safari / iPhone).
 *
 * Las pasadas alternan:
 * - par: el cuadro entero reducido a `width` px de ancho. Lee el QR cercano,
 *   el que llena la pantalla.
 * - impar: el centro del cuadro, `width` x `width`, sin reducir. Lee el QR
 *   lejano, a un brazo de distancia, que reducido quedaba en ~100 px y jsQR
 *   no lo encontraba. El visor ya guía a centrarlo.
 *
 * Alternar en vez de hacer las dos en el mismo cuadro mantiene el costo por
 * cuadro igual que antes en un teléfono de gama media.
 *
 * Medido con el QR de la credencial dentro de un cuadro de 1280x720 (tamaños
 * de 120 a 700 px): solo el cuadro entero leía 43 de 59; con el centro, 57.
 *
 * @param {number} videoWidth
 * @param {number} videoHeight
 * @param {number} pass  número de pasada (0, 1, 2…)
 * @param {number} [width]  lado de trabajo en px
 * @returns {{ sx: number, sy: number, sw: number, sh: number, dw: number, dh: number }}
 */
export function qrScanRegion(videoWidth, videoHeight, pass, width = 480) {
  if (pass % 2 === 1) {
    const side = Math.min(width, videoWidth, videoHeight)
    return {
      sx: Math.round((videoWidth - side) / 2),
      sy: Math.round((videoHeight - side) / 2),
      sw: side,
      sh: side,
      dw: side,
      dh: side,
    }
  }
  const scale = width / videoWidth
  return {
    sx: 0,
    sy: 0,
    sw: videoWidth,
    sh: videoHeight,
    dw: width,
    dh: Math.round(videoHeight * scale),
  }
}
