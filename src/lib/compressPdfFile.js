import {
  canRasterizeInEnvironment,
  compressImageWithMetrics,
  recordCompressionMetrics,
} from './compressImageFile.js'

/**
 * Compresor universal de PDFs pesados (DNI digital, certificados médicos,
 * autorizaciones de tutor, comprobantes de transferencia, antecedentes).
 *
 * - Si el PDF ya entra en `maxBytes`: no carga nada y lo devuelve intacto (0 ms).
 * - Si el PDF supera `maxBytes`: carga `pdfjs-dist` (y su worker local) bajo demanda:
 *   - 1 página y `preferImageForSinglePage`: rasteriza a alta legibilidad y comprime
 *     a WebP/JPEG usando el mismo motor adaptativo (~140 KB para DNI/certificados).
 *   - Múltiples páginas (hasta 12) o `preferImageForSinglePage: false`: comprime cada
 *     página en JPEG repartiendo el presupuesto de bytes y reensambla un PDF liviano
 *     con `jsPDF` (ya incluido en el proyecto) que entra debajo de `maxBytes`.
 */

const MAX_RECOMPRESS_PAGES = 12
let pdfJsPromise = null

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

function replaceExtension(fileName, extension) {
  const base = String(fileName ?? 'documento')
    .trim()
    .replace(/\.[^.]+$/, '')
  return `${base || 'documento'}.${extension}`
}

async function loadPdfJs() {
  if (!pdfJsPromise) {
    pdfJsPromise = Promise.all([
      import('pdfjs-dist/build/pdf.mjs'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([pdfjs, worker]) => {
      if (pdfjs?.GlobalWorkerOptions && worker?.default) {
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default
      }
      return pdfjs
    })
  }
  return pdfJsPromise
}

function canvasToBlobPng(canvas) {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob ?? null), 'image/png')
    } catch {
      resolve(null)
    }
  })
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('No se pudo leer la página comprimida.'))
    reader.readAsDataURL(blob)
  })
}

async function renderPdfPageToFile(pdfDoc, pageNumber, { maxEdge = 1500, baseName = 'documento' } = {}) {
  const page = await pdfDoc.getPage(pageNumber)
  const baseViewport = page.getViewport({ scale: 1 })
  const longest = Math.max(baseViewport.width || 1, baseViewport.height || 1)
  const scale = Math.max(0.5, Math.min(2.5, maxEdge / longest))
  const viewport = page.getViewport({ scale })

  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(viewport.width))
  canvas.height = Math.max(1, Math.round(viewport.height))
  const context = canvas.getContext('2d')
  if (!context) {
    canvas.width = 0
    canvas.height = 0
    return null
  }

  try {
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    const renderTask = page.render({ canvasContext: context, viewport })
    await renderTask.promise
    const blob = await canvasToBlobPng(canvas)
    if (!blob || blob.size === 0) return null
    return {
      file: new File([blob], `${baseName}-p${pageNumber}.png`, {
        type: 'image/png',
        lastModified: Date.now(),
      }),
      widthPt: baseViewport.width,
      heightPt: baseViewport.height,
    }
  } finally {
    canvas.width = 0
    canvas.height = 0
    page.cleanup?.()
  }
}

async function assembleCompressedPdf(renderedPages, originalName, { targetBytes, hardMaxBytes }) {
  const { jsPDF } = await import('jspdf')
  const count = renderedPages.length
  const overhead = 14 * 1024 + count * 3 * 1024

  let safetyFactor = 1
  let bestPdf = null

  for (let round = 0; round < 3; round += 1) {
    const budgetTotal = Math.max(32 * 1024, Math.floor((hardMaxBytes - overhead) * safetyFactor))
    const perPageHard = Math.max(18 * 1024, Math.floor(budgetTotal / count))
    const perPageTarget = Math.max(
      14 * 1024,
      Math.min(perPageHard, Math.floor((targetBytes * safetyFactor) / count)),
    )
    const perPageEdge = count <= 2 ? 1200 : count <= 4 ? 1000 : 840

    let doc = null
    for (let i = 0; i < count; i += 1) {
      const rendered = renderedPages[i]
      const { file: jpegPage } = await compressImageWithMetrics(rendered.file, {
        profile: 'pdf_page',
        maxEdge: perPageEdge,
        quality: 0.72,
        minQuality: 0.22,
        mimeType: 'image/jpeg',
        targetMaxBytes: perPageTarget,
        skipUnderBytes: 0,
        hardMaxBytes: perPageHard,
        edgeFallbacks: [960, 760, 600, 480, 360],
        allowGrayscaleRescue: true,
      })
      const dataUrl = await blobToDataUrl(jpegPage)
      const widthMm = Math.max(40, rendered.widthPt * 0.352778)
      const heightMm = Math.max(40, rendered.heightPt * 0.352778)
      const orientation = widthMm > heightMm ? 'landscape' : 'portrait'
      const format = [widthMm, heightMm]

      if (!doc) {
        doc = new jsPDF({ orientation, unit: 'mm', format, compress: true })
      } else {
        doc.addPage(format, orientation)
      }
      doc.addImage(dataUrl, 'JPEG', 0, 0, widthMm, heightMm, undefined, 'FAST')
    }

    const pdfBlob = doc.output('blob')
    const candidate = new File([pdfBlob], replaceExtension(originalName, 'pdf'), {
      type: 'application/pdf',
      lastModified: Date.now(),
    })
    if (!bestPdf || candidate.size < bestPdf.size) bestPdf = candidate
    if (bestPdf.size <= hardMaxBytes) break
    safetyFactor *= 0.72
  }

  return bestPdf
}

