/** BarcodeDetector sólo si el navegador dice que lee QR; si no, jsQR. */
export async function createNativeQrDetector(scope = typeof window === 'undefined' ? undefined : window) {
  const Detector = scope?.BarcodeDetector
  if (!Detector) return undefined
  try {
    if (typeof Detector.getSupportedFormats === 'function') {
      const formats = await Detector.getSupportedFormats()
      if (!Array.isArray(formats) || !formats.includes('qr_code')) return undefined
    }
    return new Detector({ formats: ['qr_code'] })
  } catch {
    return undefined
  }
}
