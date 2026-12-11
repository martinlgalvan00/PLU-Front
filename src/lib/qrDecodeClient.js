import jsQR from 'jsqr'

/**
 * Decodificador de respaldo del puesto (jsQR, para teléfonos sin
 * BarcodeDetector como el iPhone) que corre en un Web Worker.
 *
 * Por qué: medido con la cámara del puesto y la CPU frenada como un teléfono
 * de gama media, jsQR en el hilo principal trababa la pantalla entre 0,6 y
 * 1,2 s por vez mientras la cámara miraba sin QR. En el worker la pantalla
 * sólo paga copiar el cuadro (unos ms).
 *
 * Nunca deja a la puerta sin leer: si el worker no se puede crear, falla al
 * cargar (sin señal y sin caché) o se cae, las lecturas siguientes se hacen en
 * el hilo principal como antes. El cuadro que estaba en el worker en ese
 * momento se pierde (se transfirió): la cámara manda otro en ~100 ms.
 */

/** Un worker que nunca contestó en este tiempo se da por roto. */
const FIRST_ANSWER_TIMEOUT_MS = 4000
/** Una pasada que tarda más se abandona (contesta null); el worker sigue. */
const ANSWER_TIMEOUT_MS = 4000

/** @param {{ data: Uint8ClampedArray, width: number, height: number }} image */
export function decodeQrInline(image, inversion = 'dontInvert') {
  return jsQR(image.data, image.width, image.height, { inversionAttempts: inversion })?.data ?? null
}

function createDefaultWorker() {
  if (typeof Worker === 'undefined') return null
  return new Worker(new URL('./qrDecode.worker.js', import.meta.url), { type: 'module' })
}

/**
 * @param {{
 *   createWorker?: () => (Worker | null),
 *   decodeInline?: typeof decodeQrInline,
 *   firstAnswerTimeoutMs?: number,
 *   answerTimeoutMs?: number,
 * }} [options]
 */
export function createQrDecoder({
  createWorker = createDefaultWorker,
  decodeInline = decodeQrInline,
  firstAnswerTimeoutMs = FIRST_ANSWER_TIMEOUT_MS,
  answerTimeoutMs = ANSWER_TIMEOUT_MS,
} = {}) {
  let worker = null
  let broken = false
  let answered = false
  let disposed = false
  let nextId = 0
  /** @type {Map<number, { resolve: (value: string | null) => void, timer: ReturnType<typeof setTimeout> }>} */
  const pending = new Map()

  function settleAll() {
    for (const job of pending.values()) {
      clearTimeout(job.timer)
      job.resolve(null)
    }
    pending.clear()
  }

  function dropWorker() {
    broken = true
    try {
      worker?.terminate?.()
    } catch {
      // Ya estaba muerto.
    }
    worker = null
    settleAll()
  }

  function ensureWorker() {
    if (broken || disposed) return null
    if (worker) return worker
    try {
      worker = createWorker()
    } catch {
      worker = null
    }
    if (!worker) {
      broken = true
      return null
    }
    worker.onmessage = (event) => {
      const { id, data } = event.data ?? {}
      answered = true
      const job = pending.get(id)
      if (!job) return
      pending.delete(id)
      clearTimeout(job.timer)
      job.resolve(typeof data === 'string' && data ? data : null)
    }
    worker.onerror = () => dropWorker()
    worker.onmessageerror = () => dropWorker()
    return worker
  }

  return {
    /** 'worker' mientras el worker sirve; 'inline' cuando se cayó o no existe. */
    get mode() {
      return broken ? 'inline' : 'worker'
    },

    /**
     * @param {{ data: Uint8ClampedArray, width: number, height: number }} image
     *   Se transfiere al worker: no reusar `image.data` después.
     * @param {'dontInvert' | 'onlyInvert' | 'attemptBoth' | 'invertFirst'} [inversion]
     * @returns {Promise<string | null>}
     */
    decode(image, inversion = 'dontInvert') {
      if (disposed) return Promise.resolve(null)
      const target = ensureWorker()
      if (!target) {
        try {
          return Promise.resolve(decodeInline(image, inversion))
        } catch {
          return Promise.resolve(null)
        }
      }
      nextId += 1
      const id = nextId
      return new Promise((resolve) => {
        const timer = setTimeout(
          () => {
            if (!pending.has(id)) return
            pending.delete(id)
            resolve(null)
            // Nunca contestó nada: no cargó (o no arranca). Se sigue sin él.
            if (!answered) dropWorker()
          },
          answered ? answerTimeoutMs : firstAnswerTimeoutMs,
        )
        pending.set(id, { resolve, timer })
        try {
          const buffer = image.data.buffer
          target.postMessage({ id, buffer, width: image.width, height: image.height, inversion }, [buffer])
        } catch {
          pending.delete(id)
          clearTimeout(timer)
          dropWorker()
          resolve(null)
        }
      })
    },

    dispose() {
      disposed = true
      try {
        worker?.terminate?.()
      } catch {
        // Ya estaba muerto.
      }
      worker = null
      settleAll()
    },
  }
}
