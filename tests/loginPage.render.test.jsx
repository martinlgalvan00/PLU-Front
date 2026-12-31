import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import MotionProvider from '../src/motion/MotionProvider.tsx'
import { OAuthContext, disabledOAuth } from '../src/providers/oauthContext.js'

// jsdom no implementa matchMedia y MotionProvider la consulta para
// prefers-reduced-motion.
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
})

/**
 * Lo que protege este render es el estado observable del acceso, no su estética.
 *
 * Tres cosas se rompen en silencio si alguien toca la página: el aviso de Bloq
 * Mayús (la causa más común de "credenciales inválidas" con la contraseña
 * oculta), el estado ocupado del CTA mientras la sesión está en vuelo, y el
 * cambio de modo login → recuperar, que ahora pasa por un crossfade y podría
 * dejar los dos paneles montados.
 */

vi.mock('../src/services/athleteApi.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    forgotAthletePassword: vi.fn(async () => ({})),
    requestAthleteLoginCode: vi.fn(async () => ({ ok: true })),
  }
})

const LoginPage = (await import('../src/pages/LoginPage.jsx')).default
const { forgotAthletePassword, requestAthleteLoginCode } = await import(
  '../src/services/athleteApi.js'
)

function renderLogin({ onLogin = vi.fn(), onNavigate = vi.fn() } = {}) {
  return render(
    <I18nProvider>
      <MotionProvider>
        <LoginPage onLogin={onLogin} onNavigate={onNavigate} />
      </MotionProvider>
    </I18nProvider>,
  )
}

afterEach(cleanup)

describe('LoginPage', () => {
  it('avisa Bloq Mayús mientras se tipea y lo retira al salir del campo', () => {
    renderLogin()
    const password = screen.getByLabelText('Contraseña')

    fireEvent.keyDown(password, { key: 'a', modifierCapsLock: true })
    expect(screen.getByText('Bloq Mayús activado')).toBeTruthy()

    fireEvent.blur(password)
    expect(screen.queryByText('Bloq Mayús activado')).toBeNull()
  })

  it('marca el CTA como ocupado mientras la sesión está en vuelo', async () => {
    let resolveLogin
    const onLogin = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveLogin = () => resolve({ role: 'athlete_plu' })
        }),
    )
    renderLogin({ onLogin })

    fireEvent.change(screen.getByPlaceholderText('tu@email.com'), {
      target: { value: 'atleta@plu.test' },
    })
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'secreta123' } })
    fireEvent.click(screen.getByRole('button', { name: /Ingresar/i }))

    const busy = await screen.findByRole('button', { name: /Ingresando/i })
    expect(busy.getAttribute('aria-busy')).toBe('true')
    expect(busy.disabled).toBe(true)

    resolveLogin()
    await waitFor(() => expect(onLogin).toHaveBeenCalledTimes(1))
    expect(onLogin).toHaveBeenCalledWith({
      email: 'atleta@plu.test',
      password: 'secreta123',
      remember: false,
    })
  })

  it('ingresa con lo que el navegador completó aunque no haya avisado el cambio', async () => {
    const onLogin = vi.fn(async () => ({ role: 'athlete_plu' }))
    renderLogin({ onLogin })

    const email = screen.getByPlaceholderText('tu@email.com')
    const password = screen.getByLabelText('Contraseña')
    email.value = 'atleta@plu.test'
    password.value = 'secreta123'
    fireEvent.click(screen.getByRole('button', { name: /Ingresar/i }))

    await waitFor(() => expect(onLogin).toHaveBeenCalledTimes(1))
    expect(onLogin).toHaveBeenCalledWith({
      email: 'atleta@plu.test',
      password: 'secreta123',
      remember: false,
    })
    expect(screen.queryByText('Ingresá tu correo.')).toBeNull()
  })

  it('manda remember: true cuando se marca Recordarme', async () => {
    const onLogin = vi.fn(async () => ({ role: 'athlete_plu' }))
    renderLogin({ onLogin })

    fireEvent.change(screen.getByPlaceholderText('tu@email.com'), {
      target: { value: 'atleta@plu.test' },
    })
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'secreta123' } })
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: /Ingresar/i }))

    await waitFor(() => expect(onLogin).toHaveBeenCalledTimes(1))
    expect(onLogin).toHaveBeenCalledWith({
      email: 'atleta@plu.test',
      password: 'secreta123',
      remember: true,
    })
  })

  it('en pantallas táctiles Recordarme viene marcado (la sesión no se pierde al cerrar)', async () => {
    const original = window.matchMedia
    window.matchMedia = (query) => ({
      matches: query === '(pointer: coarse)',
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })
    try {
      const onLogin = vi.fn(async () => ({ role: 'athlete_plu' }))
      renderLogin({ onLogin })
      expect(screen.getByRole('checkbox').checked).toBe(true)

      fireEvent.change(screen.getByPlaceholderText('tu@email.com'), {
        target: { value: 'atleta@plu.test' },
      })
      fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'secreta123' } })
      fireEvent.click(screen.getByRole('button', { name: /Ingresar/i }))

      await waitFor(() => expect(onLogin).toHaveBeenCalledTimes(1))
      expect(onLogin).toHaveBeenCalledWith({
        email: 'atleta@plu.test',
        password: 'secreta123',
        remember: true,
      })
    } finally {
      window.matchMedia = original
    }
  })

  it('muestra el error del servidor en lugar de culpar a las credenciales', async () => {
    const onLogin = vi.fn(async () => {
      const error = new Error('El servidor tuvo un problema.')
      error.status = 500
      throw error
    })
    renderLogin({ onLogin })

    fireEvent.change(screen.getByPlaceholderText('tu@email.com'), {
      target: { value: 'atleta@plu.test' },
    })
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'secreta123' } })
    fireEvent.click(screen.getByRole('button', { name: /Ingresar/i }))

    expect(await screen.findByText('El servidor tuvo un problema.')).toBeTruthy()
  })

  it('el botón de OAuth vive dentro del form pero no lo envía', async () => {
    const onLogin = vi.fn()
    const oauthLogin = vi.fn(async () => {})
    render(
      <I18nProvider>
        <MotionProvider>
          <OAuthContext.Provider
            value={{ ...disabledOAuth, configured: true, login: oauthLogin }}
          >
            <LoginPage onLogin={onLogin} onNavigate={vi.fn()} />
          </OAuthContext.Provider>
        </MotionProvider>
      </I18nProvider>,
    )

    const oauthButton = screen.getByRole('button', { name: /Ingresar con la cuenta del equipo/i })
    expect(oauthButton.getAttribute('type')).toBe('button')
    fireEvent.click(oauthButton)

    await waitFor(() => expect(oauthLogin).toHaveBeenCalledTimes(1))
    expect(onLogin).not.toHaveBeenCalled()
  })

  it('cambia a recuperar acceso sin dejar el formulario de login montado', async () => {
    renderLogin()
    fireEvent.click(screen.getByRole('button', { name: '¿Olvidaste tu contraseña?' }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Recuperar acceso' })).toBeTruthy()
    })
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '¿Olvidaste tu contraseña?' })).toBeNull()
    })
    expect(screen.getByRole('button', { name: /Enviar enlace/i })).toBeTruthy()
  })

  it('confirma el envío con un título de bandeja, no el de recuperar', async () => {
    renderLogin()
    fireEvent.click(screen.getByRole('button', { name: '¿Olvidaste tu contraseña?' }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Recuperar acceso' })).toBeTruthy()
    })
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '¿Olvidaste tu contraseña?' })).toBeNull()
    })

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'atleta@plu.test' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Enviar enlace/i }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Revisá tu correo' })).toBeTruthy()
    })
    expect(forgotAthletePassword).toHaveBeenCalled()
    expect(screen.getByText(/atleta@plu.test/)).toBeTruthy()
  })

  it('desde olvidé mi contraseña abre recuperar acceso', async () => {
    renderLogin()
    fireEvent.click(screen.getByRole('button', { name: '¿Olvidaste tu contraseña?' }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Recuperar acceso' })).toBeTruthy()
    })
  })

  it('el ingreso no muestra la guía ¿Cómo entro? y deja una sola alta de cuenta', () => {
    renderLogin()

    expect(screen.queryByText('¿Cómo entro?')).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Crear mi cuenta' })).toHaveLength(1)
  })
})

