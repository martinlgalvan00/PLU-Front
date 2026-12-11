/**
 * Decoder de respaldo del puesto (jsQR) fuera del hilo principal. En un
 * teléfono sin BarcodeDetector (iPhone) una pasada sobre un cuadro con ruido
 * tardaba cientos de ms y congelaba la pantalla: el veredicto, el sonido y
 * los botones esperaban a que terminara.
 *
 * Recibe { id, buffer, width, height, inversion } (buffer RGBA transferido) y
 * contesta { id, data } con el texto leído o null.
 */
import jsQR from 'jsqr'

self.onmessage = (event) => {
  const { id, buffer, width, height, inversion } = event.data ?? {}
  let data = null
  try {
    const result = jsQR(new Uint8ClampedArray(buffer), width, height, {
      inversionAttempts: inversion ?? 'dontInvert',
    })
    data = result?.data ?? null
  } catch {
    data = null
  }
  self.postMessage({ id, data })
}
