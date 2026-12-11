import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

beforeAll(() => {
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
  window.scrollTo = () => {}
})

beforeEach(() => {
  window.sessionStorage.clear()
  // La decisión de la intro vive a nivel módulo: cada caso simula una carga nueva.
  vi.resetModules()
})

afterEach(() => {
  cleanup()
})

// Todo se importa después de resetModules: si no, el provider de i18n y el
// que lee el navbar serían instancias de módulo distintas.
async function loadNav() {
  const [{ default: NavbarPublic }, { I18nProvider }, { default: MotionProvider }, { ThemeProvider }] =
    await Promise.all([
      import('../src/components/layout/NavbarPublic.jsx'),
      import('../src/i18n/I18nProvider.jsx'),
      import('../src/motion/MotionProvider.tsx'),
      import('../src/providers/ThemeProvider.jsx'),
    ])
  return () =>
    render(
      <I18nProvider>
        <ThemeProvider>
          <MotionProvider>
            <NavbarPublic
              activeView="home"
              navEvents={[]}
              onNavigate={vi.fn()}
              onLogout={vi.fn()}
              session={null}
            />
          </MotionProvider>
        </ThemeProvider>
      </I18nProvider>,
    )
}

async function renderNav() {
  return (await loadNav())()
}

const introOf = (container) =>
  container.querySelector('.site-header-shell')?.getAttribute('data-intro')

describe('NavbarPublic · intro', () => {
  it('la primera carga de la sesión hace la intro completa y la deja registrada', async () => {
    const { container } = await renderNav()

    expect(introOf(container)).toBe('full')
    expect(window.sessionStorage.getItem('plu:header-intro')).toBe('1')
  })

  it('las cargas siguientes de la misma sesión entran con el fundido corto', async () => {
    window.sessionStorage.setItem('plu:header-intro', '1')

    const { container } = await renderNav()

    expect(introOf(container)).toBe('quiet')
  })

  it('un header que se vuelve a montar en la misma carga no repite la intro', async () => {
    const mount = await loadNav()
    const first = mount()
    expect(introOf(first.container)).toBe('full')
    first.unmount()

    // Mismo módulo (sin resetModules): p. ej. pasar por el panel y volver.
    const { container } = mount()

    expect(introOf(container)).toBe('quiet')
  })
})