describe('LoginPage: sin cuenta', () => {
  it('Crear mi cuenta lleva al alta gratuita, no al trámite de afiliación', () => {
    const onNavigate = vi.fn()
    renderLogin({ onNavigate })

    fireEvent.click(screen.getByRole('button', { name: 'Crear mi cuenta' }))

    expect(onNavigate).toHaveBeenCalledWith('register')
    expect(screen.getByText(/es gratis/i)).toBeTruthy()
  })
})

describe('LoginPage: errores accesibles', () => {
  it('lleva el foco al primer campo con error y lo asocia a su mensaje', () => {
    const onLogin = vi.fn()
    renderLogin({ onLogin })
    const password = screen.getByLabelText('Contraseña')
    fireEvent.change(screen.getByPlaceholderText('tu@email.com'), {
      target: { value: 'atleta@plu.test' },
    })
    fireEvent.change(password, { target: { value: 'ab' } })
    fireEvent.click(screen.getByRole('button', { name: /^ingresar$/i }))

    expect(onLogin).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(password)
    const message = document.getElementById(password.getAttribute('aria-describedby'))
    expect(message.textContent).toMatch(/la contraseña es más larga/i)
  })
})

describe('LoginPage · clave incorrecta (13/12)', () => {
  async function failWith(status) {
    const onLogin = vi.fn(async () => {
      const error = new Error('Credenciales inválidas')
      error.status = status
      throw error
    })
    renderLogin({ onLogin })
    fireEvent.change(screen.getByPlaceholderText('tu@email.com'), {
      target: { value: 'atleta.prueba@plu.test' },
    })
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'secreta123' } })
    fireEvent.click(screen.getByRole('button', { name: /Ingresar/i }))
    return screen.findByRole('alert')
  }

  it('«Olvidé mi contraseña» queda junto al error y abre recuperar acceso', async () => {
    const alert = await failWith(401)
    const forgot = within(alert).getByRole('button', { name: 'Olvidé mi contraseña' })
    fireEvent.click(forgot)
    await waitFor(() => expect(screen.queryByLabelText('Contraseña')).toBeNull())
  })

  it('si el servicio no responde no culpa a la clave ni ofrece recuperarla', async () => {
    const alert = await failWith(503)
    expect(within(alert).queryByRole('button', { name: 'Olvidé mi contraseña' })).toBeNull()
  })
})

