import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AdminEventSecurityViews from '../src/components/admin/AdminEventSecurityViews.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

const DAY = 86_400_000

function renderViews(props) {
  return render(
    <I18nProvider>
      <AdminEventSecurityViews
        views={{
          prepare: <p>bloque zonas</p>,
          live: <p>bloque operativo</p>,
          documents: <p>bloque padrón</p>,
        }}
        {...props}
      />
    </I18nProvider>,
  )
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('AdminEventSecurityViews', () => {
  it('antes del evento abre en Preparar y muestra solo esa vista', () => {
    const start = new Date(Date.now() + 5 * DAY).toISOString()
    renderViews({ eventStartsAt: start })
    expect(screen.getByRole('tab', { name: 'Preparar' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('bloque zonas')).toBeTruthy()
    expect(screen.queryByText('bloque operativo')).toBeNull()
    expect(screen.queryByText('bloque padrón')).toBeNull()
  })

  it('durante el evento abre en En vivo', () => {
    const now = Date.now()
    renderViews({
      eventStartsAt: new Date(now - 3_600_000).toISOString(),
      eventEndsAt: new Date(now + 3_600_000).toISOString(),
    })
    expect(screen.getByRole('tab', { name: 'En vivo' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('bloque operativo')).toBeTruthy()
  })

  it('cambia de vista al elegir otra pestaña', () => {
    renderViews({})
    fireEvent.click(screen.getByRole('tab', { name: 'Documentos' }))
    expect(screen.getByText('bloque padrón')).toBeTruthy()
    expect(screen.queryByText('bloque zonas')).toBeNull()
    expect(screen.getByRole('tabpanel', { name: 'Documentos' })).toBeTruthy()
  })

  it('no ofrece una vista sin contenido y sin alternativas no muestra selector', () => {
    render(
      <I18nProvider>
        <AdminEventSecurityViews views={{ prepare: null, live: <p>solo operativo</p>, documents: null }} />
      </I18nProvider>,
    )
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.getByText('solo operativo')).toBeTruthy()
  })

  it('sin ninguna vista no renderiza nada', () => {
    const { container } = render(
      <I18nProvider>
        <AdminEventSecurityViews views={{}} />
      </I18nProvider>,
    )
    expect(container.textContent).toBe('')
  })
})
