import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Una versión nueva de la app no puede recargar la puerta sin señal: sin red,
 * la pestaña recargada queda sin sesión ni lista hasta que vuelva internet.
 * Se aplica recién con el puesto libre y el servidor respondiendo.
 */
const registerSW = vi.fn()

const originalFetch = globalThis.fetch

async function setup() {
  vi.resetModules()
  const updateSW = vi.fn(async () => {})
  let options
  registerSW.mockImplementation((opts) => {
    options = opts
    return updateSW
  })
  const { setupCheckinServiceWorker } = await import('../src/lib/checkinServiceWorkerUpdate.js')
  const doorActivity = await import('../src/lib/doorActivity.js')
  setupCheckinServiceWorker(registerSW)
  return { options, updateSW, doorActivity }
}

beforeEach(() => {
  registerSW.mockReset()
  vi.useFakeTimers({ shouldAdvanceTime: true })
})

afterEach(() => {
  vi.useRealTimers()
  globalThis.fetch = originalFetch
})

describe('actualización del service worker en la puerta', () => {
  it('con señal y la puerta libre aplica la versión nueva', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true }))
    const { options, updateSW } = await setup()

    options.onNeedRefresh()

    await vi.waitFor(() => expect(updateSW).toHaveBeenCalledWith(true))
  })

  it('sin salida al servidor no recarga, y aplica cuando vuelve la señal', async () => {
    let reachable = false
    globalThis.fetch = vi.fn(async () => {
      if (!reachable) throw new TypeError('Failed to fetch')
      return { ok: true }
    })
    const { options, updateSW } = await setup()

    options.onNeedRefresh()
    await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(10)
    expect(updateSW).not.toHaveBeenCalled()

    reachable = true
    window.dispatchEvent(new Event('online'))

    await vi.waitFor(() => expect(updateSW).toHaveBeenCalledWith(true))
  })

  it('con un ingreso en pantalla espera a que el puesto se libere', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true }))
    const { options, updateSW, doorActivity } = await setup()
    doorActivity.setDoorBusy(true)

    options.onNeedRefresh()
    await vi.advanceTimersByTimeAsync(100)
    expect(updateSW).not.toHaveBeenCalled()

    doorActivity.setDoorBusy(false)
    await vi.waitFor(() => expect(updateSW).toHaveBeenCalledWith(true))
  })

  it('una puerta abierta pregunta por versiones nuevas cada hora, solo con señal', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true }))
    const { options } = await setup()
    const registration = { update: vi.fn(async () => {}) }

    options.onRegisteredSW('/sw.js', registration)
    await vi.advanceTimersByTimeAsync(60 * 60_000)

    expect(registration.update).toHaveBeenCalledTimes(1)
  })

  it('al volver a la pestaña pregunta de nuevo (una compra abierta antes del deploy se actualiza)', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true }))
    const { options } = await setup()
    const registration = { update: vi.fn(async () => {}) }
    let visibility = 'visible'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    options.onRegisteredSW('/sw.js', registration)

    // Ir y venir enseguida no repite la consulta.
    document.dispatchEvent(new Event('visibilitychange'))
    expect(registration.update).not.toHaveBeenCalled()

    // Se va 5 minutos (al banco, a WhatsApp) y vuelve.
    visibility = 'hidden'
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(registration.update).not.toHaveBeenCalled()
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(registration.update).toHaveBeenCalledTimes(1)
  })
})
