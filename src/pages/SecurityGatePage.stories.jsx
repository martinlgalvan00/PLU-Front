import { expect, fn, userEvent, within } from 'storybook/test'
import SecurityGatePage from './SecurityGatePage.jsx'

const event = {
  slug: 'barbell-submission-2027',
  title: 'Barbell Submission',
  venue: 'Virtus Fitness',
  location: 'Berazategui, Buenos Aires',
  date: '6 de marzo de 2027',
}

export default {
  title: 'Pages/SecurityGatePage',
  component: SecurityGatePage,
  parameters: { layout: 'fullscreen' },
  args: {
    adminEvents: [event],
    eventSlug: event.slug,
    session: null,
    onLogin: fn(),
    onLoginWithToken: fn(),
    onExit: fn(),
  },
}

/** El personal de puerta recibe un código: el login arranca ahí. */
export const IngresoConCodigo = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('tab', { name: /código/i })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(canvas.getByLabelText(/código de puerta/i)).toBeInTheDocument()
  },
}

/** La cuenta sigue disponible como segunda opción. */
export const IngresoConCuenta = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('tab', { name: /cuenta/i }))
    await expect(await canvas.findByLabelText(/email/i)).toBeInTheDocument()
  },
}

/**
 * Con otra sesión abierta (que no es de esta puerta) se avisa como nota, no
 * como error: todavía no intentó nada.
 */
export const ConOtraSesion = {
  args: { session: { id: 'staff-1', role: 'admin_evento', email: 'otro@example.com' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText(/no tiene acceso a este evento/i)).toBeInTheDocument()
    await expect(canvas.queryByRole('alert')).not.toBeInTheDocument()
  },
}

/**
 * Llega desde «Panel» de su cuenta de atleta: es la Administradora de
 * Seguridad que todavía no entró a la puerta. Va directo a la cuenta, con su
 * mail puesto y la clave que tiene que usar; sin el aviso de «no tiene acceso».
 */
export const DesdeSuCuentaDeAtleta = {
  args: {
    session: {
      id: 'ath-ema',
      role: 'athlete_plu',
      staffAvailable: true,
      staffDoorEventSlug: event.slug,
      email: 'ema@example.com',
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('tab', { name: /cuenta/i })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(canvas.getByDisplayValue('ema@example.com')).toBeInTheDocument()
    await expect(canvas.getByText(/contraseña de tu cuenta de PLU/i)).toBeInTheDocument()
    await expect(canvas.getByPlaceholderText('••••••••')).toHaveFocus()
    await expect(canvas.queryByText(/no tiene acceso a este evento/i)).not.toBeInTheDocument()
  },
}

/**
 * 13/12: una clave rechazada casi siempre es alguien del equipo de puerta
 * probando una contraseña. Se le ofrece el código que le llegó por mail.
 */
export const ClaveIncorrecta = {
  args: {
    onLogin: fn(async () => {
      throw Object.assign(new Error('Credenciales inválidas'), { status: 401 })
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('tab', { name: /cuenta/i }))
    await userEvent.type(await canvas.findByLabelText(/email/i), 'puerta.prueba@example.com')
    await userEvent.type(canvas.getByPlaceholderText('••••••••'), 'clave-mal')
    await userEvent.click(canvas.getByRole('button', { name: /entrar a seguridad/i }))
    await expect(await canvas.findByRole('alert')).toBeInTheDocument()
    await expect(canvas.getByRole('button', { name: 'Entrar con el código' })).toBeVisible()
  },
}
