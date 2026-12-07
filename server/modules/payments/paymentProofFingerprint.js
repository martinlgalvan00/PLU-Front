import { createHash } from 'node:crypto'

/**
 * Huella (SHA-256) de un comprobante ya subido, para avisar cuando el mismo
 * archivo aparece en otra orden.
 *
 * El navegador sube el comprobante directo a Storage y el servidor solo
 * registra la ruta, así que la huella se calcula acá, bajando el archivo. Nunca
 * se acepta una que mande el navegador: quien recicla un comprobante es justo
 * quien querría falsearla.
 *
 * Todo es best-effort: si Storage o la base fallan, la orden sigue su curso y
 * la revisión muestra "sin huella" en vez de romperse. La RPC de contexto la
 * vuelve a pedir cuando falta (órdenes subidas antes de esta función).
 */

// Un comprobante es una captura o un PDF de una página. Más grande que esto no
// se baja solo para hashear: cada descarga es egress de Supabase.
export const FINGERPRINT_MAX_BYTES = 15 * 1024 * 1024

export function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

/**
 * Baja el archivo y devuelve `{ sha256, bytes }`, o `null` si no se pudo.
 */
export async function computeProofFingerprint(client, { bucket, path }) {
  if (!client?.storage || !bucket || !path) return null
  try {
    const { data: blob, error } = await client.storage.from(bucket).download(path)
    if (error || !blob) return null
    if (typeof blob.size === 'number' && blob.size > FINGERPRINT_MAX_BYTES) return null
    const buffer = Buffer.from(await blob.arrayBuffer())
    if (buffer.length === 0 || buffer.length > FINGERPRINT_MAX_BYTES) return null
    return { sha256: sha256Hex(buffer), bytes: buffer.length }
  } catch {
    return null
  }
}

/**
 * Calcula y guarda la huella en `payment_proof_files`. Devuelve la huella o
 * `null`. No lanza.
 */
export async function recordProofFingerprint(client, { bucket, path }, { logger } = {}) {
  const fingerprint = await computeProofFingerprint(client, { bucket, path })
  if (!fingerprint) return null
  try {
    const { error } = await client.rpc('staff_record_payment_proof_fingerprint', {
      p_bucket: bucket,
      p_path: path,
      p_sha256: fingerprint.sha256,
      p_bytes: fingerprint.bytes,
    })
    if (error) throw error
  } catch (error) {
    logger?.warn?.('payment.proof_fingerprint_failed', { bucket, err: error })
    return null
  }
  return fingerprint
}
