import PageLoadFallback from './PageLoadFallback.jsx'

/**
 * Fallback de sección mientras baja su chunk: el esqueleto con la forma de lo
 * que llega. Entra con 160 ms de demora (una sección precargada no lo muestra).
 */
export default {
  title: 'UI/PageLoadFallback',
  component: PageLoadFallback,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <div className="page page--design" style={{ '--header-height': '0px' }}>
        <Story />
      </div>
    ),
  ],
}

/** Páginas públicas: portada editorial y cuerpo. */
export const Publica = { args: { variant: 'public' } }

/** Mi cuenta: identidad, pestañas y el bloque de la pestaña. */
export const Cuenta = { args: { variant: 'account' } }

/** Panel: título, filtros y tabla. */
export const Panel = { args: { variant: 'admin' } }
