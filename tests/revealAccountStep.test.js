// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { revealAccountStep } from '../src/lib/navigation.js'

function mount(html) {
  document.body.insertAdjacentHTML('beforeend', html)
  const node = document.body.lastElementChild
  node.scrollIntoView = vi.fn()
  node.focus = vi.fn()
  return node
}

describe('revealAccountStep', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'performance'] })
    window.matchMedia = vi.fn(() => ({ matches: false }))
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('lleva al bloque y le da foco cuando ya está montado', async () => {
    const node = mount('<section data-account-documents tabindex="-1"></section>')
    revealAccountStep('[data-account-documents]')
    await vi.advanceTimersByTimeAsync(50)
    expect(node.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
    expect(node.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('espera a que el bloque monte después de cambiar de ficha', async () => {
    revealAccountStep('[data-account-documents]')
    await vi.advanceTimersByTimeAsync(400)
    const node = mount('<section data-account-documents tabindex="-1"></section>')
    await vi.advanceTimersByTimeAsync(100)
    expect(node.scrollIntoView).toHaveBeenCalled()
    expect(node.focus).toHaveBeenCalled()
  })

  it('con reduced-motion el desplazamiento es seco', async () => {
    window.matchMedia = vi.fn(() => ({ matches: true }))
    const node = mount('<section data-account-documents tabindex="-1"></section>')
    revealAccountStep('[data-account-documents]')
    await vi.advanceTimersByTimeAsync(50)
    expect(node.scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' })
  })

  it('si el bloque nunca aparece, sube al principio de la cuenta: el clic no queda mudo', async () => {
    const main = mount('<main class="account-main"></main>')
    revealAccountStep('[data-account-documents]', { timeoutMs: 500 })
    await vi.advanceTimersByTimeAsync(800)
    expect(main.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
  })
})
