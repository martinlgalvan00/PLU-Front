import { expect, within } from 'storybook/test'
import '../../styles/pages/admin.css'
import '../../styles/pages/admin-event-security.css'
import '../../styles/pages/admin-modals.css'
import SecurityCredentialModal from './SecurityCredentialModal.jsx'

/**
 * Credencial de acceso de una cuenta de Seguridad (Admin → evento → Seguridad).
 *
 * El panel es grafito con tinta clara en los dos temas. En claro quedaba una
 * regla vieja que lo pintaba de blanco: el código, el link y los botones
 * desaparecían. Mirar las dos variantes de tema antes de tocar sus estilos.
 * Datos sintéticos: el código y el link no abren ningún puesto.
 */
const credential = {
  url: 'https://www.powerliftingunited.ar/evento/demo-2026/seguridad#c=HQQ-R4F',
  code: 'HQQ-R4F',
  expiresAt: '2026-12-14T03:00:00.000Z',
}

export default {
  title: 'Admin/SecurityCredentialModal',
  component: SecurityCredentialModal,
  parameters: { layout: 'fullscreen' },
  args: {
    user: { id: 'sec-1', name: 'Portero Demo', email: 'portero@pluarg.test' },
    onGenerate: async () => credential,
    onClose: () => {},
  },
}

export const Lista = {
  play: async () => {
    // El modal se portalea a document.body, fuera del canvas de la story.
    const body = within(document.body)
    const code = await body.findByText('HQQ-R4F')
    const panel = code.closest('.security-credential-modal__panel')
    const tone = (value) => value.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number)
    const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b
    const ink = luminance(tone(getComputedStyle(code).color))
    const paper = luminance(tone(getComputedStyle(panel).backgroundColor))
    // Tinta clara sobre grafito: si el panel vuelve a quedar blanco, falla.
    await expect(ink - paper).toBeGreaterThan(100)
  },
}

export const SinCredencial = {
  args: { onGenerate: async () => ({}) },
}

/** El caso que falló: tema claro. */
export const ListaEnClaro = {
  globals: { theme: 'light' },
  play: async (context) => {
    // El runner de vitest no siempre aplica el global de tema antes del play:
    // se fija acá para que la prueba mida el caso claro de verdad.
    document.documentElement.setAttribute('data-theme', 'light')
    await Lista.play(context)
  },
}