/**
 * Comprime un PDF si supera `maxBytes`. Devuelve `{ file, metrics }` o `{ file: null, metrics }`
 * si no pudo comprimirse dentro del tope (p. ej. PDF con contraseña, corrupto o entorno sin canvas).
 */
export async function compressPdfFile(
  file,
  {
    profile = 'athlete_document',
    maxBytes = 400 * 1024,
    hardMaxBytes = 380 * 1024,
    targetMaxBytes = 160 * 1024,
    maxEdge = 1280,
    preferImageForSinglePage = true,
    pdfLoader = null,
    pageRenderer = null,
  } = {},
) {
  const startedAt = nowMs()
  const originalBytes = Number(file?.size) || 0

  if (!file || file.type !== 'application/pdf') {
    return { file, metrics: null }
  }
  if (originalBytes <= maxBytes) {
    return { file, metrics: null }
  }

  const baseMetrics = (overrides = {}) => ({
    profile,
    originalBytes,
    compressedBytes: originalBytes,
    savedBytes: 0,
    savedPercent: 0,
    compressionRatio: 1,
    originalType: 'application/pdf',
    outputType: 'application/pdf',
    decoder: 'pdf',
    passes: 0,
    durationMs: Math.max(0, Math.round(nowMs() - startedAt)),
    withinTarget: false,
    withinHardLimit: false,
    ...overrides,
  })

  if (!pageRenderer && !canRasterizeInEnvironment()) {
    return { file: null, metrics: baseMetrics({ decoder: 'none' }) }
  }

  let pdfDoc = null
  try {
    let renderedPages = []
    if (typeof pageRenderer === 'function') {
      renderedPages = await pageRenderer(file)
    } else {
      const pdfjs = await (pdfLoader ? pdfLoader() : loadPdfJs())
      const buffer = await file.arrayBuffer()
      const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) })
      pdfDoc = await loadingTask.promise
      const totalPages = Math.min(pdfDoc.numPages || 0, MAX_RECOMPRESS_PAGES)
      if (totalPages === 0 || pdfDoc.numPages > MAX_RECOMPRESS_PAGES) {
        return {
          file: null,
          metrics: baseMetrics({ pages: pdfDoc.numPages || 0 }),
        }
      }
      const baseName = replaceExtension(file.name, '').replace(/\.$/, '') || 'documento'
      const renderEdge = totalPages === 1 ? Math.max(maxEdge, 1400) : Math.min(maxEdge, 1200)
      for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
        const rendered = await renderPdfPageToFile(pdfDoc, pageNumber, {
          maxEdge: renderEdge,
          baseName,
        })
        if (!rendered) {
          return { file: null, metrics: baseMetrics({ pages: totalPages }) }
        }
        renderedPages.push(rendered)
      }
    }

    if (!renderedPages.length) {
      return { file: null, metrics: baseMetrics({ pages: 0 }) }
    }

    let outputFile = null
    if (renderedPages.length === 1 && preferImageForSinglePage) {
      const { file: compressedImage } = await compressImageWithMetrics(renderedPages[0].file, {
        profile,
        maxEdge,
        quality: 0.74,
        minQuality: 0.24,
        mimeType: 'image/webp',
        targetMaxBytes,
        skipUnderBytes: 0,
        hardMaxBytes,
        edgeFallbacks: [1024, 840, 680, 540, 420, 320],
        allowGrayscaleRescue: true,
      })
      const ext = compressedImage.type === 'image/jpeg' ? 'jpg' : 'webp'
      outputFile = new File([compressedImage], replaceExtension(file.name, ext), {
        type: compressedImage.type,
        lastModified: Date.now(),
      })
    } else {
      outputFile = await assembleCompressedPdf(renderedPages, file.name, {
        targetBytes: targetMaxBytes,
        hardMaxBytes: Math.min(hardMaxBytes, maxBytes),
      })
    }

    const withinHardLimit = Boolean(outputFile && outputFile.size <= maxBytes)
    const outBytes = outputFile?.size ?? originalBytes
    const savedBytes = Math.max(0, originalBytes - outBytes)
    const metrics = baseMetrics({
      compressedBytes: outBytes,
      savedBytes,
      savedPercent: originalBytes > 0 ? Math.round((savedBytes / originalBytes) * 1000) / 10 : 0,
      compressionRatio:
        originalBytes > 0 ? Math.round((outBytes / originalBytes) * 1000) / 1000 : 1,
      outputType: outputFile?.type ?? 'application/pdf',
      pages: renderedPages.length,
      withinTarget: outBytes <= targetMaxBytes,
      withinHardLimit,
    })

    if (!withinHardLimit) {
      return { file: null, metrics }
    }

    recordCompressionMetrics(outputFile, metrics)
    return { file: outputFile, metrics }
  } catch {
    return { file: null, metrics: baseMetrics() }
  } finally {
    await pdfDoc?.destroy?.().catch?.(() => {})
  }
}
