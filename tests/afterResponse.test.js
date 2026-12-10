import { describe, expect, it, vi } from 'vitest'
import { runAfterResponse, vercelWaitUntil } from '../server/lib/afterResponse.js'

const KEY = Symbol.for('@vercel/request-context')

describe('runAfterResponse', () => {
  it('con waitUntil (Vercel) no espera la tarea y se la entrega', async () => {
    const waitUntil = vi.fn()
    const scope = { [KEY]: { get: () => ({ waitUntil }) } }
    let finish
    const task = vi.fn(() => new Promise((resolve) => (finish = resolve)))
    await expect(runAfterResponse(task, { scope })).resolves.toBe('deferred')
    expect(waitUntil).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(task).toHaveBeenCalledTimes(1))
    finish()
    await waitUntil.mock.calls[0][0]
  })

  it('sin waitUntil espera la tarea antes de seguir (en Vercel una promesa suelta se congela)', async () => {
    const order = []
    const task = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      order.push('mail')
    }
    await expect(runAfterResponse(task, { scope: {} })).resolves.toBe('awaited')
    order.push('respuesta')
    expect(order).toEqual(['mail', 'respuesta'])
  })

  it('un error de la tarea se registra y no rompe la respuesta', async () => {
    const logger = { warn: vi.fn() }
    await expect(
      runAfterResponse(() => Promise.reject(new Error('brevo')), { logger, label: 'email.x', scope: {} }),
    ).resolves.toBe('awaited')
    expect(logger.warn).toHaveBeenCalledWith('email.x.failed', expect.objectContaining({ err: expect.any(Error) }))
  })

  it('un contexto roto se trata como sin waitUntil', () => {
    expect(vercelWaitUntil({ [KEY]: { get: () => { throw new Error('x') } } })).toBeNull()
    expect(vercelWaitUntil({ [KEY]: { get: () => ({}) } })).toBeNull()
    expect(vercelWaitUntil({})).toBeNull()
  })
})
