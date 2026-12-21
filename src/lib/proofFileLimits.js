import { resolveUploadFileType } from './uploadFileUtils.js'

/**
 * Tope del comprobante de pago: 2 MB sobre lo que se SUBE.
 *
 * Tanto fotos (hasta 200 MB de origen) como PDFs pesados (hasta 100 MB de origen)
 * se optimizan en el navegador antes de subir, así que el límite de 2 MB (o 5 MB
 * en postulación de staff) se controla sobre el archivo ya comprimido.
 */
export const MAX_PROOF_UPLOAD_BYTES = 2 * 1024 * 1024
export const MAX_PROOF_SOURCE_IMAGE_BYTES = 200 * 1024 * 1024
export const MAX_PROOF_SOURCE_PDF_BYTES = 100 * 1024 * 1024
export const MAX_STAFF_UPLOAD_BYTES = 5 * 1024 * 1024

export function proofSourceLimit(file) {
  const type = resolveUploadFileType(file, { allowPdf: true }) || file?.type
  return type === 'application/pdf' ? MAX_PROOF_SOURCE_PDF_BYTES : MAX_PROOF_SOURCE_IMAGE_BYTES
}

export function staffSourceLimit(file) {
  const type = resolveUploadFileType(file, { allowPdf: true }) || file?.type
  return type === 'application/pdf' ? MAX_PROOF_SOURCE_PDF_BYTES : MAX_PROOF_SOURCE_IMAGE_BYTES
}
