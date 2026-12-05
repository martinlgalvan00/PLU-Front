import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MobileTabBar from '../src/components/layout/MobileTabBar.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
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
  it('sin sesión: cuatro destinos y Acceder, con la vista actual marcada', () => {
    const { onNavigate } = renderBar({ view: 'results' })

    const nav = screen.getByRole('navigation', { name: 'Accesos rápidos' })
    expect(nav.querySelectorAll('button')).toHaveLength(5)
    expect(screen.getByRole('button', { name: 'Resultados' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('button', { name: 'Inicio' }).getAttribute('aria-current')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Acceder' }))
    expect(onNavigate).toHaveBeenCalledWith('login')
    fireEvent.click(screen.getByRole('button', { name: 'Calendario' }))
    expect(onNavigate).toHaveBeenCalledWith('events')
  })

  it('el tab de cuenta replica la regla del navbar: atleta → perfil, staff → panel', () => {
    const athlete = renderBar({ session: { id: 'a1', role: 'athlete_plu' }, view: 'profile' })
    const account = screen.getByRole('button', { name: 'Mi cuenta' })
    expect(account.getAttribute('aria-current')).toBe('page')
    fireEvent.click(account)
    expect(athlete.onNavigate).toHaveBeenCalledWith('profile')
    cleanup()

    const admin = renderBar({ session: { id: 's1', role: 'super_admin', permissions: ['admin.events.read'] } })
    fireEvent.click(screen.getByRole('button', { name: 'Panel' }))
    expect(admin.onNavigate).toHaveBeenCalledWith('admin')
    cleanup()

    const bridge = renderBar({ session: { id: 'a2', role: 'athlete_plu', staffAvailable: true } })
    fireEvent.click(screen.getByRole('button', { name: 'Panel' }))
    expect(bridge.onNavigate).toHaveBeenCalledWith('admin')
  })

  it('avisa un aviso sin leer en el nombre accesible de la cuenta', () => {
    renderBar({ session: { id: 'a1', role: 'athlete_plu' }, profileNoticeUnread: true })
    expect(screen.getByRole('button', { name: /^Mi cuenta\s*,\s*tenés un aviso sin leer$/ })).toBeTruthy()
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
