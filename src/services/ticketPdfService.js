import { downloadBlob } from './exportService.js'
import { inlineImageAsDataUrl } from './eventCardService.js'

/**
 * ticketPdfService.js — PLU ARG
 *
 * Arma el PDF de entradas: cada hoja de `TicketPdfSheet` se rasteriza con
 * html2canvas (así conserva Barlow y Poppins, que jsPDF no puede incrustar
 * desde woff2) y el QR se estampa aparte como VECTORES sobre su hueco. Un QR
 * rasterizado y reescalado se emborrona; el vectorial escanea igual impreso,
 * ampliado o en un celular de pantalla chica.
 *
 * jspdf, html2canvas y qrcode se cargan al exportar, no con la página.
 */

const PAGE_MM = { width: 210, height: 297 }
const QR_INK = [13, 14, 17]
const QR_QUIET_MODULES = 4
const JPEG_QUALITY = 0.92
const SCALE_DESKTOP = 3
const SCALE_MOBILE = 2

function captureScale() {
  if (typeof window === 'undefined' || !window.matchMedia) return SCALE_DESKTOP
  const coarse =
    window.matchMedia('(pointer: coarse)').matches || window.matchMedia('(hover: none)').matches
  return coarse ? SCALE_MOBILE : SCALE_DESKTOP
}

/** Descarga la portada del evento como data: URL para que el canvas la acepte. */
export function prepareTicketPdfHero(url) {
  return inlineImageAsDataUrl(url)
}

/** Espera tipografías e imágenes de las hojas antes de rasterizarlas. */
export async function waitForSheetsReady(stage, { timeoutMs = 5000 } = {}) {
  const images = [...stage.querySelectorAll('img')]
  // Las fotos de fondo (`data-pdf-bg`) no tienen evento de carga propio: se
  // precargan aparte para que html2canvas no capture la portada vacía.
  const backgrounds = [...stage.querySelectorAll('[data-pdf-bg]')].map((node) => {
    const img = new Image()
    img.src = node.getAttribute('data-pdf-bg')
    return img
  })
  const settled = Promise.all([
    document.fonts?.ready ?? Promise.resolve(),
    ...[...images, ...backgrounds].map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise((resolve) => {
            img.addEventListener('load', resolve, { once: true })
            img.addEventListener('error', resolve, { once: true })
          }),
    ),
  ])
  await Promise.race([settled, new Promise((resolve) => setTimeout(resolve, timeoutMs))])
  // Un cuadro más para que el layout asiente con la tipografía ya cargada.
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}

/**
 * Pinta los módulos oscuros como rectángulos. Une las corridas horizontales
 * (una fila de 12 módulos es un solo rect) y sobrepone apenas el borde: sin
 * eso algunos visores dejan una línea clara entre rectángulos vecinos.
 */
function drawQrVector(pdf, qr, box) {
  const count = qr.modules.size
  const module = box.size / (count + QR_QUIET_MODULES * 2)
  const origin = { x: box.x + QR_QUIET_MODULES * module, y: box.y + QR_QUIET_MODULES * module }
  const overlap = module * 0.04
  pdf.setFillColor(...QR_INK)
  for (let row = 0; row < count; row += 1) {
    let col = 0
    while (col < count) {
      if (!qr.modules.get(row, col)) {
        col += 1
        continue
      }
      const start = col
      while (col < count && qr.modules.get(row, col)) col += 1
      pdf.rect(
        origin.x + start * module,
        origin.y + row * module,
        (col - start) * module + overlap,
        module + overlap,
        'F',
      )
    }
  }
}

// Lo que la hoja dice con texto real además de la imagen: el evento, el
// titular, el código de puerta y el número de entrada (el DNI enmascarado no:
// no sirve buscarlo).
export const TEXT_LAYER_SELECTOR = '.ticket-pdf__title, .ticket-pdf__date, .ticket-pdf__banner-title, .ticket-pdf__banner-date, .ticket-pdf__cell dd, .ticket-pdf__holder-name, .ticket-pdf__code, .ticket-pdf__number-value'

/**
 * Capa de texto invisible sobre la imagen, en la misma posición que cada dato.
 * Así el lector de pantalla lee la entrada, el código de puerta se puede copiar
 * y el PDF se encuentra buscando el nombre. Una fuente estándar alcanza: solo
 * importa el texto, no cómo se ve.
 */
