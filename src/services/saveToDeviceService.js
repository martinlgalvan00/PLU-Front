import { downloadCard } from './eventCardService.js'

/**
 * Guardar una pieza (imagen o video) en el dispositivo, de la forma que cada
 * plataforma la deja en la galería de fotos.
 *
 * - iPhone / iPad: una descarga va a la app Archivos, no a Fotos. Lo que lleva
 *   a Fotos es la hoja de compartir nativa con la opción "Guardar video" /
 *   "Guardar imagen", y esa opción solo aparece cuando se comparte el archivo
 *   SOLO: si va acompañado de texto, iOS lo trata como contenido mixto y la
 *   esconde. Por eso acá no se manda `text` ni `title`.
 * - Android: no hay un destino "galería" universal en la hoja de compartir. La
 *   descarga directa cae en Descargas, que el escáner de medios indexa: aparece
 *   en Google Fotos y en la Galería del teléfono, en el álbum Descargas.
 * - Computadora: descarga común.
 *
 * `navigator.share` exige que el toque siga "activo": el archivo tiene que
 * estar listo ANTES del clic (el video se genera antes, al elegir el formato);
 * nada asíncrono entre el clic y la llamada.
 */

/** @typedef {'photos' | 'gallery' | 'download'} SaveTarget */

function userAgent() {
  return typeof navigator === 'undefined' ? '' : String(navigator.userAgent || '')
}

/** iPhone, iPod o iPad — incluido el iPad que se presenta como Mac de escritorio. */
export function isAppleMobile(
  ua = userAgent(),
  maxTouchPoints = typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints || 0,
) {
  if (/iPhone|iPad|iPod/i.test(ua)) return true
  return /Macintosh/i.test(ua) && maxTouchPoints > 1
}

export function isAndroid(ua = userAgent()) {
  return /Android/i.test(ua)
}

function canShareFiles(file) {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    Boolean(navigator.canShare?.({ files: [file] }))
  )
}

/**
 * Dónde termina el archivo con "Guardar" en este dispositivo.
 * @param {File | null} [probe]  un archivo del tipo a guardar, para saber si
 *   la hoja nativa lo acepta (iOS viejo no comparte videos).
 * @returns {SaveTarget}
 */
export function resolveSaveTarget(probe = null) {
  if (isAppleMobile()) {
    const sample = probe ?? new File([new Blob()], 'probe.png', { type: 'image/png' })
    return canShareFiles(sample) ? 'photos' : 'download'
  }
  if (isAndroid()) return 'gallery'
  return 'download'
}

/**
 * Guarda el archivo según la plataforma.
 * @param {{ blob: Blob, filename: string }} file
 * @param {{ retryOnGesture?: boolean }} [options]
 *   `retryOnGesture`: si iOS rechaza la hoja porque el toque ya no está activo
 *   (el archivo se armó después del clic), devolver `needs-gesture` en vez de
 *   descargar a Archivos: la pantalla pide un segundo toque y ahí sí va a Fotos.
 * @returns {Promise<{ target: SaveTarget, outcome: 'saved' | 'opened' | 'cancelled' | 'needs-gesture' }>}
 *   `opened`: se abrió la hoja de iOS (la persona termina eligiendo "Guardar").
 */
export async function saveToDevice({ blob, filename }, { retryOnGesture = false } = {}) {
  const file = new File([blob], filename, { type: blob.type })
  const target = resolveSaveTarget(file)
  if (target === 'photos') {
    try {
      await navigator.share({ files: [file] })
      return { target, outcome: 'opened' }
    } catch (error) {
      if (error?.name === 'AbortError') return { target, outcome: 'cancelled' }
      if (retryOnGesture && error?.name === 'NotAllowedError') {
        return { target, outcome: 'needs-gesture' }
      }
      // La hoja no se pudo abrir (permiso, tipo): queda la descarga a Archivos.
      downloadCard(blob, filename)
      return { target: 'download', outcome: 'saved' }
    }
  }
  downloadCard(blob, filename)
  return { target, outcome: 'saved' }
}