describe('LoginPage · entrar con un código por mail (13/12)', () => {
  async function openCodeStep({ onLogin = vi.fn(), email = 'atleta.prueba@plu.test' } = {}) {
    renderLogin({ onLogin })
    fireEvent.change(screen.getByPlaceholderText('tu@email.com'), { target: { value: email } })
    fireEvent.click(screen.getByRole('button', { name: 'Entrar con un código por mail' }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Entrar con un código' })).toBeTruthy()
    })
    return { onLogin }
  }

  async function sendCode() {
    fireEvent.click(screen.getByRole('button', { name: /Enviarme el código/i }))
    return screen.findByLabelText('Código de 6 dígitos')
  }

  it('la opción está a la vista sin haber fallado y conserva el mail tipeado', async () => {
    await openCodeStep()
    // El panel de login sale con un crossfade: se espera a que quede uno solo.
    await waitFor(() => expect(screen.getAllByLabelText('Email')).toHaveLength(1))
    expect(screen.getByLabelText('Email').value).toBe('atleta.prueba@plu.test')
    expect(screen.getByText(/Sirve para cuentas de atleta/)).toBeTruthy()
  })

  it('pide el código y muestra un campo numérico con autocompletado de código', async () => {
    await openCodeStep()
    const input = await sendCode()
    expect(requestAthleteLoginCode).toHaveBeenCalledWith('atleta.prueba@plu.test')
    expect(screen.getByRole('heading', { name: 'Ingresá el código' })).toBeTruthy()
    expect(screen.getByText(/atleta\.prueba@plu\.test/)).toBeTruthy()
    expect(input.getAttribute('autocomplete')).toBe('one-time-code')
    expect(input.getAttribute('inputmode')).toBe('numeric')
    expect(input.getAttribute('type')).toBe('text')
    expect(document.getElementById(input.getAttribute('aria-describedby')).textContent).toMatch(
      /spam/,
    )
  })

  it('acepta el código pegado con espacios y entra con el mail y el código', async () => {
    const onLogin = vi.fn(async () => ({ role: 'athlete_plu' }))
    await openCodeStep({ onLogin })
    const input = await sendCode()
    fireEvent.change(input, { target: { value: '204 718' } })
    expect(input.value).toBe('204718')
    fireEvent.click(screen.getByRole('button', { name: /^Entrar$/ }))
    await waitFor(() => expect(onLogin).toHaveBeenCalledTimes(1))
    expect(onLogin).toHaveBeenCalledWith({
      email: 'atleta.prueba@plu.test',
      code: '204718',
      remember: false,
    })
  })

  it('con menos de 6 dígitos no envía y deja el foco en el campo con su error', async () => {
    const { onLogin } = await openCodeStep()
    const input = await sendCode()
    fireEvent.change(input, { target: { value: '2047' } })
    fireEvent.click(screen.getByRole('button', { name: /^Entrar$/ }))
    expect(onLogin).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(input)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText('Ingresá los 6 dígitos del código.')).toBeTruthy()
  })

  it('un código rechazado muestra un solo mensaje, limpia el campo y ofrece pedir otro', async () => {
    const onLogin = vi.fn(async () => {
      const error = new Error('El código no es válido o ya venció. Revisalo o pedí uno nuevo.')
      error.status = 400
      error.body = { code: 'LOGIN_CODE_REJECTED' }
      throw error
    })
    await openCodeStep({ onLogin })
    const input = await sendCode()
    fireEvent.change(input, { target: { value: '111111' } })
    fireEvent.click(screen.getByRole('button', { name: /^Entrar$/ }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/no es válido o ya venció/)
    expect(input.value).toBe('')

    fireEvent.click(screen.getByRole('button', { name: 'Pedir otro código' }))
    expect(await screen.findByText(/Te mandamos un código nuevo/)).toBeTruthy()
    expect(requestAthleteLoginCode).toHaveBeenCalledTimes(2)
  })

  it('tras una clave incorrecta, el error ofrece entrar con el código', async () => {
    const onLogin = vi.fn(async () => {
      const error = new Error('Credenciales inválidas')
      error.status = 401
      throw error
    })
    renderLogin({ onLogin })
    fireEvent.change(screen.getByPlaceholderText('tu@email.com'), {
      target: { value: 'atleta.prueba@plu.test' },
    })
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'secreta123' } })
    fireEvent.click(screen.getByRole('button', { name: /Ingresar/i }))
    const alert = await screen.findByRole('alert')
    fireEvent.click(within(alert).getByRole('button', { name: 'Entrar con un código por mail' }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Entrar con un código' })).toBeTruthy()
    })
  })
})
