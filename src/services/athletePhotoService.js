import { ApiError, apiPost } from '../lib/api.js'
import { compressImageFile } from '../lib/compressImageFile.js'
import { getSupabaseClient, isSupabaseConfigured } from '../lib/supabaseClient.js'
import {
  normalizeMobileUpload,
  uploadStorageName,
  isHeicLikeFile,
  reportUploadCompressionIssue,
  resolveUploadFileType,
  STORED_IMAGE_MIME_TYPES,
  UPLOAD_IMAGE_ACCEPT,
} from '../lib/uploadFileUtils.js'

const PHOTO_BUCKET = 'athlete-photos'
/**
 * Tope del archivo que se SUBE (el server y el bucket aceptan hasta 1 MB). Se
 * controla después de comprimir: una foto de celular pesa 3–8 MB y, pasada por
 * compressImageFile, apunta a 60 KB.
 */
const MAX_PHOTO_BYTES = 1 * 1024 * 1024
/** Tope del archivo ELEGIDO, antes de comprimir: se verifica antes de decodificar. */
export const MAX_PHOTO_SOURCE_BYTES = 200 * 1024 * 1024
export const ATHLETE_PHOTO_FILE_ACCEPT = UPLOAD_IMAGE_ACCEPT

export function validateAthletePhotoFile(file) {
  if (!file) return { error: 'Seleccioná una imagen.' }
  if (file.size === 0) return { error: 'El archivo está vacío. Elegí otro o sacá una foto.' }
  const contentType = resolveUploadFileType(file, { allowPdf: false })
  if (!contentType) {
    return { error: 'Formato no admitido. Usá JPG, PNG o WEBP.' }
  }
  if (file.size > MAX_PHOTO_SOURCE_BYTES) {
    return { error: 'La imagen es demasiado pesada (máx. 200 MB). Probá con otra foto.' }
  }
  return { ok: true, contentType }
}

/** El archivo ya comprimido, listo para subir. */
export function validatePreparedAthletePhoto(prepared, originalFile = null) {
  if (!prepared) {
    return {
      error: 'No pudimos achicar la foto lo suficiente. Probá con otra o sacale una captura.',
      code: 'PHOTO_STILL_TOO_LARGE',
    }
  }
  const type = resolveUploadFileType(prepared, { allowPdf: false }) || prepared.type
  if (!STORED_IMAGE_MIME_TYPES.has(type)) {
    if (isHeicLikeFile(originalFile ?? prepared)) {
      return {
        error: 'Mandala en JPG o sacá una captura. El formato HEIC de iPhone no pudo convertirse.',
        code: 'PHOTO_HEIC_UNSUPPORTED',
      }
    }
    return {
      error: 'No pudimos leer esa imagen. Proba guardándola en JPG o PNG.',
      code: 'PHOTO_UNREADABLE',
    }
  }
  if (prepared.size > MAX_PHOTO_BYTES) {
    return {
      error: 'No pudimos achicar la foto lo suficiente. Probá con otra o sacale una captura.',
      code: 'PHOTO_STILL_TOO_LARGE',
    }
  }
  return { ok: true }
}

export async function uploadAthletePhoto(_athleteId, file) {
  try {
    file = await normalizeMobileUpload(file)
  } catch (error) {
    throw new ApiError(error.message, { status: 400 })
  }
  const validation = validateAthletePhotoFile(file)
  if (validation.error) {
    throw new ApiError(validation.error, { status: 400 })
  }

  if (!isSupabaseConfigured) {
    throw new ApiError('Supabase no está configurado. No se puede subir la foto en este entorno.', {
      status: 503,
    })
  }

  let prepared
  try {
    prepared = await compressImageFile(file)
  } catch (error) {
    throw new ApiError(error?.message || 'No pudimos leer la foto. Probá con otra.', { status: 400 })
  }
  const preparedValidation = validatePreparedAthletePhoto(prepared, file)
  if (preparedValidation.error) {
    reportUploadCompressionIssue({
      profile: 'athlete_photo',
      code: preparedValidation.code || 'PHOTO_STILL_TOO_LARGE',
      file,
      prepared,
      limitBytes: MAX_PHOTO_BYTES,
    })
    throw new ApiError(preparedValidation.error, { status: 400 })
  }
  const supabase = await getSupabaseClient()
  const upload = await apiPost('/api/athletes/me/photo-upload', {
    fileName: uploadStorageName(prepared),
    contentType: prepared.type,
    size: prepared.size,
  })
  if (!upload?.path || !upload?.token) {
    throw new ApiError('No se pudo preparar la carga de la foto.', { status: 502 })
  }
  const { error: uploadError } = await supabase.storage
    .from(PHOTO_BUCKET)
    .uploadToSignedUrl(upload.path, upload.token, prepared, {
      contentType: prepared.type,
      cacheControl: upload.cacheControl || '31536000',
    })

  if (uploadError) {
    throw new ApiError(uploadError.message ?? 'No se pudo subir la foto.', { status: 400 })
  }

  return { storagePath: upload.path }
}

/** URL pública del bucket (bucket public=true, no necesita firma). */
export { PHOTO_BUCKET }
