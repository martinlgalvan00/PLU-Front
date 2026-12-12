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
