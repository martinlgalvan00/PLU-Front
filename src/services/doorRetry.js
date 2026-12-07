import { ApiError } from '../lib/api.js'
import { CHECKIN_SYNC } from '../lib/checkinSyncConfig.js'
import { isDoorTimeout, isOwnLostAdmission, isRetryableCheckinFailure } from './checkinFailure.js'

function wait(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/** Pausa corta entre reintentos de puerta. El intento 1 no espera. */
export function doorLiveDelayMs(failedAttempt) {
  const delays = CHECKIN_SYNC.liveRetryDelaysMs
  const index = Math.max(0, Number(failedAttempt) - 1)
  return delays[Math.min(index, delays.length - 1)] ?? 0
}

/**
 * Repite un pedido de puerta solo si la falla es de red, cupo o servidor.
 * Un 409 o un 404 sale al primer intento: reintentarlo no cambia el veredicto.
 * Un pedido que agotó su tiempo tampoco se repite: el servidor está colgado y
 * la fila no puede esperar tres veces el mismo tope. `task` recibe el número
 * de intento (1, 2, 3).
 */
export async function runDoorAttempts(task, { attempts = CHECKIN_SYNC.maxAttempts, sleep = wait } = {}) {
  const total = Math.max(1, attempts)
  let lastError
  for (let attempt = 1; attempt <= total; attempt += 1) {
    try {
      return await task(attempt)
    } catch (error) {
      lastError = error
      if (!isRetryableCheckinFailure(error) || isDoorTimeout(error) || attempt === total) throw error
      await sleep(doorLiveDelayMs(attempt))
    }
  }
  throw lastError
}

/**
 * Corta la espera de un pedido de puerta. El pedido puede seguir en vuelo (si
 * la función de abajo no acepta `timeoutMs`), pero quien espera recibe la
 * misma falla de red que `api.js` da por timeout y sigue por la vía offline.
 */
export function withDoorDeadline(promise, timeoutMs = CHECKIN_SYNC.doorRequestTimeoutMs) {
  let timer
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new ApiError('El servicio está tardando más de lo esperado.', {
          status: 0,
          body: { timeoutMs },
        }),
      )
    }, timeoutMs)
  })
  return Promise.race([Promise.resolve(promise), deadline]).finally(() => clearTimeout(timer))
}

/**
 * Registrar un ingreso desde la puerta: reintentos cortos, cada uno con tope.
 *
 * Si el primer intento llegó al servidor pero la respuesta se perdió, el
 * reintento choca con PLU06. Cuando el servidor dice que ese ingreso lo hizo
 * esta misma cuenta, es el propio: se informa como registrado, no como "ya
 * ingresó" al titular legítimo.
 */
export async function runDoorAdmission(
  call,
  { timeoutMs = CHECKIN_SYNC.doorRequestTimeoutMs, attempts, sleep } = {},
) {
  let lastAttempt = 0
  const result = await runDoorAttempts(
    (attempt) => {
      lastAttempt = attempt
      return withDoorDeadline(call(attempt), timeoutMs)
    },
    { ...(attempts ? { attempts } : {}), ...(sleep ? { sleep } : {}) },
  )
  if (
    result?.outcome === 'already_used' &&
    isOwnLostAdmission(result.checkIn, { retried: lastAttempt > 1 })
  ) {
    return { ...result, outcome: 'ok', recovered: true }
  }
  return result
}
