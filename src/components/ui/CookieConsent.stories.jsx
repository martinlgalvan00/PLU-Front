import { expect, userEvent, waitFor, within } from 'storybook/test'
import CookieConsent from './CookieConsent.jsx'

const CONSENT_KEY = 'plu-cookie-consent-v1'

/** Una página de fondo para juzgar la banda sobre contenido real, no sobre vacío. */
function PageBehind(Story) {
  return (
    <div style={{ minHeight: '100vh', padding: '48px 24px', maxWidth: 960, margin: '0 auto' }}>
      <h1 style={{ margin: '0 0 16px' }}>Powerlifting United Argentina</h1>
      <p style={{ maxWidth: 640, lineHeight: 1.6 }}>
        Calendario oficial, afiliación anual y resultados de la temporada. La banda de cookies
        aparece abajo la primera vez y no bloquea la lectura.
      </p>
      <Story />
    </div>
  )
}

export default {
  title: 'UI/CookieConsent',
  component: CookieConsent,
  parameters: { layout: 'fullscreen' },
  decorators: [PageBehind],
}

/** Primera visita: sin decisión guardada, la banda pide una. */
export const PrimeraVisita = {
  beforeEach: () => {
    window.localStorage.removeItem(CONSENT_KEY)
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const region = await canvas.findByRole('region', { name: /cookies/i })
    // La banda entra con un fundido de 480 ms: se espera a que termine.
    await waitFor(() => {
      expect(within(region).getByRole('button', { name: /aceptar/i })).toBeVisible()
      expect(within(region).getByRole('button', { name: /solo necesarias/i })).toBeVisible()
    })
    // Sin decisión previa no hay "Cerrar": no se decide por la persona.
    await expect(within(region).queryByRole('button', { name: /^cerrar$/i })).toBeNull()
  },
}

/** Elegir una opción la guarda y retira la banda. */
export const EligeSoloNecesarias = {
  beforeEach: () => {
    window.localStorage.removeItem(CONSENT_KEY)
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: /solo necesarias/i }))
    await waitFor(() => expect(canvas.queryByRole('region', { name: /cookies/i })).toBeNull())
    await expect(JSON.parse(window.localStorage.getItem(CONSENT_KEY))).toEqual({ analytics: false })
  },
}

/** "Qué guardamos" despliega las dos categorías reales. */
export const ConDetalle = {
  beforeEach: () => {
    window.localStorage.removeItem(CONSENT_KEY)
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByText(/qué guardamos/i))
    await waitFor(() => {
      expect(canvas.getByText(/siempre activas/i)).toBeVisible()
      expect(canvas.getByText(/sin publicidad ni terceros/i)).toBeVisible()
    })
  },
}
