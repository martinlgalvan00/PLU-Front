import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ResponsivePhoto from '../src/components/ui/ResponsivePhoto.jsx'
import { shouldRevealImage } from '../src/components/ui/imageReveal.js'

const proto = window.HTMLImageElement.prototype
let animate
let completeSpy

beforeEach(() => {
  animate = vi.fn()
  proto.animate = animate
  proto.decode = () => Promise.resolve()
  completeSpy = vi.spyOn(proto, 'complete', 'get').mockReturnValue(false)
  window.matchMedia = vi.fn(() => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }))
})

afterEach(() => {
  cleanup()
  delete proto.animate
  delete proto.decode
  completeSpy.mockRestore()
  document.documentElement.removeAttribute('data-motion-preference')
})

describe('llegada de fotos diferidas', () => {
  it('la foto principal nunca se funde (no demora el LCP)', () => {
    expect(shouldRevealImage({ loading: 'eager' })).toBe(false)
    expect(shouldRevealImage({ fetchPriority: 'high' })).toBe(false)
    expect(shouldRevealImage({ loading: 'lazy' })).toBe(true)
  })

  it('espera oculta y al cargar se funde hasta su opacidad', async () => {
    const { container } = render(<ResponsivePhoto src="/a.jpg" alt="Foto" />)
    const img = container.querySelector('img')
    expect(img.dataset.reveal).toBe('pending')

    img.dispatchEvent(new Event('load'))
    await vi.waitFor(() => expect(animate).toHaveBeenCalledTimes(1))
    expect(img.dataset.reveal).toBeUndefined()
    const [keyframes, options] = animate.mock.calls[0]
    expect(keyframes[0]).toEqual({ opacity: 0 })
    expect(options.duration).toBeGreaterThan(0)
  })

  it('si la foto falla, no queda oculta', () => {
    const { container } = render(<ResponsivePhoto src="/roto.jpg" alt="" />)
    const img = container.querySelector('img')
    img.dispatchEvent(new Event('error'))
    expect(img.dataset.reveal).toBeUndefined()
    expect(animate).not.toHaveBeenCalled()
  })

  it('ya en caché, en eager o en modo Rendimiento se muestra sin fundido', () => {
    completeSpy.mockReturnValue(true)
    const cached = render(<ResponsivePhoto src="/a.jpg" alt="" />)
    expect(cached.container.querySelector('img').dataset.reveal).toBeUndefined()
    cleanup()

    completeSpy.mockReturnValue(false)
    const eager = render(<ResponsivePhoto src="/a.jpg" alt="" loading="eager" />)
    expect(eager.container.querySelector('img').dataset.reveal).toBeUndefined()
    cleanup()

    document.documentElement.setAttribute('data-motion-preference', 'performance')
    const still = render(<ResponsivePhoto src="/a.jpg" alt="" />)
    expect(still.container.querySelector('img').dataset.reveal).toBeUndefined()
  })
})
