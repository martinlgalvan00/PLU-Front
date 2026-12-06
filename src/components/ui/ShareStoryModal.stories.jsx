import { expect, userEvent, within } from 'storybook/test'
import ShareStoryModal from './ShareStoryModal.jsx'

const brand = {
  brandTop: 'POWERLIFTING UNITED',
  brandBottom: 'ARGENTINA',
  season: 'TEMPORADA 2026',
  footerLeft: 'plu-arg.com',
  footerRight: '@pluarg',
}

// Datos de ejemplo (atleta ficticio, evento del calendario local).
const eventDesign = {
  id: 'event',
  label: 'Compito en Pitbull Classic',
  caption: 'Fecha, sede y tu categoría.',
  filename: 'plu-arg-historia-pitbull-classic-2026-juan-perez.png',
  shareText: 'Compito en Pitbull Classic @pluarg',
  data: {
    kind: 'event',
    athleteName: 'Juan Pérez',
    event: {
      title: 'Pitbull Classic',
      dateLine: '12–13 dic 2026',
      place: 'La Troupe Multiespacio · Banfield, Buenos Aires',
      detail: 'Open · Raw',
    },
    labels: { ...brand, eyebrow: 'COMPITO EN' },
  },
}

const pluDesign = {
  id: 'plu',
  label: 'Soy atleta PLU',
  caption: 'Tu afiliación a PLU Argentina.',
  filename: 'plu-arg-historia-atleta-juan-perez.png',
  shareText: 'Ya soy socio de PLU ARG @pluarg',
  data: {
    kind: 'plu',
    athleteName: 'Juan Pérez',
    labels: {
      ...brand,
      eyebrow: 'AFILIACIÓN ACTIVA',
      headlineTop: 'Soy atleta',
      headlineBottom: 'PLU Argentina',
      detail: 'Vigente hasta 31 de ene de 2027',
    },
  },
}

export default {
  title: 'UI/ShareStoryModal',
  component: ShareStoryModal,
  args: {
    open: true,
    onClose: () => {},
    designs: [eventDesign, pluDesign],
  },
}

/** Afiliación vigente + inscripción: los dos diseños para elegir. */
export const TwoDesigns = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', { name: /Compartí tu temporada/i })
    const plu = within(dialog).getByRole('radio', { name: /Soy atleta PLU/ })
    await userEvent.click(plu)
    await expect(plu).toHaveAttribute('aria-checked', 'true')
    await expect(
      await within(dialog).findByRole('img', { name: /Soy atleta PLU/ }, { timeout: 8000 }),
    ).toBeInTheDocument()
  },
}

/** Inscripta con la afiliación pendiente: solo la pieza del evento. */
export const EventOnly = {
  args: { designs: [eventDesign] },
}
