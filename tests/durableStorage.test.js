import { afterEach, describe, expect, it, vi } from 'vitest'

// El módulo recuerda la respuesta por carga: cada caso importa uno nuevo.
async function load() {
  vi.resetModules()
  return import('../src/lib/durableStorage.js')
}

function stubStorage(storage) {
  vi.stubGlobal('navigator', { ...globalThis.navigator, storage })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('requestDurableStorage', () => {
  it('sin la API devuelve null y no falla', async () => {
    stubStorage(undefined)
    const { requestDurableStorage } = await load()
    await expect(requestDurableStorage()).resolves.toEqual({ persisted: null })
  })

  it('si ya es persistente no vuelve a pedirlo', async () => {
    const persist = vi.fn(async () => true)
    stubStorage({ persisted: async () => true, persist })
    const { requestDurableStorage } = await load()
    await expect(requestDurableStorage()).resolves.toEqual({ persisted: true })
    expect(persist).not.toHaveBeenCalled()
  })

  it('lo pide una sola vez por carga y devuelve lo que contesta el navegador', async () => {
    const persist = vi.fn(async () => false)
    stubStorage({ persisted: async () => false, persist })
    const { requestDurableStorage } = await load()
    const first = requestDurableStorage()
    const second = requestDurableStorage()
    await expect(first).resolves.toEqual({ persisted: false })
    await expect(second).resolves.toEqual({ persisted: false })
    expect(persist).toHaveBeenCalledTimes(1)
  })

  it('un error del navegador se informa como no persistente', async () => {
    stubStorage({
      persisted: async () => false,
      persist: async () => {
        throw new Error('denied')
      },
    })
    const { requestDurableStorage } = await load()
    await expect(requestDurableStorage()).resolves.toEqual({ persisted: false })
  })
})
