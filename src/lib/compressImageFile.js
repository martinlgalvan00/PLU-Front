import {
  ATHLETE_DOCUMENT_HEIC_UNSUPPORTED_MESSAGE,
  ATHLETE_DOCUMENT_PDF_MAX_BYTES,
  ATHLETE_DOCUMENT_PDF_TOO_LARGE_MESSAGE,
  ATHLETE_DOCUMENT_STILL_TOO_LARGE_MESSAGE,
  ATHLETE_DOCUMENT_UNREADABLE_MESSAGE,
  ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES,
} from '../../shared/athleteDocuments.js'

export { ATHLETE_DOCUMENT_PDF_MAX_BYTES, ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES }

/** Lado largo máximo del retrato. 512 cubre avatares 2x (~84–128 CSS px) sin sobrar. */
export const ATHLETE_PHOTO_MAX_EDGE = 512
export const ATHLETE_PHOTO_WEBP_QUALITY = 0.68
/** Si ya es WebP chico, no re-procesamos. */
const SKIP_IF_ALREADY_UNDER_BYTES = 60 * 1024
/** Objetivo liviano para Storage/egress. */
export const ATHLETE_PHOTO_TARGET_MAX_BYTES = 60 * 1024
export const ATHLETE_PHOTO_HARD_MAX_BYTES = 950 * 1024

/** Comprobantes: legibles en panel, sin mandar 5 MB por transferencia. */
export const PAYMENT_PROOF_MAX_EDGE = 1600
export const PAYMENT_PROOF_WEBP_QUALITY = 0.78
export const PAYMENT_PROOF_TARGET_MAX_BYTES = 380 * 1024
export const PAYMENT_PROOF_HARD_MAX_BYTES = 1850 * 1024

/** Catálogo de tienda: portadas nítidas en card/detalle, Storage liviano. */
export const SHOP_PRODUCT_MAX_EDGE = 1200
export const SHOP_PRODUCT_WEBP_QUALITY = 0.76
export const SHOP_PRODUCT_TARGET_MAX_BYTES = 280 * 1024
export const SHOP_PRODUCT_HARD_MAX_BYTES = 4500 * 1024

/**
 * Legajo (DNI / certificado / autorización): el texto fino tiene que leerse bien
 * y entrar con margen bajo el tope duro de 400 KB (Storage y Postgres).
 * Arranca en 1280 px y calidad adaptativa buscando ~120 KB; si no entra, achica
 * progresivamente y aplica rescate en escala de grises antes de perder nitidez.
 */
export const ATHLETE_DOCUMENT_MAX_EDGE = 1280
export const ATHLETE_DOCUMENT_WEBP_QUALITY = 0.72
export const ATHLETE_DOCUMENT_TARGET_MAX_BYTES = 120 * 1024
export const ATHLETE_DOCUMENT_HARD_MAX_BYTES = 380 * 1024

/** Umbral a partir del cual decodificamos con downscale nativo para cuidar RAM en móviles. */
const LARGE_IMAGE_DECODE_THRESHOLD_BYTES = 2 * 1024 * 1024

const STORED_DOCUMENT_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

/**
 * Perfiles unificados de compresión: centralizan objetivos, topes duros,
 * rangos de calidad (búsqueda binaria), escalas de fallback y rescate en grises.
 */
