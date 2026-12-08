import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// El estado del arranque vive a nivel módulo: cada caso es una carga nueva.
async function loadModule() {
  vi.resetModules()
  return import('../src/lib/bootReveal.js')
}

function mountBoot() {
  document.documentElement.setAttribute('data-boot', 'hold')
  document.body.innerHTML = `
    <div id="plu-boot" data-mode="full">
      <div class="plu-boot__veil"></div>
      <div class="plu-boot__mark"><img class="plu-boot__seal" alt="" /><span class="plu-boot__line"></span></div>
    </div>
    <div id="root"></div>`
  return document.getElementById('root')
}

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (callback) => setTimeout(callback, 0))
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  document.documentElement.removeAttribute('data-boot')
  document.documentElement.removeAttribute('data-boot-handoff')
})

describe('arranque (bootReveal)', () => {
  it('sin escudo de arranque (tests, embeds) nada espera: revelado y quieto', async () => {
    const { isBootRevealed, isIntroSettled, onIntroSettled } = await loadModule()
    const settled = vi.fn()

    onIntroSettled(settled)

    expect(isBootRevealed()).toBe(true)
    expect(isIntroSettled()).toBe(true)
    expect(settled).toHaveBeenCalledTimes(1)
  })

  it('espera a que la página tenga contenido, después quita el arranque y avisa', async () => {
    const root = mountBoot()
    const { startBootReveal, isBootRevealed, onBootRevealed, onIntroSettled } = await loadModule()
    const revealed = vi.fn()
    const settled = vi.fn()
    onBootRevealed(revealed)
    onIntroSettled(settled)

    // Todavía cargando la sección: el arranque sigue.
    root.innerHTML = '<div id="main-content"><div class="page-load-fallback"></div></div>'
    const started = startBootReveal(root)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(isBootRevealed()).toBe(false)
    expect(document.getElementById('plu-boot')).toBeTruthy()
    expect(revealed).not.toHaveBeenCalled()

    // Llega la página.
    root.querySelector('#main-content').innerHTML = '<section>Portada</section>'
    await started

    expect(document.getElementById('plu-boot')).toBeNull()
    expect(document.documentElement.getAttribute('data-boot')).toBe('done')
    expect(revealed).toHaveBeenCalledTimes(1)
    // jsdom no anima: sin traspaso, la entrada queda resuelta enseguida.
    expect(settled).toHaveBeenCalledTimes(1)
  })

  it('si el tope de index.html ya quitó el arranque, no anima un nodo suelto', async () => {
    const root = mountBoot()
    const { startBootReveal, isIntroSettled } = await loadModule()
    root.innerHTML = '<div id="main-content"><section>Portada</section></div>'

    const started = startBootReveal(root)
    document.getElementById('plu-boot').remove()
    await started

    expect(isIntroSettled()).toBe(true)
    expect(document.documentElement.getAttribute('data-boot')).toBe('done')
  })
})
