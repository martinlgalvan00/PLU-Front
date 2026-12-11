import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MobileTabBar from '../src/components/layout/MobileTabBar.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { MOBILE_MENU_TOGGLE_EVENT, announceMobileMenuState } from '../src/lib/mobileMenu.js'
import MotionProvider from '../src/motion/MotionProvider.tsx'

const originalMatchMedia = window.matchMedia

function stubViewport(narrow) {
  window.matchMedia = (query) => ({
    matches: query.includes('max-width') ? narrow : false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  })
}

function renderBar(props = {}) {
  const onNavigate = vi.fn()
  const utils = render(
    <I18nProvider>
      <MotionProvider>
        <MobileTabBar view="home" onNavigate={onNavigate} {...props} />
      </MotionProvider>
    </I18nProvider>,
  )
  return { onNavigate, ...utils }
}

beforeEach(() => {
  stubViewport(true)
  window.scrollTo = vi.fn()
})

afterEach(() => {
  cleanup()
  window.matchMedia = originalMatchMedia
})

describe('MobileTabBar', () => {
  it('tres destinos, la cuenta y Más, con la vista actual marcada', async () => {
    const { onNavigate } = renderBar({ view: 'results' })

    const nav = screen.getByRole('navigation', { name: 'Accesos rápidos' })
    expect(nav.querySelectorAll('button')).toHaveLength(5)
    expect(screen.getByRole('button', { name: 'Resultados' }).getAttribute('aria-current')).toBe(
      'page',
    )
    expect(screen.getByRole('button', { name: 'Inicio' }).getAttribute('aria-current')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Calendario' }))
    // La pestaña responde ya; la página sale un cuadro después.
    const calendar = screen.getByRole('button', { name: 'Calendario' })
    expect(calendar.className).toContain('is-active')
    expect(calendar.getAttribute('aria-current')).toBeNull()
    expect(onNavigate).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(onNavigate).toHaveBeenCalledWith('events'))
  })

  it('si la navegación no ocurre, la pestaña marcada vuelve a la página actual', async () => {
    const { onNavigate } = renderBar({ view: 'results' })
    fireEvent.click(screen.getByRole('button', { name: 'Calendario' }))
    await vi.waitFor(() => expect(onNavigate).toHaveBeenCalledWith('events'))
    // `view` sigue en results (la navegación se canceló).
    await vi.waitFor(() =>
      expect(screen.getByRole('button', { name: 'Resultados' }).className).toContain('is-active'),
    )
    expect(screen.getByRole('button', { name: 'Calendario' }).className).not.toContain('is-active')
  })

  it('Más abre el menú del navbar y refleja si está abierto', () => {
    const onToggle = vi.fn()
    window.addEventListener(MOBILE_MENU_TOGGLE_EVENT, onToggle)
    renderBar()

    const more = screen.getByRole('button', { name: 'Más' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(more)
    expect(onToggle).toHaveBeenCalledTimes(1)
    expect(onToggle.mock.calls[0][0].detail.trigger).toBe(more)

    act(() => announceMobileMenuState(true))
    expect(more.getAttribute('aria-expanded')).toBe('true')
    window.removeEventListener(MOBILE_MENU_TOGGLE_EVENT, onToggle)
  })

  it('una página que vive en el menú marca Más', () => {
    renderBar({ view: 'members' })
    expect(screen.getByRole('button', { name: 'Más' }).className).toContain('is-active')
  })

  it('la Tienda vive en Más: no tiene pestaña y la marca Más', () => {
    renderBar({ view: 'shop' })
    expect(screen.queryByRole('button', { name: 'Tienda' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Más' }).className).toContain('is-active')
  })

  it('sin sesión la cuenta dice Acceder y pide el perfil (el login vuelve a la cuenta)', async () => {
    const { onNavigate } = renderBar()
    fireEvent.click(screen.getByRole('button', { name: 'Acceder' }))
    await vi.waitFor(() => expect(onNavigate).toHaveBeenCalledWith('profile'))
  })

  it('con sesión muestra la inicial y marca la cuenta en el perfil', () => {
    renderBar({ view: 'profile', session: { name: 'Martina Rivas', role: 'athlete_plu' } })
    const account = screen.getByRole('button', { name: 'Mi cuenta' })
    expect(account.getAttribute('aria-current')).toBe('page')
    expect(account.querySelector('.mobile-tab-bar__avatar')?.textContent).toBe('M')
    expect(screen.getByRole('button', { name: 'Más' }).className).not.toContain('is-active')
  })

  it('el staff también va a su perfil desde la cuenta, no al panel', async () => {
    const { onNavigate } = renderBar({
      session: { id: 'staff-1', name: 'Admin PLU', role: 'admin_plu_arg' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Mi cuenta' }))
    await vi.waitFor(() => expect(onNavigate).toHaveBeenCalledWith('profile'))
    expect(onNavigate).not.toHaveBeenCalledWith('admin')
  })

  it('mientras se resuelve la sesión la cuenta guarda su lugar sin botón', () => {
    renderBar({ sessionPending: true })
    const nav = screen.getByRole('navigation', { name: 'Accesos rápidos' })
    expect(nav.querySelectorAll('button')).toHaveLength(4)
    expect(nav.querySelector('.mobile-tab-bar__placeholder')).toBeTruthy()
  })

  it('avisa un aviso sin leer en el nombre accesible de Más', () => {
    renderBar({ profileNoticeUnread: true })
    expect(screen.getByRole('button', { name: /^Más\s*,\s*tenés un aviso sin leer$/ })).toBeTruthy()
  })

  it('no se monta en checkout ni en escritorio, y publica data-tab-bar sólo visible', () => {
    const { rerender } = renderBar()
    expect(document.documentElement.dataset.tabBar).toBe('on')

    rerender(
      <I18nProvider>
        <MotionProvider>
          <MobileTabBar view="competition" onNavigate={() => {}} />
        </MotionProvider>
      </I18nProvider>,
    )
    expect(screen.queryByRole('navigation', { name: 'Accesos rápidos' })).toBeNull()
    expect(document.documentElement.dataset.tabBar).toBeUndefined()
    cleanup()

    stubViewport(false)
    renderBar()
    expect(screen.queryByRole('navigation', { name: 'Accesos rápidos' })).toBeNull()
  })
})