function drawTextLayer(pdf, sheet) {
  const sheetRect = sheet.getBoundingClientRect()
  const mmPerPx = PAGE_MM.width / sheetRect.width
  for (const element of sheet.querySelectorAll(TEXT_LAYER_SELECTOR)) {
    const text = String(element.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (!text) continue
    const rect = element.getBoundingClientRect()
    const widthMm = rect.width * mmPerPx
    // Cuántos renglones ocupa en la hoja: un dato de un renglón no se parte
    // (el código de puerta partido en dos no aparecía al buscarlo).
    const lineHeightPx = Number.parseFloat(getComputedStyle(element).lineHeight)
    const lines = Number.isFinite(lineHeightPx) && lineHeightPx > 0
      ? Math.max(1, Math.round(rect.height / lineHeightPx))
      : 1
    // Un renglón de la altura del dato (en puntos) para que seleccionar con
    // el mouse caiga encima.
    let fontSize = Math.max(6, Math.min(48, ((rect.height / lines) * mmPerPx / 0.3528) * 0.8))
    pdf.setFontSize(fontSize)
    if (lines === 1) {
      // La fuente estándar es más ancha que la de la hoja: se achica hasta
      // que entra en el ancho del dato, en vez de partirlo.
      const textWidth = pdf.getTextWidth(text)
      if (textWidth > widthMm && textWidth > 0) {
        fontSize = Math.max(2, fontSize * (widthMm / textWidth))
        pdf.setFontSize(fontSize)
      }
    }
    pdf.text(text, (rect.left - sheetRect.left) * mmPerPx, (rect.top - sheetRect.top) * mmPerPx, {
      baseline: 'top',
      renderingMode: 'invisible',
      ...(lines > 1 ? { maxWidth: widthMm } : {}),
    })
  }
}

/** Posición del hueco del QR dentro de la hoja, en milímetros de página. */
function qrBoxMm(sheet) {
  const slot = sheet.querySelector('[data-ticket-qr]')
  if (!slot) return null
  const sheetRect = sheet.getBoundingClientRect()
  const rect = slot.getBoundingClientRect()
  const mmPerPx = PAGE_MM.width / sheetRect.width
  return {
    x: (rect.left - sheetRect.left) * mmPerPx,
    y: (rect.top - sheetRect.top) * mmPerPx,
    size: rect.width * mmPerPx,
  }
}

/**
 * Un PDF A4 con una página por hoja. `entries` trae el nodo de cada hoja y el
 * texto de su QR, en el mismo orden.
 * @param {{ node: HTMLElement, qrText: string }[]} entries
 * @param {{ title?: string }} [options]
 * @returns {Promise<Blob>}
 */
export async function buildTicketsPdf(entries, { title = 'Entradas' } = {}) {
  if (!entries.length) throw new Error('ticketPdfService: no hay entradas para exportar.')

  const [{ jsPDF }, html2canvasModule, qrModule] = await Promise.all([
    import('jspdf'),
    import('html2canvas'),
    import('qrcode'),
  ])
  const html2canvas = html2canvasModule.default
  const QRCode = qrModule.default ?? qrModule

  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  pdf.setProperties({ title, author: 'Powerlifting United Argentina', creator: 'PLU ARG' })
  const scale = captureScale()

  for (let index = 0; index < entries.length; index += 1) {
    const { node, qrText } = entries[index]
    if (!qrText) throw new Error('ticketPdfService: una entrada no tiene QR.')
    if (index > 0) pdf.addPage()

    const canvas = await html2canvas(node, {
      scale,
      useCORS: true,
      allowTaint: false,
      backgroundColor: '#ffffff',
      logging: false,
      width: node.offsetWidth,
      height: node.offsetHeight,
    })
    pdf.addImage(
      canvas.toDataURL('image/jpeg', JPEG_QUALITY),
      'JPEG',
      0,
      0,
      PAGE_MM.width,
      PAGE_MM.height,
      undefined,
      'FAST',
    )
    // Libera el bitmap antes de la página siguiente (varias hojas a 3x pesan).
    canvas.width = 0
    canvas.height = 0

    const box = qrBoxMm(node)
    if (box) drawQrVector(pdf, QRCode.create(qrText, { errorCorrectionLevel: 'M' }), box)
    drawTextLayer(pdf, node)
  }

  return pdf.output('blob')
}

/** ¿Este navegador puede compartir un archivo PDF (Web Share, típico en celulares)? */
export function canSharePdf() {
  if (typeof navigator === 'undefined' || !navigator.share || !navigator.canShare) return false
  try {
    const probe = new File([''], 'entrada.pdf', { type: 'application/pdf' })
    return navigator.canShare({ files: [probe] })
  } catch {
    return false
  }
}

/**
 * Abre la hoja de compartir del sistema con el PDF adjunto (WhatsApp, Mail…).
 * @returns {Promise<boolean>} true si se compartió o la persona cerró la hoja
 *   a propósito; false si no se pudo y conviene descargar.
 */
export async function shareTicketsPdf(blob, filename, { title = '' } = {}) {
  if (!canSharePdf()) return false
  const file = new File([blob], filename, { type: 'application/pdf' })
  try {
    await navigator.share({ files: [file], title })
    return true
  } catch (error) {
    // Cerrar la hoja de compartir no es un error: no se descarga por encima.
    return error?.name === 'AbortError'
  }
}

export function saveTicketsPdf(blob, filename) {
  return downloadBlob(blob, filename)
}

/**
 * Varias entradas, un archivo por entrada, en una sola hoja de compartir: cada
 * PDF se reenvía a quien va a usar esa entrada.
 * @param {{ blob: Blob, filename: string }[]} files
 * @returns {Promise<boolean>} igual que `shareTicketsPdf`.
 */
export async function shareTicketPdfFiles(files, { title = '' } = {}) {
  if (!canSharePdf()) return false
  const list = files.map(({ blob, filename }) => new File([blob], filename, { type: 'application/pdf' }))
  try {
    if (navigator.canShare && !navigator.canShare({ files: list })) return false
    await navigator.share({ files: list, title })
    return true
  } catch (error) {
    return error?.name === 'AbortError'
  }
}

/**
 * Descarga uno por uno. La pausa evita que el navegador descarte descargas
 * disparadas en la misma vuelta del event loop.
 */
export async function saveTicketPdfFiles(files, { gapMs = 350 } = {}) {
  for (const [index, { blob, filename }] of files.entries()) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, gapMs))
    downloadBlob(blob, filename)
  }
}

/** Empareja el nodo de cada hoja montada con el texto de QR de su entrada. */
export function sheetEntries(stage, items) {
  const nodes = [...stage.querySelectorAll('[data-ticket-sheet]')]
  return items.map((item, index) => ({ node: nodes[index], qrText: item.qrText }))
}
