// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Suspense, createElement } from 'react'
import { act, cleanup, render } from '@testing-library/react'
import lazyWithRetry from '../src/lib/lazyWithRetry.js'
import {
  listenForPreloadIntent,
  preloadView,
  prefetchViewsWhenIdle,
  registerViewPreloads,
  resetRoutePreloads,
  shouldPrefetchOnIdle,
} from '../src/lib/routePreload.js'

afterEach(() => {
  cleanup()
  resetRoutePreloads()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('lazyWithRetry.preload', () => {
  it('baja el chunk una sola vez aunque se precargue varias veces', async () => {
    const loader = vi.fn(async () => ({ default: () => null }))
    const Page = lazyWithRetry(loader)
    await expect(Page.preload()).resolves.toBe(true)
    await expect(Page.preload()).resolves.toBe(true)
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('una precarga fallida no queda cacheada: la próxima vuelve a intentar', async () => {
    const loader = vi
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({ default: () => null })
    const Page = lazyWithRetry(loader, { retries: 0 })
    await expect(Page.preload()).resolves.toBe(false)
    await expect(Page.preload()).resolves.toBe(true)
    expect(loader).toHaveBeenCalledTimes(2)
  })
  it('ya precargada, la sección se pinta en el primer render, sin fallback', async () => {
    const Page = lazyWithRetry(async () => ({
      default: ({ title }) => createElement('h1', null, title),
    }))
    await Page.preload()
    let view
    act(() => {
      view = render(
        createElement(
          Suspense,
          { fallback: createElement('p', null, 'cargando') },
          createElement(Page, { title: 'Resultados' }),
        ),
      )
    })
    expect(view.container.textContent).toBe('Resultados')
  })
})

describe('routePreload', () => {
  it('preloadView baja la vista registrada una vez', async () => {
    const preload = vi.fn(async () => true)
    registerViewPreloads({ results: { preload }, plain: () => null })
    expect(preloadView('results')).toBe(true)
    expect(preloadView('results')).toBe(false)
    expect(preloadView('plain')).toBe(false)
    expect(preloadView('desconocida')).toBe(false)
    expect(preload).toHaveBeenCalledTimes(1)
  })

  it('si la precarga falla, un gesto posterior la reintenta', async () => {
    const preload = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
    registerViewPreloads({ records: { preload } })
    preloadView('records')
    await flush()
    expect(preloadView('records')).toBe(true)
    expect(preload).toHaveBeenCalledTimes(2)
  })

  it('pasar el mouse por un link marcado o por un <a> interno precarga su vista', () => {
    const results = vi.fn(async () => true)
    const records = vi.fn(async () => true)
    registerViewPreloads({ results: { preload: results }, records: { preload: records } })
    document.body.innerHTML = `
      <button data-preload-view="results"><span id="inner">Resultados</span></button>
      <a id="internal" href="/records">Récords</a>
      <a id="external" href="https://otro.example/records">Afuera</a>`
    const stop = listenForPreloadIntent({
      resolvePath: (path) => (path === '/records' ? 'records' : null),
    })

    document.getElementById('external').dispatchEvent(new Event('pointerover', { bubbles: true }))
    expect(records).not.toHaveBeenCalled()

    document.getElementById('inner').dispatchEvent(new Event('pointerover', { bubbles: true }))
    document.getElementById('internal').dispatchEvent(new Event('focusin', { bubbles: true }))
    expect(results).toHaveBeenCalledTimes(1)
    expect(records).toHaveBeenCalledTimes(1)
    stop()
  })

  it('en momentos libres baja las vistas en orden, de a una', async () => {
    vi.useFakeTimers()
    const order = []
    const make = (view) => ({
      preload: vi.fn(async () => {
        order.push(view)
        return true
      }),
    })
    registerViewPreloads({ events: make('events'), results: make('results') })
    prefetchViewsWhenIdle(['events', 'results'], { startDelayMs: 100 })
    await vi.advanceTimersByTimeAsync(99)
    expect(order).toEqual([])
    await vi.advanceTimersByTimeAsync(2000)
    expect(order).toEqual(['events', 'results'])
  })

  it('cancelar la precarga ociosa corta la cola', async () => {
    vi.useFakeTimers()
    const preload = vi.fn(async () => true)
    registerViewPreloads({ events: { preload } })
    const cancel = prefetchViewsWhenIdle(['events'], { startDelayMs: 100 })
    cancel()
    await vi.advanceTimersByTimeAsync(3000)
    expect(preload).not.toHaveBeenCalled()
  })

  it('con ahorro de datos o 2G no precarga en segundo plano', () => {
    expect(shouldPrefetchOnIdle(undefined)).toBe(true)
    expect(shouldPrefetchOnIdle({ effectiveType: '4g' })).toBe(true)
    expect(shouldPrefetchOnIdle({ saveData: true, effectiveType: '4g' })).toBe(false)
    expect(shouldPrefetchOnIdle({ effectiveType: '2g' })).toBe(false)
    expect(shouldPrefetchOnIdle({ effectiveType: 'slow-2g' })).toBe(false)
  })
})
