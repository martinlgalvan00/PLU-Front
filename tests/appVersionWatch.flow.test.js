import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * /version.json y el service worker siguen la misma regla (appUpdatePolicy.js):
 * fuera de la puerta, una página con algo escrito o elegido no se recarga sola
 * al volver a la pestaña; se avisa.
 */
const originalFetch = globalThis.fetch

function memoryStorage() {
  const data = new Map()
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
  }
}

async function setup() {
  vi.resetModules()
  vi.stubEnv('VITE_PLU_BUILD_ID', 'build-viejo')
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ build: 'build-nuevo' }) }))
  const { startAppVersionWatch } = await import('../src/lib/appVersionWatch.js')
  const notice = await import('../src/lib/appUpdateNotice.js')
  const doorActivity = await import('../src/lib/doorActivity.js')
  const reload = vi.fn()
  return {
    start: () => startAppVersionWatch({ storage: memoryStorage(), reload }),
    reload,
    notice,
    doorActivity,
  }
}

function chooseSomething() {
  const select = document.createElement('select')
  document.body.append(select)
  select.dispatchEvent(new Event('change', { bubbles: true }))
  select.remove()
}

function returnToTab() {
  document.dispatchEvent(new Event('visibilitychange'))
}

let stop = () => {}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
})

afterEach(() => {
  stop()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  globalThis.fetch = originalFetch
})

describe('appVersionWatch con la regla compartida', () => {
  it('sin nada cargado en la página, al volver a la pestaña recarga sola', async () => {
    const { start, reload } = await setup()
    stop = start()

    returnToTab()

    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it('con algo elegido (sin foco en ningún campo) no recarga: avisa', async () => {
    const { start, reload, notice } = await setup()
    stop = start()
    chooseSomething()

    returnToTab()

    await vi.waitFor(() => expect(notice.isAppUpdateReady()).toBe(true))
    expect(reload).not.toHaveBeenCalled()
  })

  it('en la puerta recarga aunque se haya tipeado', async () => {
    const { start, reload, doorActivity } = await setup()
    stop = start()
    doorActivity.enterDoorSurface()
    chooseSomething()

    returnToTab()

    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })
})
