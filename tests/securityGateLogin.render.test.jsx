import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { ThemeProvider } from '../src/providers/ThemeProvider.jsx'
import { parseSecurityGateLink } from '../src/lib/securityGateRoute.js'
import { normalizeGateCode } from '../src/lib/ticketGateCode.js'
import SecurityGatePage from '../src/pages/SecurityGatePage.jsx'

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
})

const EVENT = { slug: 'pitbull-classic-2026', title: 'Pitbull Classic' }

function renderGate(onLoginWithToken) {
  return render(
    <ThemeProvider>
      <I18nProvider>
        <SecurityGatePage
          adminEvents={[EVENT]}
          eventSlug={EVENT.slug}
          session={null}
          onLogin={vi.fn()}
          onLoginWithToken={onLoginWithToken}
          onExit={vi.fn()}
        />
      </I18nProvider>
    </ThemeProvider>,
  )
}

describe('parseSecurityGateLink', () => {
  it('lee el código del fragmento o de ?c= y el evento de la ruta', () => {
    expect(
      parseSecurityGateLink(
        'https://www.pluarg.com/evento/pitbull-classic-2026/seguridad#c=ab2k4m',
        normalizeGateCode,
      ),
    ).toEqual({ code: 'AB2-K4M', eventSlug: 'pitbull-classic-2026' })
    expect(
      parseSecurityGateLink('https://x.test/evento/otro/seguridad?c=AB2-K4M', normalizeGateCode),
    ).toEqual({
      code: 'AB2-K4M',
      eventSlug: 'otro',
    })
  })

  it('no es un enlace de puerta: texto suelto, sin código o código inválido', () => {
    expect(parseSecurityGateLink('AB2-K4M', normalizeGateCode)).toBeNull()
    expect(parseSecurityGateLink('https://x.test/evento/a/seguridad', normalizeGateCode)).toBeNull()
    expect(
      parseSecurityGateLink('https://x.test/evento/a/seguridad#c=11', normalizeGateCode),
    ).toBeNull()
    expect(parseSecurityGateLink('javascript:alert(1)#c=AB2K4M', normalizeGateCode)).toBeNull()
  })
})