export const COMPRESSION_PROFILES = {
  athlete_photo: {
    profile: 'athlete_photo',
    maxEdge: ATHLETE_PHOTO_MAX_EDGE,
    quality: ATHLETE_PHOTO_WEBP_QUALITY,
    minQuality: 0.28,
    targetMaxBytes: ATHLETE_PHOTO_TARGET_MAX_BYTES,
    skipUnderBytes: SKIP_IF_ALREADY_UNDER_BYTES,
    hardMaxBytes: ATHLETE_PHOTO_HARD_MAX_BYTES,
    edgeFallbacks: [400, 320, 256],
    allowGrayscaleRescue: false,
  },
  athlete_document: {
    profile: 'athlete_document',
    maxEdge: ATHLETE_DOCUMENT_MAX_EDGE,
    quality: ATHLETE_DOCUMENT_WEBP_QUALITY,
    minQuality: 0.24,
    targetMaxBytes: ATHLETE_DOCUMENT_TARGET_MAX_BYTES,
    skipUnderBytes: ATHLETE_DOCUMENT_TARGET_MAX_BYTES,
    hardMaxBytes: ATHLETE_DOCUMENT_HARD_MAX_BYTES,
    edgeFallbacks: [1024, 840, 680, 540, 420, 320],
    allowGrayscaleRescue: true,
  },
  payment_proof: {
    profile: 'payment_proof',
    maxEdge: PAYMENT_PROOF_MAX_EDGE,
    quality: PAYMENT_PROOF_WEBP_QUALITY,
    minQuality: 0.28,
    targetMaxBytes: PAYMENT_PROOF_TARGET_MAX_BYTES,
    skipUnderBytes: PAYMENT_PROOF_TARGET_MAX_BYTES,
    hardMaxBytes: PAYMENT_PROOF_HARD_MAX_BYTES,
    edgeFallbacks: [1280, 1024, 800, 640, 480],
    allowGrayscaleRescue: true,
  },
  staff_application: {
    profile: 'staff_application',
    maxEdge: PAYMENT_PROOF_MAX_EDGE,
    quality: PAYMENT_PROOF_WEBP_QUALITY,
    minQuality: 0.28,
    targetMaxBytes: 420 * 1024,
    skipUnderBytes: 420 * 1024,
    hardMaxBytes: 4500 * 1024,
    edgeFallbacks: [1280, 1024, 800, 640],
    allowGrayscaleRescue: true,
  },
  shop_product: {
    profile: 'shop_product',
    maxEdge: SHOP_PRODUCT_MAX_EDGE,
    quality: SHOP_PRODUCT_WEBP_QUALITY,
    minQuality: 0.3,
    targetMaxBytes: SHOP_PRODUCT_TARGET_MAX_BYTES,
    skipUnderBytes: SHOP_PRODUCT_TARGET_MAX_BYTES,
    hardMaxBytes: SHOP_PRODUCT_HARD_MAX_BYTES,
    edgeFallbacks: [960, 768, 600],
    allowGrayscaleRescue: false,
  },
  event_logo: {
    profile: 'event_logo',
    maxEdge: 512,
    quality: 0.86,
    minQuality: 0.32,
    targetMaxBytes: 160 * 1024,
    skipUnderBytes: 160 * 1024,
    hardMaxBytes: 3 * 1024 * 1024 - 128 * 1024,
    edgeFallbacks: [400, 320, 256],
    allowGrayscaleRescue: false,
  },
  event_hero: {
    profile: 'event_hero',
    maxEdge: 1920,
    quality: 0.86,
    minQuality: 0.32,
    targetMaxBytes: 480 * 1024,
    skipUnderBytes: 480 * 1024,
    hardMaxBytes: 5 * 1024 * 1024 - 128 * 1024,
    edgeFallbacks: [1600, 1280, 1024, 800],
    allowGrayscaleRescue: false,
  },
}

/** Métricas asociadas al último archivo generado por el compresor (sin mutar File). */
const metricsByFile = new WeakMap()

export function getCompressionMetrics(file) {
  if (!file || typeof file !== 'object') return null
  return metricsByFile.get(file) ?? null
}

/** Permite a otros compresores (p. ej. PDF) adjuntar métricas en el mismo WeakMap. */
export function recordCompressionMetrics(file, metrics) {
  if (file && typeof file === 'object' && metrics) {
    metricsByFile.set(file, metrics)
  }
}

/** Cache en memoria por sesión: Safari/WebKit suele devolver PNG al pedir WebP. */
let cachedWebpEncodingSupport = null

export function __resetCompressionFeatureCache() {
  cachedWebpEncodingSupport = null
}

export function fitImageWithin(width, height, maxEdge = ATHLETE_PHOTO_MAX_EDGE) {
  const safeWidth = Math.max(1, Number(width) || 1)
  const safeHeight = Math.max(1, Number(height) || 1)
  const longest = Math.max(safeWidth, safeHeight)
  if (longest <= maxEdge) return { width: safeWidth, height: safeHeight }
  const scale = maxEdge / longest
  return {
    width: Math.max(1, Math.round(safeWidth * scale)),
    height: Math.max(1, Math.round(safeHeight * scale)),
  }
}

function replaceExtension(fileName, extension) {
  const base = String(fileName ?? 'foto')
    .trim()
    .replace(/\.[^.]+$/, '')
  return `${base || 'foto'}.${extension}`
}

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

function normalizeEdgeFallback(entry, defaultQuality, defaultMinQuality) {
  if (typeof entry === 'number') {
    return {
      maxEdge: entry,
      quality: defaultQuality,
      minQuality: defaultMinQuality,
      qualityPasses: null,
    }
  }
  const passes = Array.isArray(entry?.qualityPasses) ? entry.qualityPasses : null
  const minFromPasses = passes?.length ? Math.min(...passes) : defaultMinQuality
  return {
    maxEdge: Number(entry?.maxEdge) || 320,
    quality: Number(entry?.quality) || defaultQuality,
    minQuality: Number(entry?.minQuality) || Math.min(defaultMinQuality, minFromPasses),
    qualityPasses: passes,
  }
}

