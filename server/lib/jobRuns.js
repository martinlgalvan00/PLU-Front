import { logger } from './logger.js'

/**
 * Registro de cada tarea programada en `public.job_runs` (una fila por tarea).
 *
 * Hasta el 12/12 el "cuándo corrió por última vez" vivía en la memoria de cada
 * instancia del servidor: nadie podía saber si los mails de QR o la
 * recuperación de pagos estaban corriendo, y dos instancias corrían la misma
 * tarea a la vez. Ahora:
 *
 *  - `claimJob` reserva la corrida con un UPDATE condicional (una sola
 *    sentencia): si otra instancia ya la tomó dentro de su intervalo, no corre;
 *  - `finishJob` deja el resultado, que leen el estado del sistema y las
 *    alarmas.
 *
 * Todo es best-effort: sin la tabla (migración sin aplicar) o sin cliente, la
 * tarea corre igual que antes y no se registra nada.
 */
const TABLE = 'job_runs'

function usable(client) {
  return typeof client?.from === 'function'
}

/**
 * Reserva la corrida de `key` si no corrió en los últimos `everyMs`.
 * Devuelve `true` (corre), `false` (otra instancia la tiene) o `null` (no se
 * pudo registrar: corre sin registro, como antes de esta tabla).
 */
export async function claimJob(client, { key, everyMs, trigger, now = new Date() }) {
  if (!usable(client)) return null
  const startedAt = now.toISOString()
  try {
    // La fila tiene que existir para que el UPDATE condicional pueda reservarla.
    const seeded = await client
      .from(TABLE)
      .upsert({ job_key: key }, { onConflict: 'job_key', ignoreDuplicates: true })
    if (seeded?.error) throw seeded.error
    const cutoff = new Date(now.getTime() - Math.max(0, everyMs ?? 0)).toISOString()
    const { data, error } = await client
      .from(TABLE)
      .update({
        last_started_at: startedAt,
        last_status: 'running',
        last_trigger: trigger,
        updated_at: startedAt,
      })
      .eq('job_key', key)
      .or(`last_started_at.is.null,last_started_at.lte.${cutoff}`)
      .select('job_key')
    if (error) throw error
    return Array.isArray(data) && data.length > 0
  } catch (error) {
    logger.warn('job_runs.claim_failed', { job: key, message: error?.message })
    return null
  }
}

/** Resultado de una corrida reservada. Nunca tira. */
export async function finishJob(client, { key, status, error = null, now = new Date() }) {
  if (!usable(client)) return
  const at = now.toISOString()
  try {
    const { error: writeError } = await client
      .from(TABLE)
      .update({
        last_finished_at: at,
        last_status: status,
        // Sólo el mensaje y corto: el detalle va al log de la función.
        last_error: error ? String(error?.message ?? error).slice(0, 300) : null,
        ...(status === 'completed' || status === 'disabled' ? { last_success_at: at } : {}),
        updated_at: at,
      })
      .eq('job_key', key)
    if (writeError) throw writeError
  } catch (failure) {
    logger.warn('job_runs.finish_failed', { job: key, message: failure?.message })
  }
}

/** Las filas de `job_runs` por clave, o `null` si no se pudieron leer. */
export async function readJobRuns(client) {
  if (!usable(client)) return null
  try {
    const { data, error } = await client
      .from(TABLE)
      .select('job_key, last_started_at, last_finished_at, last_success_at, last_status, last_error, last_trigger')
    if (error) throw error
    return new Map((data ?? []).map((row) => [row.job_key, row]))
  } catch (error) {
    logger.warn('job_runs.read_failed', { message: error?.message })
    return null
  }
}
