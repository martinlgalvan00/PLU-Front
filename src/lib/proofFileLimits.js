/**
 * Tope del comprobante de pago: 2 MB sobre lo que se SUBE.
 *
 * Una foto se achica antes de subir (1600 px, ~400 KB), así que el tope se
 * controla sobre la versión comprimida, no sobre la foto de la cámara (3–6 MB).
 * Antes se rechazaba la foto original y el comprador no podía mandar el
 * comprobante. El PDF no se comprime: para él el tope sigue siendo 2 MB.
 */
export const MAX_PROOF_UPLOAD_BYTES = 2 * 1024 * 1024
export const MAX_PROOF_SOURCE_IMAGE_BYTES = 25 * 1024 * 1024

export function proofSourceLimit(file) {
  return file?.type === 'application/pdf' ? MAX_PROOF_UPLOAD_BYTES : MAX_PROOF_SOURCE_IMAGE_BYTES
}
