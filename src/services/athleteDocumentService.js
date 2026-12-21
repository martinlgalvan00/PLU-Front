import { ApiError, apiGet, apiPost } from '../lib/api.js'
import { compressAthleteDocumentFile, getCompressionMetrics } from '../lib/compressImageFile.js'
import { getSupabaseClient, isSupabaseConfigured } from '../lib/supabaseClient.js'
import {
  ensureFileContentType,
  reportUploadCompressionIssue,
  resolveUploadFileType,
  STORED_DOCUMENT_MIME_TYPES,
  UPLOAD_DOCUMENT_ACCEPT,
} from '../lib/uploadFileUtils.js'
import {
  ATHLETE_DOCUMENT_BUCKET,
  ATHLETE_DOCUMENT_HEIC_UNSUPPORTED_MESSAGE,
  ATHLETE_DOCUMENT_INTAKE_MAX_BYTES,
  ATHLETE_DOCUMENT_INTAKE_TOO_LARGE_MESSAGE,
  ATHLETE_DOCUMENT_PDF_INTAKE_MAX_BYTES,
  ATHLETE_DOCUMENT_PDF_TOO_LARGE_MESSAGE,
  ATHLETE_DOCUMENT_STILL_TOO_LARGE_MESSAGE,
  ATHLETE_DOCUMENT_UNREADABLE_MESSAGE,
  ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES,
} from '../lib/athleteDocuments.js'

export const ATHLETE_DOCUMENT_FILE_ACCEPT = UPLOAD_DOCUMENT_ACCEPT

/** Evita recomprimir dos veces cuando la UI prepara antes de confirmar y luego sube. */
const preparedDocuments = new WeakSet()

function sanitizeFileName(name) {
  return String(name ?? 'documento')
    .trim()
    .replace(/[^\w.\-()+ ]/g, '_')
    .slice(0, 120)
}

/**
 * Algunos teléfonos entregan la foto con `type` vacío. El nombre alcanza
 * para saber si es JPG, PNG, WEBP, GIF, BMP, AVIF, HEIC o PDF.
 * HEIC se acepta acá y se convierte al comprimir, si el navegador puede abrirlo.
 */
export function athleteDocumentContentType(file) {
  return resolveUploadFileType(file, { allowPdf: true })
}

export function validateAthleteDocumentFile(file) {
  if (!file) return { error: 'Seleccioná un archivo.' }
  const contentType = athleteDocumentContentType(file)
  if (!contentType) {
    return { error: 'Formato no admitido. Usá JPG, PNG, WEBP o PDF.' }
  }
  if (contentType === 'application/pdf') {
    if (file.size > ATHLETE_DOCUMENT_PDF_INTAKE_MAX_BYTES) {
      return {
        error: ATHLETE_DOCUMENT_PDF_TOO_LARGE_MESSAGE,
        code: 'DOCUMENT_PDF_TOO_LARGE',
      }
    }
    return { ok: true, contentType }
  }
  if (file.size > ATHLETE_DOCUMENT_INTAKE_MAX_BYTES) {
    return {
      error: ATHLETE_DOCUMENT_INTAKE_TOO_LARGE_MESSAGE,
      code: 'DOCUMENT_INTAKE_TOO_LARGE',
    }
  }
  return { ok: true, contentType }
}

