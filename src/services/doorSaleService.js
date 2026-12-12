/**
 * doorSaleService.js — PLU ARG
 *
 * Venta en puerta de un toque: crear la orden → subir la foto del comprobante
 * → habilitarla. Lógica pura: los pedidos al servidor llegan inyectados
 * (`deps`) y el intento vive en `sessionStorage`, así un corte de red o una
 * recarga del puesto (un deploy en plena puerta) retoma desde el paso que
 * faltaba sin duplicar la venta: la clave idempotente es la misma mientras los
 * datos sean los mismos, y lo que ya se subió no se vuelve a subir.
 */

export const DOOR_SALE_STORAGE_KEY = 'plu.doorSale.attempt'

function fingerprintOf(payload) {
  return JSON.stringify([
    payload?.eventSlug ?? null,
    payload?.attendees ?? null,
    payload?.buyer ?? null,
    payload?.manualPaymentChannel ?? null,
  ])
}

function readAttempt(storage) {
  try {
    const raw = storage?.getItem(DOOR_SALE_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && parsed.fingerprint ? parsed : null
  } catch {
    return null
  }
}

function writeAttempt(storage, attempt) {
  try {
    storage?.setItem(DOOR_SALE_STORAGE_KEY, JSON.stringify(attempt))
  } catch {
    // Sin almacenamiento (modo privado) el intento sigue en memoria del pedido.
  }
}

function clearAttempt(storage) {
  try {
    storage?.removeItem(DOOR_SALE_STORAGE_KEY)
  } catch {
    // Nada que limpiar.
  }
}

function failure(error, stage, attempt) {
  // `ApiError` trae el código del servidor en `body.code`.
  const code = error?.code ?? error?.body?.code ?? null
  return {
    error: error?.message || 'No se pudo completar la venta.',
    ...(code ? { code } : {}),
    stage,
    canDiscard: Boolean(attempt?.orderId),
  }
}

/**
 * Venta a medias guardada en este navegador, para retomarla o descartarla al
 * abrir la hoja. `null` si no hay ninguna.
 */
export function getDoorSaleDraft(storage) {
  const attempt = readAttempt(storage)
  if (!attempt) return null
  return {
    payload: attempt.payload,
    created: Boolean(attempt.orderId),
    proofUploaded: Boolean(attempt.storagePath),
  }
}

/**
 * `deps`: `create(body)`, `prepare(file)`, `upload(proofUpload, file)`,
 * `approve(orderId, proofPath)` y opcional `randomUUID()`.
 * Devuelve `{ order, tickets, approved: true }` o
 * `{ error, code?, stage, canDiscard }`, con `stage` en
 * 'validate' | 'create' | 'upload' | 'approve'.
 */
export async function runDoorSale(deps, payload, proofFile, { storage, onStage } = {}) {
  const isTransfer = payload?.manualPaymentChannel === 'bank_transfer'
  const fingerprint = fingerprintOf(payload)
  const saved = readAttempt(storage)
  const attempt =
    saved?.fingerprint === fingerprint
      ? saved
      : {
          fingerprint,
          payload,
          idempotencyKey: (deps.randomUUID ?? (() => crypto.randomUUID()))(),
        }

  // Sin foto (12/12): seguridad vio la transferencia en el celular de la
  // persona. El servidor la crea y la habilita en el mismo pedido, como el
  // efectivo, y deja en la bitácora que fue sin comprobante.
  const withoutProof = isTransfer && !attempt.storagePath && !proofFile

  let prepared = null
  if (isTransfer && !attempt.storagePath && proofFile) {
    try {
      prepared = await deps.prepare(proofFile)
    } catch (error) {
      return failure(error, 'validate', saved?.fingerprint === fingerprint ? attempt : null)
    }
  }

  writeAttempt(storage, attempt)

  // Crear (o reencontrar, con la misma clave) hasta tener el comprobante
  // arriba. Cada pedido devuelve una URL de subida nueva: si una subida quedó
  // a medias no se pisa el mismo archivo.
  let created = null
  if (!attempt.storagePath) {
    onStage?.('create')
    try {
      created = await deps.create({
        ...payload,
        idempotencyKey: attempt.idempotencyKey,
        ...(prepared
          ? { proof: { fileName: prepared.name, contentType: prepared.type, size: prepared.size } }
          : {}),
        ...(withoutProof ? { withoutProof: true } : {}),
      })
    } catch (error) {
      return failure(error, 'create', attempt)
    }
    if (!isTransfer || created?.approved) {
      clearAttempt(storage)
      return { order: created.order, tickets: created.tickets, approved: true }
    }
    attempt.orderId = created.order?.id ?? attempt.orderId
    writeAttempt(storage, attempt)
    if (!created.proofUpload) {
      return failure(
        new Error('El servidor no devolvió dónde subir el comprobante.'),
        'create',
        attempt,
      )
    }

    onStage?.('upload')
    try {
      const { storagePath } = await deps.upload(created.proofUpload, prepared)
      attempt.storagePath = storagePath
      writeAttempt(storage, attempt)
    } catch (error) {
      return failure(error, 'upload', attempt)
    }
  }

  onStage?.('approve')
  try {
    const result = await deps.approve(attempt.orderId, attempt.storagePath)
    clearAttempt(storage)
    return { order: result.order, tickets: result.tickets, approved: true }
  } catch (error) {
    return failure(error, 'approve', attempt)
  }
}

/**
 * Descarta la venta a medias: si ya hay orden, la cancela en el servidor
 * (libera el cupo) y recién ahí limpia el borrador.
 */
export async function discardDoorSale(deps, { storage } = {}) {
  const attempt = readAttempt(storage)
  if (!attempt?.orderId) {
    clearAttempt(storage)
    return { ok: true }
  }
  try {
    await deps.discard(attempt.orderId)
  } catch (error) {
    return { error: error?.message || 'No se pudo descartar la venta.' }
  }
  clearAttempt(storage)
  return { ok: true }
}
