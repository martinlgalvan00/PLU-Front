import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

// El guardián vive en línea en index.html: corre antes del JS de entrada, que
// es justo lo que puede faltar después de un deploy. Se lo extrae y se ejecuta
// con un window de prueba.
const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')
const guardSource = html.slice(
  html.indexOf('plu-boot-stale-entry:start'),
  html.indexOf('/* plu-boot-stale-entry:end */'),
)
const guardBody = guardSource.slice(guardSource.indexOf('*/') + 2)

function setup({ online = true, mounted = false, storage = new Map() } = {}) {
  let handler = null
  const reload = vi.fn()
  const window = {
    addEventListener: (type, fn, capture) => {
      if (type === 'error' && capture === true) handler = fn
    },
    location: { reload },
  }
  const document = {
    getElementById: (id) => (id === 'root' ? { childElementCount: mounted ? 1 : 0 } : null),
  }
  const sessionStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, value),
  }
  new Function('window', 'document', 'navigator', 'sessionStorage', guardBody)(
    window,
    document,
    { onLine: online },
    sessionStorage,
  )
  const fire = (src, tagName = 'SCRIPT') => handler?.({ target: { tagName, src } })
  return { fire, reload, storage, registered: () => Boolean(handler) }
}

const ENTRY = 'https://plu.example/assets/index--F6DziCn.js'

describe('guardián del JS de entrada en index.html', () => {
  it('está en el head, antes del script de entrada', () => {
    expect(guardBody).toContain('addEventListener(')
    expect(html.indexOf('plu-boot-stale-entry:start')).toBeLessThan(
      html.indexOf('src="/src/main.jsx"'),
    )
  })

  it('recarga una vez si el JS de entrada no carga y la app no montó', () => {
    const page = setup()
    expect(page.registered()).toBe(true)
    page.fire(ENTRY)
    expect(page.reload).toHaveBeenCalledTimes(1)
    expect(page.storage.get('plu-stale-chunk-reload-at')).toBeTruthy()
  })

  it('no entra en bucle: dentro del enfriamiento no vuelve a recargar', () => {
    const storage = new Map([['plu-stale-chunk-reload-at', String(Date.now())]])
    const page = setup({ storage })
    page.fire(ENTRY)
    expect(page.reload).not.toHaveBeenCalled()
  })

  it('no recarga sin señal ni con la app ya montada', () => {
    const offline = setup({ online: false })
    offline.fire(ENTRY)
    expect(offline.reload).not.toHaveBeenCalled()

    const mounted = setup({ mounted: true })
    mounted.fire(ENTRY)
    expect(mounted.reload).not.toHaveBeenCalled()
  })

  it('ignora errores que no son un JS propio de /assets/', () => {
    const page = setup()
    page.fire('https://sdk.mercadopago.com/js/v2')
    page.fire('https://plu.example/assets/logo.png', 'IMG')
    page.fire('https://plu.example/assets/index-abc.css', 'LINK')
    expect(page.reload).not.toHaveBeenCalled()
  })
})