function createCanvas(width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

function releaseCanvas(canvas) {
  if (!canvas) return
  try {
    canvas.width = 0
    canvas.height = 0
  } catch {
    // Algunos entornos mockeados no permiten reescribir dimensiones.
  }
}

function applyGrayscaleDocumentPass(context, width, height) {
  if (typeof context.getImageData !== 'function' || typeof context.putImageData !== 'function') {
    return false
  }
  try {
    const imageData = context.getImageData(0, 0, width, height)
    const data = imageData?.data
    if (!data) return false
    for (let i = 0; i < data.length; i += 4) {
      // Luminancia BT.601 con leve estiramiento de contraste para mejorar legibilidad de texto.
      const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
      const boosted = Math.max(0, Math.min(255, Math.round((luma - 128) * 1.12 + 128)))
      data[i] = boosted
      data[i + 1] = boosted
      data[i + 2] = boosted
    }
    context.putImageData(imageData, 0, 0)
    return true
  } catch {
    return false
  }
}

function drawSourceOnCanvas(source, width, height, { fillWhite = false, grayscale = false } = {}) {
  const canvas = createCanvas(width, height)
  const context = canvas.getContext('2d')
  if (!context) {
    releaseCanvas(canvas)
    return null
  }
  if ('imageSmoothingEnabled' in context) context.imageSmoothingEnabled = true
  if ('imageSmoothingQuality' in context) context.imageSmoothingQuality = 'high'
  if (fillWhite) {
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)
  }
  context.drawImage(source, 0, 0, width, height)
  if (grayscale) applyGrayscaleDocumentPass(context, width, height)
  return canvas
}

function toBlobRaw(canvas, mimeType, quality) {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((result) => resolve(result ?? null), mimeType, quality)
    } catch {
      resolve(null)
    }
  })
}

/**
 * Codifica en el MIME pedido verificando que el navegador realmente produjo ese
 * formato. En Safari/iOS `canvas.toBlob(cb, 'image/webp')` suele devolver un
 * `image/png` enorme sin fallar; si pasa eso, cae a `image/jpeg` real.
 */
async function encodeCanvasBlob(canvas, mimeType, quality) {
  if (mimeType === 'image/webp' && cachedWebpEncodingSupport !== false) {
    const blob = await toBlobRaw(canvas, 'image/webp', quality)
    const actualType = String(blob?.type || '').toLowerCase()
    if (blob && blob.size > 0 && (actualType === 'image/webp' || actualType === '')) {
      if (actualType === 'image/webp') cachedWebpEncodingSupport = true
      return { blob, type: 'image/webp', webpSupported: true }
    }
    // Safari / WebKit devolvió PNG o null al pedir WebP.
    cachedWebpEncodingSupport = false
    return { blob: null, type: 'image/webp', webpSupported: false }
  }

  const blob = await toBlobRaw(canvas, mimeType, quality)
  if (!blob || blob.size === 0) {
    return { blob: null, type: mimeType, webpSupported: cachedWebpEncodingSupport !== false }
  }
  const actualType = String(blob.type || mimeType).toLowerCase()
  return { blob, type: actualType || mimeType, webpSupported: cachedWebpEncodingSupport !== false }
}

export function canRasterizeInEnvironment() {
  if (typeof document === 'undefined') return false
  if (
    typeof navigator !== 'undefined' &&
    /jsdom/i.test(navigator.userAgent || '') &&
    typeof createImageBitmap !== 'function'
  ) {
    return false
  }
  try {
    const probe = document.createElement('canvas')
    const ctx = probe?.getContext?.('2d')
    releaseCanvas(probe)
    return Boolean(ctx)
  } catch {
    return false
  }
}

function isHeicLike(file) {
  const type = String(file?.type ?? '').toLowerCase()
  const name = String(file?.name ?? '')
  return type === 'image/heic' || type === 'image/heif' || /\.hei[cf]$/i.test(name)
}

/**
 * Detecta magic bytes de HEIC/HEIF (`ftypheic`, `ftypheix`, `ftypmif1`, `ftypmsf1`)
 * incluso si un teléfono renombró el archivo a `.jpg`.
 */
async function hasHeicMagicBytes(file) {
  if (!file || typeof file.slice !== 'function') return false
  try {
    const head = file.slice(0, 16)
    if (typeof head.arrayBuffer !== 'function') return false
    const bytes = new Uint8Array(await head.arrayBuffer())
    if (bytes.length < 12) return false
    const box = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7])
    if (box !== 'ftyp') return false
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase()
    return ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'heif'].includes(brand)
  } catch {
    return false
  }
}

async function defaultConvertHeicToJpeg(file) {
  // Usa el build `heic-to/csp` (pure JS, compatible con CSP sin unsafe-eval ni WASM)
  // cargado lazy solo cuando el navegador nativo no puede abrir un HEIC.
  const { heicTo } = await import('heic-to/csp')
  return heicTo({ blob: file, type: 'image/jpeg', quality: 0.9 })
}

