import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'

vi.mock('../src/lib/clientErrorReporter.js', () => ({ reportClientError: vi.fn() }))

/**
 * Una pieza diferida que no es la vista (panel de ayuda) con su chunk viejo
 * tras un deploy no puede desmontar la app: se omite y se avisa la versión.
 */
describe('OptionalChunkBoundary', () => {
  it('si el chunk no baja, no muestra la pieza, deja el resto y avisa la versión nueva', async () => {
    const { default: OptionalChunkBoundary } = await import(
      '../src/components/layout/OptionalChunkBoundary.jsx'
    )
    const notice = await import('../src/lib/appUpdateNotice.js')
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    function Broken() {
      throw new TypeError('Failed to fetch dynamically imported module: /assets/HelpPanel-old.js')
    }

    const { container } = render(
      <div>
        <p>formulario</p>
        <OptionalChunkBoundary>
          <Broken />
        </OptionalChunkBoundary>
      </div>,
    )

    expect(container.textContent).toBe('formulario')
    expect(notice.isAppUpdateReady()).toBe(true)
    spy.mockRestore()
  })
})