describe('ingreso con código de puerta', () => {
  it('entra solo al completar el código, sin tocar el botón', async () => {
    const onLoginWithToken = vi.fn(async () => {})
    renderGate(onLoginWithToken)
    // La historia de Storybook busca el campo así: tiene que seguir siendo uno.
    expect(screen.getByLabelText(/código de puerta/i).tagName).toBe('INPUT')
    const input = screen.getByRole('textbox', { name: 'Código de puerta' })
    fireEvent.change(input, { target: { value: 'ab2' } })
    expect(onLoginWithToken).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: 'ab2k4m' } })
    await waitFor(() =>
      expect(onLoginWithToken).toHaveBeenCalledWith({ code: 'AB2-K4M', eventSlug: EVENT.slug }),
    )
    expect(input.value).toBe('AB2-K4M')
  })

  it('pegar el enlace del mail entra con su código', async () => {
    const onLoginWithToken = vi.fn(async () => {})
    renderGate(onLoginWithToken)
    fireEvent.change(screen.getByRole('textbox', { name: 'Código de puerta' }), {
      target: { value: 'https://www.pluarg.com/evento/pitbull-classic-2026/seguridad#c=AB2K4M' },
    })
    await waitFor(() =>
      expect(onLoginWithToken).toHaveBeenCalledWith({ code: 'AB2-K4M', eventSlug: EVENT.slug }),
    )
  })

  it('abrir el link del mail sin señal deja el código en el campo para reintentar', async () => {
    // La URL se limpia al leerla: sin esto había que tipear el código del mail.
    window.history.replaceState(null, '', `/evento/${EVENT.slug}/seguridad#c=ab2k4m`)
    const offline = Object.assign(new TypeError('Failed to fetch'), { status: 0 })
    const onLoginWithToken = vi.fn(async () => {
      throw offline
    })
    renderGate(onLoginWithToken)
    const input = await screen.findByRole('textbox', { name: 'Código de puerta' }, { timeout: 4000 })
    expect(onLoginWithToken).toHaveBeenCalledWith({ code: 'ab2k4m', eventSlug: EVENT.slug })
    expect(input.value).toBe('AB2-K4M')
    expect(window.location.hash).toBe('')
  })

  it('un código del link rechazado (401) no queda en el campo', async () => {
    window.history.replaceState(null, '', `/evento/${EVENT.slug}/seguridad#c=ab2k4m`)
    const rejected = Object.assign(new Error('no'), { status: 401 })
    renderGate(vi.fn(async () => {
      throw rejected
    }))
    const input = await screen.findByRole('textbox', { name: 'Código de puerta' })
    expect(input.value).toBe('')
  })

  it('un código rechazado no se reintenta en bucle; corregirlo vuelve a mandar', async () => {
    const rejected = Object.assign(new Error('no'), { status: 401 })
    const onLoginWithToken = vi.fn(async () => {
      throw rejected
    })
    renderGate(onLoginWithToken)
    const input = screen.getByRole('textbox', { name: 'Código de puerta' })
    fireEvent.change(input, { target: { value: 'AB2K4M' } })
    expect(await screen.findByRole('alert')).toBeTruthy()
    const calls = onLoginWithToken.mock.calls.length
    fireEvent.change(input, { target: { value: 'AB2-K4M' } })
    expect(onLoginWithToken.mock.calls.length).toBe(calls)
    // Borra un carácter: se limpia el error; al completarlo se manda de nuevo.
    fireEvent.change(input, { target: { value: 'AB2-K4' } })
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.change(input, { target: { value: 'AB2-K4N' } })
    await waitFor(() => expect(onLoginWithToken.mock.calls.length).toBeGreaterThan(calls))
  })

  it('marca cuántos de los 6 caracteres van, y el campo en error mientras no se corrige', async () => {
    const rejected = Object.assign(new Error('no'), { status: 401 })
    const onLoginWithToken = vi.fn(async () => {
      throw rejected
    })
    const { container } = renderGate(onLoginWithToken)
    const filled = () => container.querySelectorAll('.security-gate__code-progress i.is-filled').length
    const input = screen.getByRole('textbox', { name: 'Código de puerta' })
    expect(container.querySelectorAll('.security-gate__code-progress i')).toHaveLength(6)
    expect(filled()).toBe(0)
    expect(input.getAttribute('aria-invalid')).toBeNull()

    fireEvent.change(input, { target: { value: 'ab2' } })
    expect(filled()).toBe(3)

    fireEvent.change(input, { target: { value: 'AB2K4M' } })
    await screen.findByRole('alert')
    expect(filled()).toBe(6)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(container.querySelector('.security-gate__code-field.is-invalid')).not.toBeNull()

    // Corregir un carácter limpia el error y el campo vuelve a su estado normal.
    fireEvent.change(input, { target: { value: 'AB2-K4' } })
    expect(input.getAttribute('aria-invalid')).toBeNull()
    expect(filled()).toBe(5)
  })
})