async function tryCreateBitmapWithDownscale(file, { targetDecodeEdge = 2048 } = {}) {
  if (typeof createImageBitmap !== 'function') return null
  const isLarge = (Number(file?.size) || 0) > LARGE_IMAGE_DECODE_THRESHOLD_BYTES

  // Evitar retener un bitmap RGBA de 48 MP para una foto de perfil.
  const edge = Math.min(targetDecodeEdge, 2560)
  const resized = { resizeWidth: edge, resizeQuality: 'high', imageOrientation: 'from-image' }
  const attempts = isLarge
    ? [resized, { resizeHeight: edge, resizeQuality: 'medium' }, null]
    : [{ imageOrientation: 'from-image' }, null, resized]

  for (const options of attempts) {
    try {
      let bitmap = options ? await createImageBitmap(file, options) : await createImageBitmap(file)
      let scaled = Boolean(options?.resizeWidth || options?.resizeHeight)
      // Una captura muy vertical puede crecer al pedir sólo resizeWidth.
      // También cubre fotos de muchos megapíxeles que pesaban menos de 2 MB.
      if (bitmap.width * bitmap.height > 12 * 1024 * 1024) {
        const size = fitImageWithin(bitmap.width, bitmap.height, edge)
        bitmap.close?.()
        bitmap = await createImageBitmap(file, {
          ...resized,
          resizeWidth: size.width,
          resizeHeight: size.height,
        })
        scaled = true
      }
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          decoder: scaled ? 'bitmap-scaled' : 'bitmap',
          close: () => bitmap.close?.(),
        }
      }
      bitmap.close?.()
    } catch {
      // Algunos navegadores no admiten resize en createImageBitmap.
    }
  }
  return null
}

async function decodeViaImageElement(file, { timeoutMs = 8000 } = {}) {
  if (
    typeof Image !== 'function' ||
    typeof URL?.createObjectURL !== 'function' ||
    typeof Blob === 'undefined' ||
    !(file instanceof Blob)
  ) {
    return null
  }
  const isNativeJsdomImage =
    typeof navigator !== 'undefined' &&
    /jsdom/i.test(navigator.userAgent || '') &&
    /\[native code\]/.test(Function.prototype.toString.call(Image))
  if (isNativeJsdomImage) return null
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise((resolve, reject) => {
      const element = new Image()
      const timer = setTimeout(() => {
        element.onload = null
        element.onerror = null
        reject(new Error('Image decode timeout'))
      }, timeoutMs)
      const finish = (fn, value) => {
        clearTimeout(timer)
        element.onload = null
        element.onerror = null
        fn(value)
      }
      element.decoding = 'async'
      element.onload = () => finish(resolve, element)
      element.onerror = () => finish(reject, new Error('Image decode failed'))
      element.src = objectUrl
    })
    if (typeof img.decode === 'function') {
      try {
        await img.decode()
      } catch {
        // onload ya confirmó disponibilidad en varios browsers.
      }
    }
    const width = img.naturalWidth || img.width
    const height = img.naturalHeight || img.height
    if (width > 0 && height > 0) {
      return {
        source: img,
        width,
        height,
        decoder: 'img',
        close: () => {
          URL.revokeObjectURL(objectUrl)
        },
      }
    }
    URL.revokeObjectURL(objectUrl)
  } catch {
    URL.revokeObjectURL(objectUrl)
  }
  return null
}

/**
 * Decodifica una imagen intentando:
 * 1) `createImageBitmap` (con downscale nativo si pesa > 2 MB o si falla por memoria)
 * 2) `HTMLImageElement` + `URL.createObjectURL`
 * 3) Decodificador HEIC lazy (`heic-to/csp`) si el archivo es HEIC/HEIF y el
 *    navegador no lo soporta nativamente (Chrome/Edge/Firefox en Windows/Android).
 */
async function decodeImageSource(file, { targetDecodeEdge = 2048, heicConverter = null } = {}) {
  const fromBitmap = await tryCreateBitmapWithDownscale(file, { targetDecodeEdge })
  if (fromBitmap) return fromBitmap

  const looksHeic = isHeicLike(file) || (await hasHeicMagicBytes(file))
  const fromImg = await decodeViaImageElement(file, { timeoutMs: looksHeic ? 2000 : 8000 })
  if (fromImg) return fromImg

  if (looksHeic) {
    try {
      const convert = heicConverter ?? defaultConvertHeicToJpeg
      const jpegBlob = await convert(file)
      if (jpegBlob && jpegBlob.size > 0) {
        const decodedHeic =
          (await tryCreateBitmapWithDownscale(jpegBlob, { targetDecodeEdge })) ??
          (await decodeViaImageElement(jpegBlob))
        if (decodedHeic) {
          return { ...decodedHeic, decoder: 'heic' }
        }
      }
    } catch {
      // Si el archivo está corrupto o no es HEIC válido, devolvemos null para mostrar error claro.
    }
  }

  return null
}

