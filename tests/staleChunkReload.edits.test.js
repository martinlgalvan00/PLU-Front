import { describe, expect, it, vi } from 'vitest'

/**
 * Tras un deploy, volver a la pestaña precarga chunks que ya no existen. Con
 * algo cargado en la página no se recarga (se perdía el formulario): se avisa.
 */
describe('chunk viejo con algo cargado en la página', () => {
  it('no recarga ni frena el error: muestra el aviso de versión nueva', async () => {
    vi.resetModules()
    const { reloadOnStaleChunks } = await import('../src/lib/staleChunkReload.js')
    const notice = await import('../src/lib/appUpdateNotice.js')
    reloadOnStaleChunks()

    const select = document.createElement('select')
    document.body.append(select)
    select.dispatchEvent(new Event('change', { bubbles: true }))
    select.remove()

    const event = new Event('vite:preloadError', { cancelable: true })
    window.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect(notice.isAppUpdateReady()).toBe(true)
  })
})
