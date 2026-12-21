import { ApiError, apiPost } from '../lib/api.js'
import { compressPaymentProofFile } from '../lib/compressImageFile.js'
import { MAX_PROOF_UPLOAD_BYTES, proofSourceLimit } from '../lib/proofFileLimits.js'
import { getSupabaseClient, isSupabaseConfigured } from '../lib/supabaseClient.js'
import {
  normalizeMobileUpload,
  uploadStorageName,
  isHeicLikeFile,
  reportUploadCompressionIssue,
  resolveUploadFileType,
  STORED_DOCUMENT_MIME_TYPES,
  UPLOAD_DOCUMENT_ACCEPT,
} from '../lib/uploadFileUtils.js'

/**
 * athleteProofService.js — PLU ARG
 *
 * Comprobante de transferencia de una orden de afiliación o inscripción.
 * Las imágenes se comprimen antes de subir (mismo criterio que entradas y
 * retratos): el tope de 2 MB se controla sobre el archivo ya comprimido, no
 * sobre la foto original de la cámara (3–8 MB). El PDF se comprime si supera ese tope.
 */

const PROOF_BUCKET = 'athlete-payment-proofs'
export const ATHLETE_PROOF_FILE_ACCEPT = UPLOAD_DOCUMENT_ACCEPT

export function validateAthletePaymentProofFile(file) {
  if (!file) return { error: 'Seleccioná un archivo.' }
  if (file.size === 0) return { error: 'El archivo está vacío. Elegí otro o sacá una foto.' }
  const contentType = resolveUploadFileType(file, { allowPdf: true })
  if (!contentType) {
    return { error: 'Formato no admitido. Usá JPG, PNG, WEBP o PDF.' }
  }
  const limit = proofSourceLimit({ ...file, type: contentType })
  if (file.size > limit) {
    if (contentType === 'application/pdf') {
      return {
        error: 'El PDF es demasiado grande para procesarlo (máx. 100 MB). Probá sacándole una captura.',
        code: 'PROOF_PDF_TOO_LARGE',
      }
    }
    return {
      error: 'La imagen es demasiado pesada para procesarla (máx. 200 MB). Probá con una captura.',
      code: 'PROOF_INTAKE_TOO_LARGE',
    }
  }
  return { ok: true, contentType }
}

export async function uploadAthletePaymentProof(orderId, file) {
  file = await normalizeMobileUpload(file)
  const validation = validateAthletePaymentProofFile(file)
  if (validation.error) {
    if (validation.code) {
      reportUploadCompressionIssue({
        profile: 'athlete_proof',
        code: validation.code,
        file,
        limitBytes:
          validation.code === 'PROOF_PDF_TOO_LARGE'
            ? MAX_PROOF_UPLOAD_BYTES
            : proofSourceLimit(file),
      })
    }
    throw new ApiError(validation.error, { status: 400 })
  }

  if (!isSupabaseConfigured) {
    throw new ApiError(
      'Supabase no está configurado. No se puede subir el comprobante en este entorno.',
      { status: 503 },
    )
  }

  const prepared = await compressPaymentProofFile(file)

  if (!STORED_DOCUMENT_MIME_TYPES.has(prepared.type)) {
    const isHeic = isHeicLikeFile(file)
    reportUploadCompressionIssue({
      profile: 'athlete_proof',
      code: isHeic ? 'PROOF_HEIC_UNSUPPORTED' : 'PROOF_UNREADABLE',
      file,
      prepared,
      limitBytes: MAX_PROOF_UPLOAD_BYTES,
    })
    throw new ApiError(
      isHeic
        ? 'Mandalo en JPG o sacá una captura. El formato HEIC de iPhone no pudo convertirse.'
        : 'No pudimos leer esa imagen. Proba con JPG, PNG o una captura.',
      { status: 400 },
    )
  }

  if (prepared.size > MAX_PROOF_UPLOAD_BYTES) {
    reportUploadCompressionIssue({
      profile: 'athlete_proof',
      code: 'PROOF_STILL_TOO_LARGE',
      file,
      prepared,
      limitBytes: MAX_PROOF_UPLOAD_BYTES,
    })
    throw new ApiError('El archivo supera el límite de 2 MB. Probá con una captura de pantalla.', {
      status: 400,
    })
  }

  const supabase = await getSupabaseClient()
  const upload = await apiPost(`/api/athletes/me/payment-orders/${orderId}/proof-upload`, {
    fileName: uploadStorageName(prepared),
    contentType: prepared.type,
    size: prepared.size,
  })
  const { error: uploadError } = await supabase.storage
    .from(PROOF_BUCKET)
    .uploadToSignedUrl(upload.path, upload.token, prepared, {
      contentType: prepared.type,
      cacheControl: '3600',
    })

  if (uploadError) {
    throw new ApiError(uploadError.message ?? 'No se pudo subir el comprobante.', { status: 400 })
  }

  return { storagePath: upload.path }
}

export { PROOF_BUCKET }
