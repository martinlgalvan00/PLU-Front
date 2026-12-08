import TicketHolderGuide from './TicketHolderGuide.jsx'

/**
 * "Cómo usar tu entrada" en Mis entradas. En Storybook los videos no están
 * (salen de `scripts/record-ticket-tutorial.mjs` a /public): se ve la portada
 * y, al dar play, el aviso con los pasos en texto.
 */
export default {
  title: 'Cuenta/TicketHolderGuide',
  component: TicketHolderGuide,
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 760 }}>
        <Story />
      </div>
    ),
  ],
}

export const Default = {
  args: {
    events: [{ slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' }],
    onNavigate: () => {},
  },
}

/** Sin torneo al que ir: no aparece el atajo al cronograma. */
export const SinEventos = { args: { events: [] } }
