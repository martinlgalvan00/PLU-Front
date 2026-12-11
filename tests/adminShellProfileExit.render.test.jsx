import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import AdminShell from '../src/components/layout/AdminShell.jsx'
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

afterEach(cleanup)

function renderShell(props = {}) {
  return render(
    <I18nProvider>
      <ThemeProvider>
        <MotionProvider>
          <AdminShell
            activeSection="dashboard"
            allowedSections={['dashboard']}
            roleLabel="Administrador"
            onSectionChange={() => {}}
            onExit={() => {}}
            {...props}
          >
            <p>contenido</p>
          </AdminShell>
        </MotionProvider>
      </ThemeProvider>
    </I18nProvider>,
  )
}

describe('AdminShell: salida al perfil', () => {
  it('ofrece Ir a mi perfil junto a Volver al sitio cuando el panel lo habilita', () => {
    const onOpenProfile = vi.fn()
    renderShell({ onOpenProfile })

    const [profile] = screen.getAllByRole('button', { name: 'Ir a mi perfil' })
    expect(screen.getAllByRole('button', { name: 'Volver al sitio' }).length).toBeGreaterThan(0)
    fireEvent.click(profile)
    expect(onOpenProfile).toHaveBeenCalledTimes(1)
  })

  it('sin onOpenProfile (puerta, check-in) no aparece', () => {
    renderShell()
    expect(screen.queryByRole('button', { name: 'Ir a mi perfil' })).toBeNull()
  })
})
