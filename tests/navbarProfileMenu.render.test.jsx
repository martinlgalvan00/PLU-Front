import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import NavbarPublic from '../src/components/layout/NavbarPublic.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import MotionProvider from '../src/motion/MotionProvider.tsx'
import { ThemeProvider } from '../src/providers/ThemeProvider.jsx'

beforeAll(() => {
  window.scrollTo = () => {}
  window.matchMedia ??= (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderNav(session, { onLogout = vi.fn(), onNavigate = vi.fn() } = {}) {
  return {
    onLogout,
    onNavigate,
    ...render(
      <I18nProvider>
        <ThemeProvider>
          <MotionProvider>
            <NavbarPublic
              activeView="profile"
              onNavigate={onNavigate}
              onLogout={onLogout}
              session={session}
            />
          </MotionProvider>
        </ThemeProvider>
      </I18nProvider>,
    ),
  }
}

describe('NavbarPublic profile menu', () => {
  it('opens Perfil and logout when tapping the account mark', () => {
    renderNav({ name: 'Agustin Di Santo', role: 'athlete_plu' })

    const trigger = document.getElementById('plu-profile-menu-trigger')
    expect(trigger).toBeTruthy()
    expect(screen.queryByRole('menu')).toBeNull()

    fireEvent.click(trigger)

    expect(screen.getByRole('menu')).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /^perfil$/i })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /cerrar sesión/i })).toBeTruthy()
    expect(screen.getByText('Atleta oficial')).toBeTruthy()
  })

  it('centers the profile menu in a narrow viewport', () => {
    const viewportWidth = 360
    vi.stubGlobal('innerWidth', viewportWidth)

    renderNav({ name: 'Agustin Di Santo', role: 'admin' })

    const trigger = document.getElementById('plu-profile-menu-trigger-mobile')
    expect(trigger).toBeTruthy()
    fireEvent.click(trigger)

    const menu = screen.getByRole('menu')
    const menuWidth = Math.min(272, viewportWidth - 24)
    expect(menu.style.left).toBe(`${Math.round((viewportWidth - menuWidth) / 2)}px`)
    expect(menu.style.right).toBe('')
  })

  it('opens Cerrar sesión from the mobile account mark without navigating away', () => {
    const { onLogout, onNavigate } = renderNav({ name: 'Agustin Di Santo', role: 'athlete_plu' })

    const trigger = document.getElementById('plu-profile-menu-trigger-mobile')
    expect(trigger).toBeTruthy()

    fireEvent.click(trigger)

    expect(onNavigate).not.toHaveBeenCalled()
    const logout = screen.getByRole('menuitem', { name: /cerrar sesión/i })
    fireEvent.click(logout)

    expect(onLogout).toHaveBeenCalledTimes(1)
  })

  it('opens an editorial empty state from the notice bell', () => {
    renderNav({ name: 'Agustin Di Santo', role: 'athlete_plu' })

    const trigger = document.getElementById('plu-notice-menu-trigger')
    expect(trigger).toBeTruthy()
    fireEvent.click(trigger)

    expect(screen.getByRole('dialog', { name: /sin avisos/i })).toBeTruthy()
    expect(screen.getByText(/^avisos$/i)).toBeTruthy()
    expect(screen.getByText(/no tenés comunicados pendientes/i)).toBeTruthy()
  })

  it('opens Administración for staff with role label', () => {
    renderNav({
      name: 'Agustin Di Santo',
      role: 'admin_plu_arg',
      roleKey: 'admin_plu_arg',
    })

    const trigger = document.getElementById('plu-profile-menu-trigger')
    fireEvent.click(trigger)

    expect(screen.getByRole('menuitem', { name: /^administración$/i })).toBeTruthy()
    expect(screen.getByText('Administrador')).toBeTruthy()
  })

  it('en el menú del teléfono la ficha de cuenta del staff lleva al perfil, no al panel', () => {
    const { onNavigate } = renderNav({
      id: 'staff-1',
      name: 'Agustin Di Santo',
      role: 'admin_plu_arg',
      roleKey: 'admin_plu_arg',
    })

    fireEvent.click(document.querySelector('.plu-global-nav__menu-button'))
    fireEvent.click(document.querySelector('.plu-drawer__account-chip'))

    expect(onNavigate).toHaveBeenCalledWith('profile', {})
    expect(onNavigate).not.toHaveBeenCalledWith('admin', expect.anything())
  })

  it('en el menú del teléfono Administración sigue a mano para el staff', () => {
    const { onNavigate } = renderNav({
      id: 'athlete-from-staff',
      name: 'Agustin Di Santo',
      role: 'athlete_plu',
      staffAvailable: true,
    })

    fireEvent.click(document.querySelector('.plu-global-nav__menu-button'))
    fireEvent.click(screen.getByRole('button', { name: /^administración$/i }))

    expect(onNavigate).toHaveBeenCalledWith('admin', {})
  })

  it('el atleta sin acceso operativo no ve Administración en el menú del teléfono', () => {
    renderNav({ name: 'Agustin Di Santo', role: 'athlete_plu' })

    fireEvent.click(document.querySelector('.plu-global-nav__menu-button'))

    expect(document.querySelector('.plu-drawer__footer-link--admin')).toBeNull()
  })

  it('no muestra la campana de avisos para invitados', () => {
    renderNav(null)
    expect(document.getElementById('plu-notice-menu-trigger')).toBeNull()
    expect(document.getElementById('plu-notice-menu-trigger-mobile')).toBeNull()
  })

  it('mantiene la campana de avisos fija en el chrome de cuenta para staff', () => {
    renderNav({
      name: 'Agustin Di Santo',
      role: 'admin_plu_arg',
      roleKey: 'admin_plu_arg',
    })
    const trigger = document.getElementById('plu-notice-menu-trigger')
    expect(trigger).toBeTruthy()
    expect(trigger.closest('.plu-global-nav__actions')).toBeTruthy()
    expect(document.getElementById('plu-notice-menu-trigger-mobile')).toBeTruthy()
  })
})
