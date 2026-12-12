import {
  buildAdminExportRows,
  buildPluUsaExportRows,
  normalizeExportDate,
  serializeCsv,
  serializeSpreadsheet,
} from '../../shared/exportRows.js'

export {
  buildAdminExportRows,
  buildPluUsaExportRows,
  normalizeExportDate,
  serializeCsv,
  serializeSpreadsheet,
}

// Safari (iPhone y Mac) lee el archivo DESPUÉS del clic: revocar la URL en el
// mismo tick cancela la descarga ("WebKitBlobResource error 1") y el botón
// parece no hacer nada. Un minuto alcanza para un PDF grande en un teléfono.
export const REVOKE_DELAY_MS = 60_000
const MAX_NAME_LENGTH = 180

/**
 * Nombre de archivo que ningún sistema rechaza: sin barras (Safari las vuelve
 * carpetas o guiones bajos según la versión), sin caracteres reservados de
 * Windows ni de control, sin puntos ni espacios en los extremos. Conserva
 * tildes y ñ. Vacío → `fallback`.
 */
export function safeDownloadName(filename, fallback = 'descarga') {
  const clean = String(filename ?? '')
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.-]+|[\s.]+$/g, '')
  if (clean.length <= MAX_NAME_LENGTH) return clean || fallback
  // Largo de más: se recorta el nombre, nunca la extensión.
  const extension = /\.[a-z0-9]{1,5}$/i.exec(clean)?.[0] ?? ''
  return clean.slice(0, MAX_NAME_LENGTH - extension.length) + extension
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = safeDownloadName(filename)
  link.rel = 'noopener'
  link.style.display = 'none'
  // Firefox no descarga desde un enlace que no está en el documento.
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS)
  }
}

export function createCsv(filename, rows) {
  const csv = serializeCsv(rows)
  if (!csv) return false

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  triggerDownload(blob, filename)
  return true
}

/** SpreadsheetML 2003 (.xls) que Excel, Numbers y Sheets abren sin dependencias. */
export function createSpreadsheet(filename, rows, sheetName = 'Hoja1', options = {}) {
  const xml = serializeSpreadsheet(rows, sheetName, options)
  if (!xml) return false

  const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' })
  triggerDownload(blob, filename)
  return true
}

/** Dispara descarga de un Blob ya armado (respuesta de API). */
export function downloadBlob(blob, filename) {
  if (!blob) return false
  triggerDownload(blob, filename)
  return true
}