export async function prepareAthleteDocumentFile(file) {
  const validation = validateAthleteDocumentFile(file)
  if (validation.error) {
    if (validation.code) {
      reportUploadCompressionIssue({
        profile: 'athlete_document',
        code: validation.code,
        file,
        limitBytes:
          validation.code === 'DOCUMENT_PDF_TOO_LARGE'
            ? ATHLETE_DOCUMENT_PDF_INTAKE_MAX_BYTES
            : ATHLETE_DOCUMENT_INTAKE_MAX_BYTES,
      })
    }
    return { error: validation.error }
  }

  if (
    preparedDocuments.has(file) &&
    STORED_DOCUMENT_MIME_TYPES.has(validation.contentType) &&
    file.size <= ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES
  ) {
    return {
      ok: true,
      file,
      contentType: validation.contentType,
      metrics: getCompressionMetrics(file),
    }
  }

  try {
    const normalized = ensureFileContentType(file, validation.contentType)
    const prepared = await compressAthleteDocumentFile(normalized)
    const metrics = getCompressionMetrics(prepared)
    if (!STORED_DOCUMENT_MIME_TYPES.has(prepared.type)) {
      reportUploadCompressionIssue({
        profile: 'athlete_document',
        code: 'DOCUMENT_UNREADABLE',
        file,
        prepared,
        metrics,
        limitBytes: ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES,
      })
      return { error: ATHLETE_DOCUMENT_UNREADABLE_MESSAGE }
    }
    if (prepared.size > ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES) {
      reportUploadCompressionIssue({
        profile: 'athlete_document',
        code: 'DOCUMENT_STILL_TOO_LARGE',
        file,
        prepared,
        metrics,
        limitBytes: ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES,
      })
      return { error: ATHLETE_DOCUMENT_STILL_TOO_LARGE_MESSAGE }
    }
    if (prepared && typeof prepared === 'object') preparedDocuments.add(prepared)
    return { ok: true, file: prepared, contentType: prepared.type, metrics }
  } catch (error) {
    const code = error?.code || 'DOCUMENT_STILL_TOO_LARGE'
    reportUploadCompressionIssue({
      profile: 'athlete_document',
      code,
      file,
      metrics: error?.metrics ?? null,
      limitBytes: ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES,
    })
    if (code === 'DOCUMENT_HEIC_UNSUPPORTED') {
      return { error: ATHLETE_DOCUMENT_HEIC_UNSUPPORTED_MESSAGE }
    }
    return {
      error: error?.message || ATHLETE_DOCUMENT_STILL_TOO_LARGE_MESSAGE,
    }
  }
}

export async function uploadAthleteDocument(kind, file) {
  const preparation = await prepareAthleteDocumentFile(file)
  if (preparation.error) {
    throw new ApiError(preparation.error, { status: 400 })
  }
  if (!isSupabaseConfigured) {
    throw new ApiError('Supabase no está configurado. No se puede subir el documento.', {
      status: 503,
    })
  }

  const prepared = preparation.file

  const supabase = await getSupabaseClient()
  const upload = await apiPost('/api/athletes/me/documents/upload-url', {
    kind,
    fileName: sanitizeFileName(prepared.name),
    contentType: prepared.type,
    size: prepared.size,
  })
  if (!upload?.path || !upload?.token) {
    throw new ApiError('No se pudo preparar la carga del documento.', { status: 502 })
  }

  const { error: uploadError } = await supabase.storage
    .from(ATHLETE_DOCUMENT_BUCKET)
    .uploadToSignedUrl(upload.path, upload.token, prepared, {
      contentType: prepared.type,
      cacheControl: '3600',
    })

  if (uploadError) {
    throw new ApiError(uploadError.message ?? 'No se pudo subir el documento.', { status: 400 })
  }

  const { document } = await apiPost('/api/athletes/me/documents', {
    kind,
    storagePath: upload.path,
    contentType: prepared.type,
    sizeBytes: prepared.size,
    originalName: sanitizeFileName(file.name),
  })

  return { document, storagePath: upload.path, metrics: preparation.metrics ?? null }
}

function withDocumentVersion(path, version) {
  const stamp = String(version ?? '').trim()
  if (!stamp) return path
  return `${path}?v=${encodeURIComponent(stamp)}`
}

export function athleteDocumentUrl(kind, version = null) {
  return withDocumentVersion(`/api/athletes/me/documents/${encodeURIComponent(kind)}`, version)
}

export function adminAthleteDocumentUrl(athleteId, kind, version = null) {
  return withDocumentVersion(
    `/api/athletes/admin/${encodeURIComponent(athleteId)}/documents/${encodeURIComponent(kind)}`,
    version,
  )
}

export async function listAthleteDocuments() {
  return apiGet('/api/athletes/me/documents')
}
