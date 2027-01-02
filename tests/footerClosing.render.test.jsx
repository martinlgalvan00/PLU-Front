import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import Footer from '../src/components/layout/Footer.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

beforeAll(() => {
  window.matchMedia ??= (query) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })
})

afterEach(() => {
  cleanup()
})

function renderFooter(props) {
  const onNavigate = vi.fn()
  render(
    <I18nProvider>
      <Footer onNavigate={onNavigate} {...props} />
    </I18nProvider>,
  )
  return onNavigate
}

const closingTitle = () => screen.queryByRole('heading', { level: 2 })

describe('Footer · cierre según la página', () => {
  it('en el home invita a afiliarse', () => {
    const onNavigate = renderFooter({ view: 'home' })
    expect(closingTitle().textContent).toBe('Afiliate para competir.')
    fireEvent.click(screen.getByRole('button', { name: /Afiliarme ahora/ }))
    expect(onNavigate).toHaveBeenCalledWith('members')
  })

  it('donde la página ya tiene su acción no repite el cierre', () => {
    for (const view of ['members', 'shop', 'faq', 'contact', 'national', 'eventPage', 'thanks']) {
      renderFooter({ view })
      expect(closingTitle(), view).toBeNull()
      cleanup()
    }
  })

  it('en el calendario recuerda que para competir primero va la afiliación', () => {
    const onNavigate = renderFooter({ view: 'events' })
    expect(closingTitle().textContent).toBe('Primero, la afiliación.')
    fireEvent.click(screen.getByRole('button', { name: /Afiliarme ahora/ }))
    expect(onNavigate).toHaveBeenCalledWith('members')
  })

  it('en resultados y récords lleva al calendario', () => {
    const onNavigate = renderFooter({ view: 'records' })
    expect(closingTitle().textContent).toBe('Las marcas salen de la tarima.')
    fireEvent.click(screen.getByRole('button', { name: /Ver calendario/ }))
    expect(onNavigate).toHaveBeenCalledWith('events')
  })

  it('checkoutFocus sigue apagando el cierre en el área logueada', () => {
    renderFooter({ view: 'home', checkoutFocus: true })
    expect(closingTitle()).toBeNull()
  })
})
