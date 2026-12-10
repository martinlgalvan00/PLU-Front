/**
 * afterResponse.js — PLU ARG
 *
 * Trabajo que no tiene que hacer esperar a quien pidió (el mail de "tu entrada
 * ya está paga" en una venta de mostrador): en Vercel se le pasa a
 * `waitUntil`, que mantiene viva la función hasta que termina aunque la
 * respuesta ya haya salido. Es lo mismo que hace `@vercel/functions`
 * (`getContext().waitUntil`), leído del contexto de la request sin sumar la
 * dependencia.
 *
 * Sin `waitUntil` (Express local, tests, un runtime que no lo exponga) se
 * espera ANTES de responder, como siempre: en Vercel una promesa suelta
 * después de la respuesta se congela con la función y el mail no sale.
 */

const VERCEL_REQUEST_CONTEXT = Symbol.for('@vercel/request-context')

/** `waitUntil` de la request en curso, o null si el runtime no lo da. */
export function vercelWaitUntil(scope = globalThis) {
  try {
    const context = scope?.[VERCEL_REQUEST_CONTEXT]?.get?.()
    return typeof context?.waitUntil === 'function' ? context.waitUntil.bind(context) : null
  } catch {
    return null
  }
}

/**
 * Corre `task` sin demorar la respuesta cuando se puede. La tarea tiene que
 * manejar sus propios errores (como `sendBestEffort`); igual, uno que se
 * escape se registra y no rompe nada.
 *
 * @param {() => Promise<unknown>} task
 * @param {{ logger?: { warn: Function }, label?: string, scope?: object }} [options]
 * @returns {Promise<'deferred' | 'awaited'>}
 */
export async function runAfterResponse(task, { logger, label = 'after_response', scope } = {}) {
  const guarded = () =>
    Promise.resolve()
      .then(task)
      .catch((error) => logger?.warn?.(`${label}.failed`, { err: error }))
  const waitUntil = vercelWaitUntil(scope)
  if (waitUntil) {
    waitUntil(guarded())
    return 'deferred'
  }
  await guarded()
  return 'awaited'
}
