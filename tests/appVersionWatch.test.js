import { describe, expect, it, vi } from 'vitest'
import { fetchDeployedBuild, isTyping, shouldReloadFor } from '../src/lib/appVersionWatch.js'

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
  }
}

describe('shouldReloadFor', () => {
  it('recarga cuando el build publicado es otro', () => {
    expect(shouldReloadFor('b2', { current: 'b1', storage: memoryStorage() })).toBe(true)
  })

  it('no recarga con el mismo build, sin dato o en dev', () => {
    expect(shouldReloadFor('b1', { current: 'b1', storage: memoryStorage() })).toBe(false)
    expect(shouldReloadFor(null, { current: 'b1', storage: memoryStorage() })).toBe(false)
    expect(shouldReloadFor('b2', { current: 'dev', storage: memoryStorage() })).toBe(false)
  })

  it('una sola recarga por versión: si la CDN sigue propagando no entra en bucle', () => {
    const storage = memoryStorage({ 'plu-app-version-reloaded-for': 'b2' })
    expect(shouldReloadFor('b2', { current: 'b1', storage })).toBe(false)
    // Un deploy posterior sí vuelve a recargar.
    expect(shouldReloadFor('b3', { current: 'b1', storage })).toBe(true)
  })

  it('sin storage usable no recarga (no puede evitar el bucle)', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked')
      },
    }
    expect(shouldReloadFor('b2', { current: 'b1', storage: broken })).toBe(false)
  })
})

describe('fetchDeployedBuild', () => {
  it('lee el build y pide sin caché', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ build: 'abc' }) }))
    await expect(fetchDeployedBuild(fetchImpl)).resolves.toBe('abc')
    expect(fetchImpl.mock.calls[0][0]).toMatch(/^\/version\.json\?t=\d+$/)
    expect(fetchImpl.mock.calls[0][1]).toEqual({ cache: 'no-store' })
  })

  it('sin señal, error o respuesta rara: null', async () => {
    await expect(fetchDeployedBuild(async () => ({ ok: false }))).resolves.toBeNull()
    await expect(
      fetchDeployedBuild(async () => {
        throw new TypeError('offline')
      }),
    ).resolves.toBeNull()
    // Un index.html servido en lugar del JSON (rewrite del SPA) no es una versión.
    await expect(
      fetchDeployedBuild(async () => ({
        ok: true,
        json: async () => {
          throw new SyntaxError('Unexpected token <')
        },
      })),
    ).resolves.toBeNull()
    await expect(
      fetchDeployedBuild(async () => ({ ok: true, json: async () => ({}) })),
    ).resolves.toBeNull()
  })
})

describe('isTyping', () => {
  const docWith = (el) => ({ activeElement: el })
  const input = (type) => ({ tagName: 'INPUT', getAttribute: () => type })

  it('campo de texto, textarea o editable: está escribiendo', () => {
    expect(isTyping(docWith(input('text')))).toBe(true)
    expect(isTyping(docWith(input('password')))).toBe(true)
    expect(isTyping(docWith(input(null)))).toBe(true)
    expect(isTyping(docWith({ tagName: 'TEXTAREA' }))).toBe(true)
    expect(isTyping(docWith({ tagName: 'DIV', isContentEditable: true }))).toBe(true)
  })

  it('botón, casilla o nada enfocado: no', () => {
    expect(isTyping(docWith(input('checkbox')))).toBe(false)
    expect(isTyping(docWith({ tagName: 'BUTTON' }))).toBe(false)
    expect(isTyping(docWith(null))).toBe(false)
  })
})
