import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Los canales en vivo piden el cliente con `whenIdle`: supabase-js no se baja
 * mientras se pinta la página. Lo urgente (RPC, archivos) lo sigue pidiendo ya.
 */
const createClient = vi.fn(() => ({ id: 'cliente' }))

vi.mock('../src/config/env.js', () => ({
  env: {
    isDev: false,
    supabase: { configured: true, url: 'https://demo.supabase.co', anonKey: 'anon-publica' },
  },
}))
vi.mock('@supabase/supabase-js', () => ({ createClient: (...args) => createClient(...args) }))

async function loadClientModule() {
  vi.resetModules()
  return import('../src/lib/supabaseClient.js')
}

beforeEach(() => {
  vi.useFakeTimers()
  createClient.mockClear()
})
afterEach(() => {
  vi.useRealTimers()
  delete window.requestIdleCallback
})

describe('getSupabaseClient({ whenIdle })', () => {
  it('espera a que la página quede libre antes de bajar supabase-js', async () => {
    const { getSupabaseClient } = await loadClientModule()
    const pending = getSupabaseClient({ whenIdle: true })
    await vi.advanceTimersByTimeAsync(1000)
    expect(createClient).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(600)
    await expect(pending).resolves.toEqual({ id: 'cliente' })
    expect(createClient).toHaveBeenCalledTimes(1)
  })

  it('usa requestIdleCallback con tope cuando el navegador lo tiene', async () => {
    const idle = vi.fn((callback) => setTimeout(callback, 10))
    window.requestIdleCallback = idle
    const { getSupabaseClient } = await loadClientModule()
    const pending = getSupabaseClient({ whenIdle: true })
    await vi.advanceTimersByTimeAsync(20)
    await expect(pending).resolves.toEqual({ id: 'cliente' })
    expect(idle).toHaveBeenCalledWith(expect.any(Function), { timeout: 3000 })
  })

  it('si alguien ya lo pidió, no espera y comparte el mismo cliente', async () => {
    const { getSupabaseClient } = await loadClientModule()
    const now = await getSupabaseClient()
    const later = await getSupabaseClient({ whenIdle: true })
    expect(later).toBe(now)
    expect(createClient).toHaveBeenCalledTimes(1)
  })
})
