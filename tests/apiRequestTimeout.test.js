import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiRequest } from '../src/lib/api.js'

/**
 * Con el wifi del estadio, una respuesta grande (la lista de la puerta) puede
 * quedar a medio bajar con los headers ya recibidos. El plazo de `apiRequest`
 * tiene que cortar también esa lectura: si no, la promesa no termina nunca y
 * todo lo que la espera (la descarga deduplicada de la lista, la cola de
 * ingresos) queda trabado en silencio hasta recargar.
 */
function stalledBodyResponse(signal) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () =>
          reject(new DOMException('The operation was aborted.', 'AbortError')),
        )
      }),
  }
}

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('apiRequest: plazo de la respuesta completa', () => {
  it('corta un body que se queda a medio bajar con el error de demora', async () => {
    globalThis.fetch = vi.fn((_url, init) => Promise.resolve(stalledBodyResponse(init.signal)))

    await expect(apiRequest('/api/tickets/allowlist/pitbull', { timeoutMs: 20 })).rejects.toMatchObject({
      name: 'ApiError',
      status: 0,
      body: { timeoutMs: 20 },
    })
  })

  it('una respuesta normal no se ve afectada por el plazo', async () => {
    globalThis.fetch = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: () => Promise.resolve(JSON.stringify({ ok: true })),
      }),
    )

    await expect(apiRequest('/api/tickets/allowlist/pitbull', { timeoutMs: 20 })).resolves.toEqual({ ok: true })
  })
})
