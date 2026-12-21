import { reportClientError } from './clientErrorReporter.js'

/**
 * Normalización de tipos de archivo, constantes `accept` para inputs móviles
 * y telemetría de fallos/métricas de compresión (sin PII ni nombres de archivo).
 */

export const STORED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
export const STORED_DOCUMENT_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
])

const IMAGE_EXTENSION_CONTENT_TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  pjpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  jxl: 'image/jxl',
}

const DOCUMENT_EXTENSION_CONTENT_TYPES = {
  ...IMAGE_EXTENSION_CONTENT_TYPES,
  pdf: 'application/pdf',
}

const ALIASED_CONTENT_TYPES = {
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/x-png': 'image/png',
  'image/x-ms-bmp': 'image/bmp',
  'image/x-bmp': 'image/bmp',
}

export const UPLOAD_IMAGE_ACCEPT = [
  'image/*',
  '.jpg',
  '.jpeg',
  '.jfif',
  '.png',
  '.webp',
  '.gif',
  '.bmp',
  '.avif',
  '.heic',
  '.heif',
  '.tif',
  '.tiff',
].join(',')

export const UPLOAD_DOCUMENT_ACCEPT = `${UPLOAD_IMAGE_ACCEPT},application/pdf,.pdf`

/**
 * Algunos teléfonos (especialmente Android / galerías de terceros / WhatsApp)
 * entregan la foto con `file.type === ''` o con aliases como `image/jpg`.
 * Acepta cualquier MIME `image/*` (y PDF si `allowPdf`) o resuelve por extensión
 * para que el compresor convierta y achique cualquier imagen al formato de Storage.
 */
export function resolveUploadFileType(file, { allowPdf = true } = {}) {
  if (!file) return ''
  const rawType = String(file.type ?? '')
    .trim()
    .toLowerCase()
  const aliased = ALIASED_CONTENT_TYPES[rawType] ?? rawType
  if (aliased.startsWith('image/')) return aliased
  if (aliased === 'application/pdf') return allowPdf ? 'application/pdf' : ''

  const name = String(file.name ?? '')
  const dot = name.lastIndexOf('.')
  if (dot >= 0) {
    const ext = name.slice(dot + 1).toLowerCase()
    const map = allowPdf ? DOCUMENT_EXTENSION_CONTENT_TYPES : IMAGE_EXTENSION_CONTENT_TYPES
    if (Object.hasOwn(map, ext)) return map[ext]
  }
  return ''
}

// Android puede entregar sólo un identificador numérico. El encabezado también
// permite corregir archivos HEIC o PDF renombrados por la galería.
function headerType(bytes) {
  const head = String.fromCharCode(...bytes)
  if (head.startsWith('%PDF-')) return 'application/pdf'
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image/webp'
  if (/^GIF8[79]a/.test(head)) return 'image/gif'
  if (head.startsWith('BM')) return 'image/bmp'
  if (head.slice(4, 8) === 'ftyp') {
    const brand = head.slice(8, 12)
    if (['avif', 'avis'].includes(brand)) return 'image/avif'
    if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'heif'].includes(brand)) {
      return 'image/heic'
    }
  }
  return ''
}

export async function normalizeMobileUpload(file) {
  if (!file || file.size === 0) return file
  let type = resolveUploadFileType(file)
  const head = file.slice?.(0, 16)
  if (head?.arrayBuffer) {
    let detected
    try {
      detected = headerType(new Uint8Array(await head.arrayBuffer()))
    } catch {
      throw new Error('No pudimos abrir el archivo. Volvé a elegirlo desde el dispositivo.')
    }
    if (!detected && type === 'application/pdf') {
      throw new Error('El archivo no parece un PDF. Elegí otro o sacá una foto del documento.')
    }
    type = detected || type
  }
  return ensureFileContentType(file, type)
}

// El servidor rechaza rutas con "..". El nombre de almacenamiento no necesita
// incluir el nombre original, que puede contener datos personales.
export function uploadStorageName(file) {
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' }
  return 'archivo.' + ext[file.type]
}

export function isHeicLikeFile(file) {
  const type = String(file?.type ?? '').toLowerCase()
  const name = String(file?.name ?? '')
  return type === 'image/heic' || type === 'image/heif' || /\.hei[cf]$/i.test(name)
}

export function ensureFileContentType(file, contentType) {
  if (!file || !contentType || file.type === contentType) return file
  if (typeof File === 'undefined' || !(file instanceof Blob)) {
    return { ...file, type: contentType }
  }
  return new File([file], file.name || 'archivo', {
    type: contentType,
    lastModified: file.lastModified ?? Date.now(),
  })
}

export function formatBytesShort(bytes) {
  const value = Number(bytes)
  if (!Number.isFinite(value) || value < 0) return ''
  if (value < 1024) return `${Math.round(value)} B`
  const kb = value / 1024
  if (kb < 1024) {
    return `${kb >= 10 ? Math.round(kb) : kb.toFixed(1).replace('.', ',')} KB`
  }
  const mb = kb / 1024
  return `${mb.toFixed(mb >= 10 ? 0 : 1).replace('.', ',')} MB`
}

function kbTag(bytes) {
  const value = Number(bytes)
  if (!Number.isFinite(value) || value < 0) return 'na'
  return `${Math.round(value / 1024)}KB`
}

/**
 * Registra fallos de compresión o rechazos por peso en `/api/client-errors`
 * con métricas técnicas compactas y sin datos personales ni nombre de archivo.
 */
export function reportUploadCompressionIssue({
  profile = 'upload',
  code = 'UPLOAD_TOO_LARGE',
  file = null,
  prepared = null,
  metrics = null,
  limitBytes = null,
} = {}) {
  const parts = [
    `code=${code}`,
    `profile=${profile}`,
    `in=${kbTag(metrics?.originalBytes ?? file?.size)}`,
    `out=${kbTag(metrics?.compressedBytes ?? prepared?.size)}`,
    limitBytes ? `limit=${kbTag(limitBytes)}` : null,
    `srcType=${metrics?.originalType || file?.type || 'empty'}`,
    `outType=${metrics?.outputType || prepared?.type || 'none'}`,
    metrics?.originalWidth && metrics?.originalHeight
      ? `srcDim=${metrics.originalWidth}x${metrics.originalHeight}`
      : null,
    metrics?.outputWidth && metrics?.outputHeight
      ? `outDim=${metrics.outputWidth}x${metrics.outputHeight}`
      : null,
    metrics?.decoder ? `dec=${metrics.decoder}` : null,
    typeof metrics?.webpSupported === 'boolean' ? `webp=${metrics.webpSupported ? 1 : 0}` : null,
    metrics?.passes != null ? `passes=${metrics.passes}` : null,
    metrics?.durationMs != null ? `ms=${Math.round(metrics.durationMs)}` : null,
  ].filter(Boolean)

  reportClientError(
    {
      name: 'UploadCompressionIssue',
      message: parts.join(' '),
    },
    {
      kind: 'action',
      action: `upload-${profile}`,
    },
  )
}