/**
 * Busca la máxima calidad visual dentro de `targetMaxBytes` en una escala fija
 * usando búsqueda binaria acotada (máx. ~4-5 toBlob por escala).
 */
async function searchQualityAtScale(
  canvas,
  { mimeType, maxQuality, minQuality, targetMaxBytes, qualityPasses, counter },
) {
  const attempt = async (q) => {
    const clamped = Math.max(0.12, Math.min(0.95, Math.round(q * 100) / 100))
    counter.passes += 1
    const res = await encodeCanvasBlob(canvas, mimeType, clamped)
    if (!res.blob) return null
    return { blob: res.blob, type: res.type, quality: clamped }
  }

  const first = await attempt(maxQuality)
  if (!first) return null
  if (first.blob.size <= targetMaxBytes) return first

  // Si el caller pasó `qualityPasses` explícitos (uso legacy/tests), respetarlos
  // pero además probar `minQuality` si todavía queda arriba.
  if (Array.isArray(qualityPasses) && qualityPasses.length > 0) {
    let best = first
    for (const q of qualityPasses) {
      const pass = await attempt(q)
      if (pass && pass.blob.size < best.blob.size) best = pass
      if (best.blob.size <= targetMaxBytes) return best
    }
    if (minQuality < best.quality) {
      const low = await attempt(minQuality)
      if (low && low.blob.size < best.blob.size) best = low
    }
    return best
  }

  // Estrategia adaptativa: primero verificamos el piso `minQuality`.
  const low = await attempt(minQuality)
  if (!low) return first

  // Si ni en minQuality entra en el target, devolvemos el más liviano de los dos
  // para que el ciclo externo escale el lado largo sin gastar pasadas al pedo.
  if (low.blob.size > targetMaxBytes) {
    return low.blob.size <= first.blob.size ? low : first
  }

  // Entra en minQuality y excede en maxQuality -> búsqueda binaria (3 pasos)
  // para entregar la mayor nitidez posible dentro del presupuesto de bytes.
  let lo = low.quality
  let hi = first.quality
  let bestFitting = low
  for (let step = 0; step < 3; step += 1) {
    if (hi - lo < 0.05) break
    const mid = (lo + hi) / 2
    const probe = await attempt(mid)
    if (!probe) break
    if (probe.blob.size <= targetMaxBytes) {
      bestFitting = probe
      lo = probe.quality
    } else {
      hi = probe.quality
    }
  }
  return bestFitting
}

async function encodeAtScale(
  decoded,
  {
    maxEdge,
    preferredMime,
    quality,
    minQuality,
    targetMaxBytes,
    qualityPasses,
    grayscale = false,
    counter,
  },
) {
  const { width, height } = fitImageWithin(decoded.width, decoded.height, maxEdge)

  let best = null
  const preferWebp = preferredMime === 'image/webp' && cachedWebpEncodingSupport !== false

  if (preferWebp) {
    const webpCanvas = drawSourceOnCanvas(decoded.source, width, height, {
      fillWhite: false,
      grayscale,
    })
    if (webpCanvas) {
      try {
        const webpResult = await searchQualityAtScale(webpCanvas, {
          mimeType: 'image/webp',
          maxQuality: quality,
          minQuality,
          targetMaxBytes,
          qualityPasses,
          counter,
        })
        if (webpResult) best = { ...webpResult, width, height, grayscale }
      } finally {
        releaseCanvas(webpCanvas)
      }
    }
  }

  // Si WebP no está soportado, falló, o se pidió JPEG, o WebP excedió el target:
  // probamos JPEG real (con fondo blanco por si el origen tenía canal alpha).
  const needsJpeg = !best || preferredMime === 'image/jpeg' || best.blob.size > targetMaxBytes
  if (needsJpeg) {
    const jpegCanvas = drawSourceOnCanvas(decoded.source, width, height, {
      fillWhite: true,
      grayscale,
    })
    if (jpegCanvas) {
      try {
        const jpegResult = await searchQualityAtScale(jpegCanvas, {
          mimeType: 'image/jpeg',
          maxQuality: quality,
          minQuality,
          targetMaxBytes,
          qualityPasses,
          counter,
        })
        if (jpegResult && (!best || jpegResult.blob.size < best.blob.size)) {
          best = { ...jpegResult, width, height, grayscale }
        }
      } finally {
        releaseCanvas(jpegCanvas)
      }
    }
  }

  return best
}

function fileFromEncoded(file, encoded) {
  const extension = encoded.type === 'image/jpeg' ? 'jpg' : 'webp'
  return new File([encoded.blob], replaceExtension(file.name, extension), {
    type: encoded.type,
    lastModified: Date.now(),
  })
}

