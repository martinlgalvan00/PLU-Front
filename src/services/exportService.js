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

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  // No en el mismo tick: Safari de iPhone lee el archivo después (pregunta
  // "¿Descargar?" o abre la vista previa) y con el enlace ya liberado la
  // descarga fallaba sin aviso. Mismo margen que FileSaver.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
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
