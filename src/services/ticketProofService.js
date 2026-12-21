import { ApiError, apiPost } from '../lib/api.js'
import { compressPaymentProofFile } from '../lib/compressImageFile.js'
import { MAX_PROOF_UPLOAD_BYTES, proofSourceLimit } from '../lib/proofFileLimits.js'
import { getSupabaseClient, isSupabaseConfigured } from '../lib/supabaseClient.js'
import {
  ensureFileContentType,
  isHeicLikeFile,
  reportUploadCompressionIssue,
  resolveUploadFileType,
  STORED_DOCUMENT_MIME_TYPES,
  UPLOAD_DOCUMENT_ACCEPT,
} from '../lib/uploadFileUtils.js'

const PROOF_BUCKET = 'ticket-payment-proofs'
export const TICKET_PROOF_FILE_ACCEPT = UPLOAD_DOCUMENT_ACCEPT

function sanitizeFileName(name) {
  return String(name ?? 'comprobante')
    .trim()
    .replace(/[^\w.\-()+ ]/g, '_')
    .slice(0, 120)
}

export function validateTicketPaymentProofFile(file) {
  if (!file) return { error: 'Seleccioná un archivo.' }
  const contentType = resolveUploadFileType(file, { allowPdf: true })
  if (!contentType) {
    return { error: 'Formato no admitido. Usá JPG, PNG, WEBP o PDF.' }
  }
  const limit = proofSourceLimit({ ...file, type: contentType })
  if (file.size > limit) {
    if (contentType === 'application/pdf') {
      return {
        error: 'El PDF es demasiado grande para procesarlo (máx. 100 MB). Probá con una captura de pantalla.',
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

async function prepareProofFile(file, contentType, profile = 'ticket_proof') {
  const normalized = ensureFileContentType(file, contentType)
  const prepared = await compressPaymentProofFile(normalized)
  const preparedType = resolveUploadFileType(prepared, { allowPdf: true }) || prepared.type
  if (preparedType && !STORED_DOCUMENT_MIME_TYPES.has(preparedType)) {
    const isHeic = isHeicLikeFile(file)
    reportUploadCompressionIssue({
      profile,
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
      profile,
      code: 'PROOF_STILL_TOO_LARGE',
      file,
      prepared,
      limitBytes: MAX_PROOF_UPLOAD_BYTES,
    })
    throw new ApiError('El archivo supera el límite de 2 MB. Probá con una captura de pantalla.', {
      status: 400,
    })
  }
  return prepared
}

export async function uploadTicketPaymentProof(orderId, accessToken, file) {
  const validation = validateTicketPaymentProofFile(file)
  if (validation.error) {
    if (validation.code) {
      reportUploadCompressionIssue({
        profile: 'ticket_proof',
        code: validation.code,
        file,
        limitBytes: MAX_PROOF_UPLOAD_BYTES,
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

  const prepared = await prepareProofFile(file, validation.contentType, 'ticket_proof')
  const supabase = await getSupabaseClient()
  const upload = await apiPost(`/api/tickets/orders/${orderId}/proof-upload`, {
    accessToken,
    fileName: sanitizeFileName(prepared.name),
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

/**
 * Venta en puerta: valida y comprime la foto ANTES de crear la orden, así un
 * archivo que no sirve no deja una venta a medias.
 */
const preparedProofs = new WeakMap()

/**
 * Una sola compresión por archivo: la hoja la arranca apenas se elige la foto
 * y, al tocar "Habilitar", la venta reusa el mismo resultado en vez de
 * comprimir de nuevo con la persona esperando. Una falla no queda guardada.
 */
export function prepareDoorSaleProof(file) {
  const validation = validateTicketPaymentProofFile(file)
  if (validation.error) {
    return Promise.reject(new ApiError(validation.error, { status: 400 }))
  }
  const cached = preparedProofs.get(file)
  if (cached) return cached
  const pending = prepareProofFile(file, validation.contentType, 'door_proof')
  preparedProofs.set(file, pending)
  pending.catch(() => preparedProofs.delete(file))
  return pending
}

/** Sube la foto ya preparada a la URL firmada que devolvió la venta en puerta. */
export async function uploadDoorSaleProof({ path, token }, prepared) {
  if (!isSupabaseConfigured) {
    throw new ApiError(
      'Supabase no está configurado. No se puede subir el comprobante en este entorno.',
      { status: 503 },
    )
  }
  const supabase = await getSupabaseClient()
  const { error: uploadError } = await supabase.storage
    .from(PROOF_BUCKET)
    .uploadToSignedUrl(path, token, prepared, {
      contentType: prepared.type,
      cacheControl: '3600',
    })
  if (uploadError) {
    throw new ApiError(uploadError.message ?? 'No se pudo subir el comprobante.', { status: 400 })
  }
  return { storagePath: path }
}

/**
 * "Aprobar QRs": la foto del comprobante que se saca en la puerta para una
 * transferencia que llegó sin él. Prepara, pide la URL firmada y sube;
 * devuelve la ruta que `door-enable` registra al aprobar.
 */
export async function uploadDoorQueueProof(orderId, file, { requestUpload }) {
  const prepared = await prepareDoorSaleProof(file)
  const upload = await requestUpload(orderId, {
    fileName: sanitizeFileName(file.name),
    contentType: prepared.type,
    size: prepared.size,
  })
  const { storagePath } = await uploadDoorSaleProof(upload, prepared)
  return storagePath
}

/**
 * Comprobante desde el link del mail (`?ref=&k=`): la referencia y la firma
 * hacen de credencial en lugar del token del checkout. Misma compresión y
 * tope que la subida del checkout. Devuelve la compra como `/orders/lookup`.
 */
export async function uploadTicketPaymentProofByLink({ reference, openKey }, file) {
  const prepared = await prepareDoorSaleProof(file)
  const { proofUpload } = await apiPost('/api/tickets/buyer-link/proof-upload', {
    reference,
    openKey,
    fileName: sanitizeFileName(file.name),
    contentType: prepared.type,
    size: prepared.size,
  })
  const { storagePath } = await uploadDoorSaleProof(proofUpload, prepared)
  return apiPost('/api/tickets/buyer-link/proof', { reference, openKey, proofPath: storagePath })
}

export { PROOF_BUCKET }