function buildMetrics({
  profile,
  originalBytes,
  compressedBytes,
  originalType,
  outputType,
  originalWidth,
  originalHeight,
  outputWidth,
  outputHeight,
  quality,
  passes,
  durationMs,
  decoder,
  grayscale = false,
  skipped,
  targetMaxBytes,
  hardMaxBytes,
}) {
  const safeOrig = Math.max(0, Number(originalBytes) || 0)
  const safeOut = Math.max(0, Number(compressedBytes) || 0)
  const savedBytes = Math.max(0, safeOrig - safeOut)
  const savedPercent = safeOrig > 0 ? Math.round((savedBytes / safeOrig) * 1000) / 10 : 0
  const compressionRatio = safeOrig > 0 ? Math.round((safeOut / safeOrig) * 1000) / 1000 : 1
  return {
    profile,
    originalBytes: safeOrig,
    compressedBytes: safeOut,
    savedBytes,
    savedPercent,
    compressionRatio,
    originalType: originalType || '',
    outputType: outputType || '',
    originalWidth: originalWidth ?? null,
    originalHeight: originalHeight ?? null,
    outputWidth: outputWidth ?? null,
    outputHeight: outputHeight ?? null,
    quality: quality ?? null,
    grayscale,
    passes,
    durationMs: Math.max(0, Math.round(durationMs)),
    decoder,
    webpSupported: cachedWebpEncodingSupport !== false,
    skipped,
    withinTarget: targetMaxBytes != null ? safeOut <= targetMaxBytes : true,
    withinHardLimit: hardMaxBytes != null ? safeOut <= hardMaxBytes : true,
  }
}

/**
 * Achica y convierte una imagen antes de subir a Storage, devolviendo `{ file, metrics }`.
 * - Soporta fotos gigantes (48–200 MP) con downscale nativo para no agotar RAM.
 * - Soporta HEIC/HEIF universalmente con fallback lazy `heic-to/csp`.
 * - Verifica soporte real de WebP (evita el bug de Safari/iOS que devuelve PNG).
 * - Usa búsqueda binaria de calidad, escalado progresivo y rescate en escala de
 *   grises para documentos antes de perder legibilidad.
 */
