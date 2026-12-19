import { Suspense } from 'react'
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/clientErrorReporter.js', () => ({ reportClientError: vi.fn() }))

/**
 * Con la recarga por chunk viejo ya decidida, `import()` resuelve `undefined`
 * (staleChunkReload.js hace preventDefault). Lo que lo pidió no muestra error:
 * la sección sigue cargando y el boundary no pinta la pantalla de error.
 */
describe('recarga por chunk viejo en curso', () => {
  let stale
  let reportClientError

  beforeEach(async () => {
    stale = await import('../src/lib/staleChunkReload.js')
    ;({ reportClientError } = await import('../src/lib/clientErrorReporter.js'))
    stale.__resetStaleChunkReload()
    reportClientError.mockClear()
  })

  afterEach(() => {
    stale.__resetStaleChunkReload()
  })

  it('una sección de lazyWithRetry queda en su fallback, sin "reading default"', async () => {
    const { default: lazyWithRetry } = await import('../src/lib/lazyWithRetry.js')
    const { default: PageErrorBoundary } = await import(
      '../src/components/layout/PageErrorBoundary.jsx'
    )
    stale.reloadForStaleChunk(() => {})
    const Section = lazyWithRetry(() => Promise.resolve(undefined), { retries: 0 })

    let view
    await act(async () => {
      view = render(
        <PageErrorBoundary resetKey="x">
          <Suspense fallback={<p>cargando</p>}>
            <Section />
          </Suspense>
        </PageErrorBoundary>,
      )
    })

    expect(view.container.textContent).toBe('cargando')
    expect(reportClientError).not.toHaveBeenCalled()
  })

  it('PageErrorBoundary no pinta la pantalla de error ni la reporta', async () => {
    const { default: PageErrorBoundary } = await import(
      '../src/components/layout/PageErrorBoundary.jsx'
    )
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    stale.reloadForStaleChunk(() => {})
    function Broken() {
      throw new TypeError("Cannot read properties of undefined (reading 'default')")
    }

    const { container } = render(
      <PageErrorBoundary resetKey="x">
        <Broken />
      </PageErrorBoundary>,
    )

    expect(container.textContent).toBe('')
    expect(reportClientError).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('sin recarga en curso el error sigue su camino de siempre', async () => {
    const { default: lazyWithRetry } = await import('../src/lib/lazyWithRetry.js')
    const failing = lazyWithRetry(() => Promise.reject(new Error('roto de verdad')), { retries: 0 })
    await expect(failing.preload()).resolves.toBe(false)
  })
})
