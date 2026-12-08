import { expect, within } from 'storybook/test'
import ListSkeleton from './ListSkeleton.jsx'

/**
 * Lista mientras llegan los datos de una página que ya bajó (calendario,
 * archivo de resultados, catálogo). Entra con 160 ms de demora: una respuesta
 * rápida o precargada no lo muestra.
 */
export default {
  title: 'UI/ListSkeleton',
  component: ListSkeleton,
  tags: ['autodocs'],
  decorators: [
    (Story) => (
      <div className="page page--design" style={{ maxWidth: 960, padding: 24 }}>
        <Story />
      </div>
    ),
  ],
}

export const Lista = {
  args: { rows: 4, label: 'Cargando el calendario…' },
  play: async ({ canvasElement }) => {
    const status = within(canvasElement).getByRole('status')
    await expect(status).toHaveTextContent('Cargando el calendario…')
    await expect(status).toHaveAttribute('aria-busy', 'true')
  },
}

export const Corta = { args: { rows: 2 } }
