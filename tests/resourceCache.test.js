// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import {
  fetchResource,
  peekResource,
  prefetchResource,
  resetResourceCache,
  useResource,
} from '../src/lib/resourceCache.js'
import {
  listenForPreloadIntent,
  resetRoutePreloads,
  setViewDataPrefetcher,
} from '../src/lib/routePreload.js'

afterEach(() => {
  cleanup()
  resetResourceCache()
  resetRoutePreloads()
  vi.useRealTimers()
})

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function Probe({ fetcher, resourceKey = 'k', maxAgeMs }) {
  const { data, status } = useResource(resourceKey, fetcher, { maxAgeMs })
  return createElement('p', { 'data-testid': 'probe' }, `${status}:${data ?? '-'}`)
}

describe('resourceCache', () => {
  it('comparte el pedido en vuelo y no repite mientras está fresco', async () => {
    const fetcher = vi.fn().mockResolvedValue('a')
    await Promise.all([fetchResource('k', fetcher), fetchResource('k', fetcher)])
    await fetchResource('k', fetcher)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(peekResource('k')).toBe('a')
  })

  it('force vuelve a pedir pero sigue compartiendo el pedido en vuelo', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce('a').mockResolvedValue('b')
    await fetchResource('k', fetcher)
    const [first, second] = await Promise.all([
      fetchResource('k', fetcher, { force: true }),
      fetchResource('k', fetcher, { force: true }),
    ])
    expect([first, second]).toEqual(['b', 'b'])
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('un error no queda guardado: el próximo pedido reintenta', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error('red')).mockResolvedValue('ok')
    expect(await prefetchResource('k', fetcher)).toBe(false)
    expect(peekResource('k')).toBeUndefined()
    expect(await fetchResource('k', fetcher)).toBe('ok')
  })

  it('con datos en memoria la página arranca pintada, sin estado de carga', async () => {
    await fetchResource('k', () => Promise.resolve('listo'))
    render(createElement(Probe, { fetcher: vi.fn().mockResolvedValue('listo') }))
    expect(screen.getByTestId('probe').textContent).toBe('ready:listo')
  })

  it('datos viejos: muestra lo que hay y actualiza detrás', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    await fetchResource('k', () => Promise.resolve('viejo'))
    vi.setSystemTime(Date.now() + 120_000)
    const next = deferred()
    render(createElement(Probe, { fetcher: () => next.promise, maxAgeMs: 60_000 }))
    expect(screen.getByTestId('probe').textContent).toBe('ready:viejo')
    await act(async () => next.resolve('nuevo'))
    expect(screen.getByTestId('probe').textContent).toBe('ready:nuevo')
  })

  it('un error después de mostrar datos no los pisa', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    await fetchResource('k', () => Promise.resolve('guardado'))
    vi.setSystemTime(Date.now() + 120_000)
    const next = deferred()
    render(createElement(Probe, { fetcher: () => next.promise, maxAgeMs: 60_000 }))
    await act(async () => next.reject(new Error('red')))
    expect(screen.getByTestId('probe').textContent).toBe('ready:guardado')
  })

  it('sin datos y con error queda en error', async () => {
    render(createElement(Probe, { fetcher: () => Promise.reject(new Error('red')) }))
    expect(screen.getByTestId('probe').textContent).toBe('loading:-')
    await act(async () => {})
    expect(screen.getByTestId('probe').textContent).toBe('error:-')
  })

  it('una precarga que llega con la página montada se refleja', async () => {
    const pending = deferred()
    render(createElement(Probe, { fetcher: () => pending.promise }))
    await act(async () => pending.resolve('precargado'))
    expect(screen.getByTestId('probe').textContent).toBe('ready:precargado')
  })
})

describe('precarga de datos por intención', () => {
  it('pasar el mouse por un link pide los datos de la vista, una vez cada tanto', async () => {
    const prefetch = vi.fn()
    setViewDataPrefetcher(prefetch)
    const stop = listenForPreloadIntent({ resolvePath: () => null })
    const link = document.createElement('button')
    link.dataset.preloadView = 'results'
    document.body.append(link)
    link.dispatchEvent(new Event('pointerover', { bubbles: true }))
    link.dispatchEvent(new Event('pointerover', { bubbles: true }))
    await Promise.resolve()
    await Promise.resolve()
    expect(prefetch).toHaveBeenCalledTimes(1)
    expect(prefetch).toHaveBeenCalledWith('results')
    stop()
    link.remove()
  })
})

describe('precarga en ocio', () => {
  it('baja primero el código que pide los datos', async () => {
    vi.useFakeTimers()
    const { prefetchViewsWhenIdle } = await import('../src/lib/routePreload.js')
    const warm = vi.fn().mockResolvedValue(undefined)
    setViewDataPrefetcher(() => {}, { warm })
    const cancel = prefetchViewsWhenIdle([], { startDelayMs: 10 })
    await vi.advanceTimersByTimeAsync(5000)
    expect(warm).toHaveBeenCalledTimes(1)
    cancel()
  })
})
