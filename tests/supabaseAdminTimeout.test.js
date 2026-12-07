import { describe, expect, it } from 'vitest'
import { fetchWithTimeout } from '../server/lib/supabaseAdmin.js'

/** fetch doble que no responde nunca: solo termina si lo abortan. */
function hangingFetch() {
  const seen = {}
  const fn = (_input, init) =>
    new Promise((_resolve, reject) => {
      seen.signal = init.signal
      init.signal.addEventListener('abort', () => reject(init.signal.reason))
    })
  return { fn, seen }
}

describe('cliente admin de Supabase: tope por pedido', () => {
  it('aborta un pedido colgado en lugar de esperar el maxDuration de Vercel', async () => {
    const { fn } = hangingFetch()
    const started = Date.now()
    await expect(fetchWithTimeout(50, fn)('https://example.test/rest/v1/x')).rejects.toMatchObject({
      name: 'TimeoutError',
    })
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('respeta la señal de quien llama (abortSignal de supabase-js)', async () => {
    const { fn, seen } = hangingFetch()
    const controller = new AbortController()
    const pending = fetchWithTimeout(60_000, fn)('https://example.test', { signal: controller.signal })
    controller.abort(new Error('cancelado por el caller'))
    await expect(pending).rejects.toThrow('cancelado por el caller')
    expect(seen.signal.aborted).toBe(true)
  })

  it('no toca los demás campos del pedido', async () => {
    let received
    const fn = async (input, init) => {
      received = { input, init }
      return new Response('{}')
    }
    await fetchWithTimeout(1000, fn)('https://example.test/rpc', { method: 'POST', body: '{}' })
    expect(received.input).toBe('https://example.test/rpc')
    expect(received.init).toMatchObject({ method: 'POST', body: '{}' })
    expect(received.init.signal).toBeInstanceOf(AbortSignal)
  })
})
