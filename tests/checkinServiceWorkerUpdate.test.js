import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Una versión nueva desplegada tiene que llegar sin F5, pero sin llevarse lo
 * que el usuario estaba haciendo:
 * - la puerta recarga sola, con el puesto libre y señal hasta el servidor;
 * - una página sin nada escrito ni elegido desde que abrió, también;
 * - el resto recibe un aviso y decide.
 */
const registerSW = vi.fn()

const originalFetch = globalThis.fetch

async function setup({ door = false, clock } = {}) {
  vi.resetModules()
  let options
  registerSW.mockImplementation((opts) => {
    options = opts
    return vi.fn()
  })
  const { setupCheckinServiceWorker } = await import('../src/lib/checkinServiceWorkerUpdate.js')
  const doorActivity = await import('../src/lib/doorActivity.js')
  const notice = await import('../src/lib/appUpdateNotice.js')
  const leaveDoor = door ? doorActivity.enterDoorSurface() : () => {}
  const reload = vi.fn()
  const now = clock ?? (() => Date.now())
  setupCheckinServiceWorker(registerSW, { reload, now })
  return { options, reload, doorActivity, notice, leaveDoor }
}

function typeSomething() {
  const input = document.createElement('input')
  document.body.append(input)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.remove()
}

beforeEach(() => {
  registerSW.mockReset()
  vi.useFakeTimers({ shouldAdvanceTime: true })
})

afterEach(() => {
  vi.useRealTimers()
  globalThis.fetch = originalFetch
})

describe('actualización de la app sin F5', () => {
  it('usa el modo autoUpdate: la señal es onNeedReload', async () => {
    const { options } = await setup()
    expect(options.immediate).toBe(true)
    expect(typeof options.onNeedReload).toBe('function')
    expect(options.onNeedRefresh).toBeUndefined()
  })

  it('página recién abierta y sin nada escrito: recarga sola', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true }))
    const { options, reload, notice } = await setup()

    options.onNeedReload()

    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(notice.isAppUpdateReady()).toBe(false)
  })

  it('con algo escrito no recarga: avisa', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true }))
    const { options, reload, notice } = await setup()
    const shown = vi.fn()
    window.addEventListener(notice.APP_UPDATE_READY_EVENT, shown)

    typeSomething()
    options.onNeedReload()
    await vi.advanceTimersByTimeAsync(100)

    expect(reload).not.toHaveBeenCalled()
    expect(notice.isAppUpdateReady()).toBe(true)
    expect(shown).toHaveBeenCalledTimes(1)
    window.removeEventListener(notice.APP_UPDATE_READY_EVENT, shown)
  })

  it('una pestaña abierta hace rato en la que no se escribió nada también recarga sola', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true }))
    let t = 0
    const { options, reload, notice } = await setup({ clock: () => t })

    t = 10 * 60 * 60_000
    options.onNeedReload()

    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(notice.isAppUpdateReady()).toBe(false)
  })

  it('si escribe mientras se esperaba la señal, no recarga: avisa', async () => {
    let reachable = false
    globalThis.fetch = vi.fn(async () => {
      if (!reachable) throw new TypeError('Failed to fetch')
      return { ok: true }
    })
    const { options, reload, notice } = await setup()

    options.onNeedReload()
    await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(10)
    typeSomething()
    reachable = true
    window.dispatchEvent(new Event('online'))

    await vi.waitFor(() => expect(notice.isAppUpdateReady()).toBe(true))
    expect(reload).not.toHaveBeenCalled()
  })

  it('la puerta recarga sola aunque esté abierta hace horas y se haya tipeado', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true }))
    let t = 0
    const { options, reload } = await setup({ door: true, clock: () => t })

    typeSomething()
    t = 5 * 60 * 60_000
    options.onNeedReload()

    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it('en la puerta sin salida al servidor no recarga, y aplica cuando vuelve la señal', async () => {
    let reachable = false
    globalThis.fetch = vi.fn(async () => {
      if (!reachable) throw new TypeError('Failed to fetch')
      return { ok: true }
    })
    const { options, reload } = await setup({ door: true })

    options.onNeedReload()
    await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(10)
    expect(reload).not.toHaveBeenCalled()

    reachable = true
    window.dispatchEvent(new Event('online'))

    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it('en la puerta con un ingreso en pantalla espera a que el puesto se libere', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true }))
    const { options, reload, doorActivity } = await setup({ door: true })
    doorActivity.setDoorBusy(true)

    options.onNeedReload()
    await vi.advanceTimersByTimeAsync(100)
    expect(reload).not.toHaveBeenCalled()

    doorActivity.setDoorBusy(false)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it('con el aviso puesto, abrir la puerta en esa pestaña aplica la versión sola', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true }))
    const { options, reload, doorActivity, notice } = await setup()

    typeSomething()
    options.onNeedReload()
    await vi.advanceTimersByTimeAsync(100)
    expect(notice.isAppUpdateReady()).toBe(true)
    expect(reload).not.toHaveBeenCalled()

    doorActivity.enterDoorSurface()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it('pregunta por versiones nuevas cada 15 minutos, solo con señal', async () => {
    const { options } = await setup()
    const registration = { update: vi.fn(async () => {}) }

    options.onRegisteredSW('/sw.js', registration)
    await vi.advanceTimersByTimeAsync(15 * 60_000)

    expect(registration.update).toHaveBeenCalledTimes(1)
  })

  it('al volver a la pestaña pregunta, salvo que haya preguntado hace menos de 1 minuto', async () => {
    let t = 0
    const { options } = await setup({ clock: () => t })
    const registration = { update: vi.fn(async () => {}) }
    options.onRegisteredSW('/sw.js', registration)

    t = 30_000
    document.dispatchEvent(new Event('visibilitychange'))
    expect(registration.update).not.toHaveBeenCalled()

    t = 2 * 60_000
    document.dispatchEvent(new Event('visibilitychange'))
    expect(registration.update).toHaveBeenCalledTimes(1)
  })
})
