import { fn } from 'storybook/test'
import LoginPage from './LoginPage.jsx'

/**
 * Pantalla de ingreso para grabar el tutorial "Descargá tu video de
 * competidor" (video/descarga-video/scripts/capture.mjs). No inicia sesión:
 * onLogin es un espía. No corre en los tests.
 */
export default {
  title: 'Demo/TutorialDescarga',
  component: LoginPage,
  parameters: { layout: 'fullscreen' },
  tags: ['!test', '!autodocs'],
  args: { onLogin: fn(async () => ({})), onNavigate: fn() },
}

export const Ingreso = {}
