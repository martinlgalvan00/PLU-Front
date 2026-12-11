import { expect, within } from 'storybook/test'
import LaunchRegistrationTeaser from './LaunchRegistrationTeaser.jsx'

/**
 * "Inscripciones en breve": el estado lo decide el evento (Próximamente o una
 * fecha de apertura que todavía no llegó) y el interruptor de cobros del
 * panel, no el entorno. Tres casos: sin fecha, con cuenta regresiva y compacto.
 */

const IN_THREE_WEEKS = new Date(Date.now() + 21 * 24 * 60 * 60 * 1000).toISOString()

const SOON = { slug: 'pitbull-classic-2026', title: 'Pitbull Classic', status: 'proximamente' }
const SCHEDULED = {
  ...SOON,
  status: 'inscripcion_abierta',
  registrationOpensAt: IN_THREE_WEEKS,
}

export default {
  title: 'UI/LaunchRegistrationTeaser',
  component: LaunchRegistrationTeaser,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story, { parameters }) =>
      parameters.homeBand ? (
        <Story />
      ) : (
        <div style={{ maxWidth: 1100, margin: '0 auto', padding: '48px 24px' }}>
          <Story />
        </div>
      ),
  ],
}

export const ProximamenteSinFecha = {
  args: { event: SOON, variant: 'hero', onNavigate: () => {} },
}

export const AbreEnUnaFecha = {
  args: { event: SCHEDULED, variant: 'hero', onNavigate: () => {} },
}

export const Compacto = {
  args: { event: SOON, variant: 'compact', onNavigate: () => {} },
}

/** La banda real de la Home, a todo el ancho (es donde se ve el hero). */
function HomeBand(Story) {
  return (
    <section className="home-section home-section--immersive home-section--launch">
      <div className="home-section__inner">
        <Story />
      </div>
    </section>
  )
}

/**
 * Sin fecha confirmada no hay reloj vacío: el estado lo dice en palabras y la
 * acción es dejar el email, con su etiqueta visible.
 */
export const EnLaHomeSinFecha = {
  args: { event: SOON, variant: 'hero', onNavigate: () => {} },
  decorators: [HomeBand],
  parameters: { homeBand: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('status')).toHaveTextContent(/a confirmar/i)
    await expect(canvas.queryByRole('timer')).toBeNull()
    await expect(canvasElement.textContent).not.toMatch(/––/)
    await expect(canvas.getByLabelText(/tu email/i)).toHaveAttribute('type', 'email')
    await expect(canvas.getByRole('button', { name: /avisarme/i })).toBeEnabled()
  },
}

export const EnLaHomeConFecha = {
  args: { event: SCHEDULED, variant: 'hero', onNavigate: () => {} },
  decorators: [HomeBand],
  parameters: { homeBand: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('timer')).toHaveAccessibleName(/faltan \d+ días/i)
  },
}
