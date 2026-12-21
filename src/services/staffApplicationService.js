import { ApiError, apiGet, apiPost } from '../lib/api.js'
import { compressPaymentProofFile } from '../lib/compressImageFile.js'
import { MAX_STAFF_UPLOAD_BYTES, staffSourceLimit } from '../lib/proofFileLimits.js'
import { getSupabaseClient, isSupabaseConfigured } from '../lib/supabaseClient.js'
import {
  ensureFileContentType,
  isHeicLikeFile,
  reportUploadCompressionIssue,
  resolveUploadFileType,
  STORED_DOCUMENT_MIME_TYPES,
  UPLOAD_DOCUMENT_ACCEPT,
} from '../lib/uploadFileUtils.js'

/**
 * staffApplicationService.js — PLU ARG
 *
 * Postulación al Cuerpo de Staff: dos archivos (foto de perfil, certificado
 * de antecedentes) suben directo a Storage con una URL firmada que emite el
 * backend, mismo circuito que `athleteProofService.js`. Las imágenes se
 * comprimen client-side antes de subir (aceptan hasta 25 MB de origen y se
 * controlan contra 5 MB ya comprimidas); el certificado en PDF mantiene 5 MB.
 */

const MAX_FILE_BYTES = MAX_STAFF_UPLOAD_BYTES
export const STAFF_APPLICATION_FILE_ACCEPT = UPLOAD_DOCUMENT_ACCEPT

function sanitizeFileName(name) {
  return String(name ?? 'archivo')
    .trim()
    .replace(/[^\w.\-()+ ]/g, '_')
    .slice(0, 120)
}

export function validateStaffApplicationFile(file) {
  if (!file) return { error: 'Seleccioná un archivo.' }
  const contentType = resolveUploadFileType(file, { allowPdf: true })
  if (!contentType) {
    return { error: 'Formato no admitido. Usá JPG, PNG, WEBP o PDF.' }
  }
  const limit = staffSourceLimit({ ...file, type: contentType })
  if (file.size > limit) {
    if (contentType === 'application/pdf') {
      return {
        error: 'El PDF es demasiado grande para procesarlo (máx. 100 MB). Probá con una foto o captura.',
        code: 'STAFF_PDF_TOO_LARGE',
      }
    }
    return {
      error: 'La imagen es demasiado pesada para procesarla (máx. 200 MB).',
      code: 'STAFF_INTAKE_TOO_LARGE',
    }
  }
  return { ok: true, contentType }
}

export async function uploadStaffApplicationFile(purpose, file) {
  const validation = validateStaffApplicationFile(file)
  if (validation.error) {
    if (validation.code) {
      reportUploadCompressionIssue({
        profile: 'staff_application',
        code: validation.code,
        file,
        limitBytes: MAX_FILE_BYTES,
      })
    }
    throw new ApiError(validation.error, { status: 400 })
  }
  if (!isSupabaseConfigured) {
    throw new ApiError('Supabase no está configurado. No se puede subir el archivo.', {
      status: 503,
    })
  }

  // `compressPaymentProofFile` optimiza tanto fotos grandes como PDFs pesados (> 5 MB).
  const normalized = ensureFileContentType(file, validation.contentType)
  const prepared = await compressPaymentProofFile(normalized, {
    profile: 'staff_application',
    maxBytes: MAX_FILE_BYTES,
    hardMaxBytes: 4500 * 1024,
    targetMaxBytes: 420 * 1024,
  })

  if (!STORED_DOCUMENT_MIME_TYPES.has(prepared.type)) {
    const isHeic = isHeicLikeFile(file)
    reportUploadCompressionIssue({
      profile: 'staff_application',
      code: isHeic ? 'STAFF_HEIC_UNSUPPORTED' : 'STAFF_UNREADABLE',
      file,
      prepared,
      limitBytes: MAX_FILE_BYTES,
    })
    throw new ApiError(
      isHeic
        ? 'Mandalo en JPG o sacá una captura. El formato HEIC de iPhone no pudo convertirse.'
        : 'No pudimos leer esa imagen. Proba con JPG, PNG o PDF.',
      { status: 400 },
    )
  }

  if (prepared.size > MAX_FILE_BYTES) {
    reportUploadCompressionIssue({
      profile: 'staff_application',
      code: 'STAFF_STILL_TOO_LARGE',
      file,
      prepared,
      limitBytes: MAX_FILE_BYTES,
    })
    throw new ApiError('El archivo supera el límite de 5 MB después de comprimirlo.', {
      status: 400,
    })
  }

  const supabase = await getSupabaseClient()
  const upload = await apiPost('/api/athletes/me/staff-applications/upload-url', {
    purpose,
    fileName: sanitizeFileName(prepared.name),
    contentType: prepared.type,
    size: prepared.size,
  })
  const { error: uploadError } = await supabase.storage
    .from('staff-application-documents')
    .uploadToSignedUrl(upload.path, upload.token, prepared, {
      contentType: prepared.type,
      cacheControl: '3600',
    })

  if (uploadError) {
    throw new ApiError(uploadError.message ?? 'No se pudo subir el archivo.', { status: 400 })
  }

  return { storagePath: upload.path }
}

export async function submitStaffApplication(payload) {
  return apiPost('/api/athletes/me/staff-applications', payload)
}

export async function listStaffApplications({ status = null, limit = 50 } = {}) {
  const params = new URLSearchParams()
  if (status) params.set('status', status)
  if (limit) params.set('limit', String(limit))
  const query = params.toString()
  const result = await apiGet(`/api/athletes/admin/staff-applications${query ? `?${query}` : ''}`)
  return result?.applications ?? []
}

export async function reviewStaffApplication(applicationId, { status, notes }) {
  return apiPost(`/api/athletes/admin/staff-applications/${applicationId}/review`, {
    status,
    notes,
  })
}
