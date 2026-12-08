import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import HelpDock from '../src/components/ui/HelpDock.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

let narrow = true
const realMatchMedia = window.matchMedia

beforeEach(() => {
  narrow = true
  window.matchMedia = (query) => ({
    matches: query.includes('max-width: 900px') ? narrow : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })
  Object.defineProperty(document.documentElement, 'scrollHeight', {
    configurable: true,
    value: 6000,
  })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
  window.scrollY = 0
})

afterEach(() => {
  cleanup()
  window.matchMedia = realMatchMedia
})

async function scrollTo(y) {
  await act(async () => {
    window.scrollY = y
    window.dispatchEvent(new Event('scroll'))
    await new Promise((resolve) => window.requestAnimationFrame(() => resolve()))
  })
}

function renderDock(props = {}) {
  const { container } = render(
    <I18nProvider>
      <HelpDock {...props} />
    </I18nProvider>,
  )
  return () => document.body.querySelector('.help-dock')?.hasAttribute('data-tucked') ?? container
}

describe('HelpDock · se guarda al scrollear en pantallas angostas', () => {
  it('se guarda al bajar y vuelve al subir', async () => {
    const tucked = renderDock()
    await scrollTo(400)
    expect(tucked()).toBe(true)
    await scrollTo(300)
    expect(tucked()).toBe(false)
  })

  it('cerca del principio y del final de la página siempre está', async () => {
    const tucked = renderDock()
    await scrollTo(60)
    expect(tucked()).toBe(false)
    await scrollTo(5150)
    expect(tucked()).toBe(false)
  })

  it('en pantallas anchas no se guarda', async () => {
    narrow = false
    const tucked = renderDock()
    await scrollTo(400)
    expect(tucked()).toBe(false)
  })

  it('con el panel abierto no se guarda', async () => {
    const tucked = renderDock({ open: true })
    await scrollTo(400)
    expect(tucked()).toBe(false)
  })
})