export async function compressImageWithMetrics(
  file,
  {
    profile = 'athlete_photo',
    maxEdge = ATHLETE_PHOTO_MAX_EDGE,
    quality = ATHLETE_PHOTO_WEBP_QUALITY,
    minQuality = 0.28,
    mimeType = 'image/webp',
    targetMaxBytes = ATHLETE_PHOTO_TARGET_MAX_BYTES,
    skipUnderBytes = SKIP_IF_ALREADY_UNDER_BYTES,
    qualityPasses = null,
    hardMaxBytes = ATHLETE_PHOTO_HARD_MAX_BYTES,
    edgeFallbacks = COMPRESSION_PROFILES.athlete_photo.edgeFallbacks,
    allowGrayscaleRescue = false,
    allowedOutputTypes = STORED_DOCUMENT_IMAGE_TYPES,
    heicConverter = null,
  } = {},
) {
  const startedAt = nowMs()
  const originalType = String(file?.type ?? '').toLowerCase()
  const originalBytes = Number(file?.size) || 0

  const passthrough = (decoder = 'none', skipped = true, dims = null) => {
    const metrics = buildMetrics({
      profile,
      originalBytes,
      compressedBytes: originalBytes,
      originalType,
      outputType: originalType,
      originalWidth: dims?.width ?? null,
      originalHeight: dims?.height ?? null,
      outputWidth: dims?.width ?? null,
      outputHeight: dims?.height ?? null,
      quality: null,
      passes: 0,
      durationMs: nowMs() - startedAt,
      decoder,
      skipped,
      targetMaxBytes,
      hardMaxBytes,
    })
    recordCompressionMetrics(file, metrics)
    return { file, metrics }
  }

  if (!originalType.startsWith('image/')) return passthrough('none', true)

  // Evita recomprimir dos veces el mismo archivo ya preparado para este perfil.
  const existingMetrics = getCompressionMetrics(file)
  if (
    existingMetrics &&
    existingMetrics.profile === profile &&
    existingMetrics.withinHardLimit &&
    allowedOutputTypes.has(originalType)
  ) {
    return { file, metrics: existingMetrics }
  }

  if (!canRasterizeInEnvironment()) return passthrough('none', false)

  const decoded = await decodeImageSource(file, {
    targetDecodeEdge: Math.max(maxEdge * 2, 1024),
    heicConverter,
  })
  if (!decoded) {
    if (['athlete_photo', 'athlete_document', 'staff_application'].includes(profile)) {
      if (isHeicLike(file)) {
        throwDocumentError(ATHLETE_DOCUMENT_HEIC_UNSUPPORTED_MESSAGE, 'DOCUMENT_HEIC_UNSUPPORTED')
      }
      throwDocumentError(ATHLETE_DOCUMENT_UNREADABLE_MESSAGE, 'DOCUMENT_UNREADABLE')
    }
    return passthrough('none', false)
  }

  const mustConvert = !allowedOutputTypes.has(originalType)
  const counter = { passes: 0 }

  try {
    const alreadySmallEnough =
      !mustConvert &&
      originalType === mimeType &&
      decoded.width <= maxEdge &&
      decoded.height <= maxEdge &&
      originalBytes <= skipUnderBytes &&
      (hardMaxBytes == null || originalBytes <= hardMaxBytes)
    if (alreadySmallEnough) {
      return passthrough(decoded.decoder, true, { width: decoded.width, height: decoded.height })
    }

    const passes = [
      {
        maxEdge,
        quality,
        minQuality,
        qualityPasses,
      },
    ]
    for (const fallback of edgeFallbacks ?? []) {
      const normalized = normalizeEdgeFallback(fallback, quality, minQuality)
      if (normalized.maxEdge < maxEdge) passes.push(normalized)
    }

    if (hardMaxBytes != null && passes.length > 0) {
      const smallestEdge = passes[passes.length - 1].maxEdge
      if (smallestEdge > 320) {
        passes.push({
          maxEdge: 320,
          quality: Math.min(0.45, quality),
          minQuality: 0.16,
          qualityPasses: null,
        })
      }
    }

    let best = null
    const stopLimit = hardMaxBytes != null ? Math.min(targetMaxBytes, hardMaxBytes) : targetMaxBytes

    for (const pass of passes) {
      const encoded = await encodeAtScale(decoded, {
        maxEdge: pass.maxEdge,
        preferredMime: mimeType,
        quality: pass.quality,
        minQuality: pass.minQuality,
        targetMaxBytes,
        qualityPasses: pass.qualityPasses,
        counter,
      })
      if (encoded && (!best || encoded.blob.size < best.blob.size)) {
        best = encoded
      }
      if (best && best.blob.size <= stopLimit) break
      // No sacrificar texto del DNI para perseguir el objetivo si ya entra.
      if (profile === 'athlete_document' && pass.maxEdge <= 1024 && best?.blob.size <= hardMaxBytes) break
      if (hardMaxBytes == null && best) break
    }

    // Rescate inteligente para documentos (DNI, certificados, comprobantes):
    // antes de destruir la resolución por debajo de 320px, probamos escala de
    // grises a mayor resolución (960 → 720 → 540) donde el texto sigue súper nítido.
    if (hardMaxBytes != null && allowGrayscaleRescue && best && best.blob.size > hardMaxBytes) {
      for (const grayEdge of [960, 720, 540, 400]) {
        const gray = await encodeAtScale(decoded, {
          maxEdge: Math.min(grayEdge, maxEdge),
          preferredMime: mimeType,
          quality: 0.45,
          minQuality: 0.18,
          targetMaxBytes: hardMaxBytes,
          qualityPasses: null,
          grayscale: true,
          counter,
        })
        if (gray && gray.blob.size < best.blob.size) {
          best = gray
        }
        if (best.blob.size <= hardMaxBytes) break
      }
    }

    // Último recurso extremo si todavía excede hardMaxBytes.
    if (hardMaxBytes != null && best && best.blob.size > hardMaxBytes) {
      for (const rescueEdge of [280, 220, 180]) {
        const emergency = await encodeAtScale(decoded, {
          maxEdge: rescueEdge,
          preferredMime: 'image/jpeg',
          quality: 0.28,
          minQuality: 0.12,
          targetMaxBytes: hardMaxBytes,
          qualityPasses: null,
          grayscale: allowGrayscaleRescue,
          counter,
        })
        if (emergency && emergency.blob.size < best.blob.size) {
          best = emergency
        }
        if (best.blob.size <= hardMaxBytes) break
      }
    }

    const shouldUseBest =
      Boolean(best && best.blob.size > 0) &&
      (mustConvert ||
        best.blob.size < originalBytes ||
        (hardMaxBytes != null && originalBytes > hardMaxBytes && best.blob.size <= hardMaxBytes))

    if (!shouldUseBest) {
      return passthrough(decoded.decoder, false, { width: decoded.width, height: decoded.height })
    }

    const outputFile = fileFromEncoded(file, best)
    const metrics = buildMetrics({
      profile,
      originalBytes,
      compressedBytes: outputFile.size,
      originalType,
      outputType: outputFile.type,
      originalWidth: decoded.width,
      originalHeight: decoded.height,
      outputWidth: best.width,
      outputHeight: best.height,
      quality: best.quality,
      grayscale: Boolean(best.grayscale),
      passes: counter.passes,
      durationMs: nowMs() - startedAt,
      decoder: decoded.decoder,
      skipped: false,
      targetMaxBytes,
      hardMaxBytes,
    })
    recordCompressionMetrics(outputFile, metrics)
    return { file: outputFile, metrics }
  } finally {
    decoded.close?.()
  }
}