describe('llega desde «Panel» de su cuenta de atleta', () => {
  it('abre la cuenta con su mail puesto y le dice qué clave usar, sin «no tiene acceso»', () => {
    const onLogin = vi.fn(async () => {})
    render(
      <ThemeProvider>
        <I18nProvider>
          <SecurityGatePage
            adminEvents={[EVENT]}
            eventSlug={EVENT.slug}
            session={{
              role: 'athlete_plu',
              staffAvailable: true,
              staffDoorEventSlug: EVENT.slug,
              email: 'ema@plu.test',
            }}
            onLogin={onLogin}
            onExit={vi.fn()}
          />
        </I18nProvider>
      </ThemeProvider>,
    )
    expect(screen.getByDisplayValue('ema@plu.test')).toBeTruthy()
    expect(screen.getByText('Entrá con la contraseña de tu cuenta de PLU.')).toBeTruthy()
    expect(screen.queryByText('Esta cuenta no tiene acceso a este evento.')).toBeNull()
  })

  it('si este link no acepta su clave de atleta (casilla sin probar), sigue el aviso', () => {
    render(
      <ThemeProvider>
        <I18nProvider>
          <SecurityGatePage
            adminEvents={[EVENT]}
            eventSlug={EVENT.slug}
            session={{ role: 'athlete_plu', staffAvailable: true, email: 'g@plu.test' }}
            onLogin={vi.fn()}
            onExit={vi.fn()}
          />
        </I18nProvider>
      </ThemeProvider>,
    )
    expect(screen.getByText('Esta cuenta no tiene acceso a este evento.')).toBeTruthy()
    expect(screen.queryByText('Entrá con la contraseña de tu cuenta de PLU.')).toBeNull()
  })

  it('otra cuenta de staff sin acceso sigue viendo el aviso', () => {
    render(
      <ThemeProvider>
        <I18nProvider>
          <SecurityGatePage
            adminEvents={[EVENT]}
            eventSlug={EVENT.slug}
            session={{ role: 'operador_plu_arg', email: 'otro@plu.test', permissions: [] }}
            onLogin={vi.fn()}
            onExit={vi.fn()}
          />
        </I18nProvider>
      </ThemeProvider>,
    )
    expect(screen.getByText('Esta cuenta no tiene acceso a este evento.')).toBeTruthy()
  })
})

describe('carga del puesto que no termina (12/12)', () => {
  function renderPending() {
    return render(
      <ThemeProvider>
        <I18nProvider>
          <SecurityGatePage
            adminEvents={[EVENT]}
            eventSlug={EVENT.slug}
            session={null}
            sessionPending
            onLogin={vi.fn()}
            onLoginWithToken={vi.fn()}
            onExit={vi.fn()}
          />
        </I18nProvider>
      </ThemeProvider>,
    )
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('a los 8 s ofrece reintentar o entrar con el código, en vez de girar para siempre', () => {
    vi.useFakeTimers()
    renderPending()
    expect(screen.queryByRole('button', { name: 'Entrar con código de puerta' })).toBeNull()
    act(() => {
      vi.advanceTimersByTime(8000)
    })
    expect(screen.getByText('Está tardando')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Entrar con código de puerta' }))
    expect(screen.getByLabelText('Código de puerta')).toBeTruthy()
  })
})

describe('clave rechazada en el link de Seguridad (13/12)', () => {
  function renderWithLogin(onLogin) {
    return render(
      <ThemeProvider>
        <I18nProvider>
          <SecurityGatePage
            adminEvents={[EVENT]}
            eventSlug={EVENT.slug}
            session={null}
            onLogin={onLogin}
            onLoginWithToken={vi.fn()}
            onExit={vi.fn()}
          />
        </I18nProvider>
      </ThemeProvider>,
    )
  }

  async function failWith(error) {
    const onLogin = vi.fn(async () => {
      throw error
    })
    renderWithLogin(onLogin)
    fireEvent.click(screen.getByRole('tab', { name: /Con tu cuenta/ }))
    fireEvent.change(await screen.findByPlaceholderText(/email/i), {
      target: { value: 'puerta.prueba@plu.test' },
    })
    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'mal1234' } })
    fireEvent.click(screen.getByRole('button', { name: /Entrar a seguridad/ }))
    await screen.findByRole('alert')
    return onLogin
  }

  it('sugiere el código de puerta y lo abre con un toque', async () => {
    await failWith(Object.assign(new Error('Credenciales inválidas'), { status: 401 }))
    expect(
      screen.getByText(
        '¿Sos del equipo de puerta? Entrá con el código de puerta que te llegó por mail.',
      ),
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Entrar con el código' }))
    expect(await screen.findByRole('textbox', { name: 'Código de puerta' })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('con demasiados intentos (429) no sugiere nada: no es la clave', async () => {
    await failWith(Object.assign(new Error('Demasiados intentos'), { status: 429 }))
    expect(screen.queryByRole('button', { name: 'Entrar con el código' })).toBeNull()
  })
})
