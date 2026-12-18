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

const XLSX_HEADER_STYLE = {
  type: String,
  fontWeight: 'bold',
  textColor: '#FFFFFF',
  backgroundColor: '#1C2733',
  alignVertical: 'center',
  height: 24,
}
const XLSX_CELL_STYLE = { alignVertical: 'center', bottomBorderColor: '#E2E8F0', bottomBorderStyle: 'thin' }
const XLSX_MIN_WIDTH = 8
const XLSX_MAX_WIDTH = 60

/** Nombre de hoja que Excel acepta: sin `[]:*?/\`, hasta 31 caracteres. */
export function xlsxSheetName(name) {
  const clean = String(name ?? '')
    .replace(/[[\]:*?/\\]/g, '-')
    .trim()
    .slice(0, 31)
  return clean || 'Hoja1'
}

function xlsxCell(value) {
  if (value === null || value === undefined || value === '') return { ...XLSX_CELL_STYLE, value: null }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { ...XLSX_CELL_STYLE, type: Number, value }
  }
  // Todo lo demás como texto: un DNI o un código no pierden ceros ni se
  // vuelven fecha o notación científica.
  return { ...XLSX_CELL_STYLE, type: String, value: String(value) }
}

function xlsxSheet(rows, sheetName) {
  if (!Array.isArray(rows) || rows.length === 0) return null
  const keys = Object.keys(rows[0])
  const header = keys.map((key) => ({ ...XLSX_HEADER_STYLE, value: key }))
  const body = rows.map((row) => keys.map((key) => xlsxCell(row[key])))
  const columns = keys.map((key, index) => {
    const longest = rows.reduce((max, row) => {
      const value = row[key]
      return Math.max(max, value === null || value === undefined ? 0 : String(value).length)
    }, key.length)
    return { width: Math.min(XLSX_MAX_WIDTH, Math.max(XLSX_MIN_WIDTH, longest + 2)), index }
  })
  return {
    sheet: xlsxSheetName(sheetName),
    data: [header, ...body],
    columns: columns.map(({ width }) => ({ width })),
    stickyRowsCount: 1,
  }
}

/**
 * Hojas para `write-excel-file`: la principal y las extra que tengan filas.
 * Las filas son objetos { columna: valor }, como las del .xls de siempre.
 */
export function buildXlsxSheets(rows, sheetName = 'Hoja1', { extraSheets = [] } = {}) {
  const primary = xlsxSheet(rows, sheetName)
  if (!primary) return null
  const extras = (Array.isArray(extraSheets) ? extraSheets : [])
    .map((extra) => xlsxSheet(extra?.rows, extra?.sheetName))
    .filter(Boolean)
  return [primary, ...extras]
}

/**
 * Excel de verdad (.xlsx): lo abren Google Sheets, Drive, Excel, Numbers y el
 * visor del teléfono sin conexión. El .xls de abajo es XML de 2003: Excel lo
 * abre con un aviso y Sheets o el teléfono, no.
 */
export async function createXlsx(filename, rows, sheetName = 'Hoja1', options = {}) {
  const sheets = buildXlsxSheets(rows, sheetName, options)
  if (!sheets) return false
  const { default: writeXlsxFile } = await import('write-excel-file/browser')
  const blob = await writeXlsxFile(sheets).toBlob()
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