/**
 * Compatibilidad con todos los callers existentes: devuelve el `File` preparado
 * y deja sus métricas accesibles vía `getCompressionMetrics(result)`.
 */
export async function compressImageFile(file, options = {}) {
  const { file: prepared } = await compressImageWithMetrics(file, options)
  return prepared
}

/**
 * Comprobante de transferencia / documentación staff:
 * - Imágenes: achica cualquier tamaño/formato a WebP/JPEG dentro del presupuesto.
 * - PDFs: si ya entra en `maxBytes` lo deja intacto; si pesa más lo comprime
 *   automáticamente (1 pág. → imagen nítida, multi-página → PDF liviano).
 */
export async function compressPaymentProofFile(
  file,
  {
    profile = 'payment_proof',
    maxBytes = 2 * 1024 * 1024,
    hardMaxBytes = PAYMENT_PROOF_HARD_MAX_BYTES,
    targetMaxBytes = PAYMENT_PROOF_TARGET_MAX_BYTES,
    maxEdge = PAYMENT_PROOF_MAX_EDGE,
    preferImageForSinglePage = true,
    pdfCompressor = null,
  } = {},
) {
  if (file?.type === 'application/pdf') {
    if (file.size <= maxBytes) return file
    const compressPdf = pdfCompressor ?? (await import('./compressPdfFile.js')).compressPdfFile
    const outcome = await compressPdf(file, {
      profile,
      maxBytes,
      hardMaxBytes: Math.min(hardMaxBytes, maxBytes),
      targetMaxBytes,
      maxEdge,
      preferImageForSinglePage,
    })
    return outcome?.file ?? file
  }
  if (!file?.type?.startsWith('image/')) return file
  return compressImageFile(file, COMPRESSION_PROFILES[profile] ?? COMPRESSION_PROFILES.payment_proof)
}

/** Foto de producto de tienda: WebP/JPEG ≤ ~280 KB, lado largo ≤ 1200. */
export async function compressShopProductImage(file) {
  if (!file?.type?.startsWith('image/')) return file
  return compressImageFile(file, COMPRESSION_PROFILES.shop_product)
}

function throwDocumentError(message, code, metrics = null) {
  const error = new Error(message)
  error.code = code
  if (metrics) error.metrics = metrics
  throw error
}

/**
 * DNI / certificado / autorización:
 * - Imágenes: achica cualquier tamaño/formato (incluyendo HEIC en Chrome/Windows)
 *   buscando ~120 KB (tope duro 400 KB) con rescate en escala de grises.
 * - PDFs: si ya entra en 400 KB lo deja intacto; si supera 400 KB lo comprime
 *   automáticamente (1 pág. → WebP/JPEG nítido; multi-página → PDF liviano).
 */
export async function compressAthleteDocumentFile(file, { pdfCompressor = null } = {}) {
  if (file?.type === 'application/pdf') {
    if (file.size <= ATHLETE_DOCUMENT_PDF_MAX_BYTES) {
      return file
    }
    const compressPdf =
      pdfCompressor ?? (await import('./compressPdfFile.js')).compressPdfFile
    const outcome = await compressPdf(file, {
      profile: 'athlete_document',
      maxBytes: ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES,
      hardMaxBytes: ATHLETE_DOCUMENT_HARD_MAX_BYTES,
      targetMaxBytes: ATHLETE_DOCUMENT_TARGET_MAX_BYTES,
      maxEdge: ATHLETE_DOCUMENT_MAX_EDGE,
      preferImageForSinglePage: true,
    })
    if (outcome?.file && outcome.file.size <= ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES) {
      return outcome.file
    }
    throwDocumentError(
      ATHLETE_DOCUMENT_PDF_TOO_LARGE_MESSAGE,
      'DOCUMENT_PDF_TOO_LARGE',
      outcome?.metrics ?? null,
    )
  }
  if (!file?.type?.startsWith('image/')) return file

  const { file: prepared, metrics } = await compressImageWithMetrics(
    file,
    COMPRESSION_PROFILES.athlete_document,
  )

  if (
    STORED_DOCUMENT_IMAGE_TYPES.has(prepared.type) &&
    prepared.size <= ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES
  ) {
    return prepared
  }
  if (isHeicLike(file)) {
    throwDocumentError(
      ATHLETE_DOCUMENT_HEIC_UNSUPPORTED_MESSAGE,
      'DOCUMENT_HEIC_UNSUPPORTED',
      metrics,
    )
  }
  if (!STORED_DOCUMENT_IMAGE_TYPES.has(prepared.type)) {
    throwDocumentError(ATHLETE_DOCUMENT_UNREADABLE_MESSAGE, 'DOCUMENT_UNREADABLE', metrics)
  }
  throwDocumentError(
    ATHLETE_DOCUMENT_STILL_TOO_LARGE_MESSAGE,
    'DOCUMENT_STILL_TOO_LARGE',
    metrics,
  )
}
