import { expect, userEvent, within } from 'storybook/test'
import ShareStoryModal from './ShareStoryModal.jsx'
import samplePhoto from '../../assets/DSC00286-display-480.webp'

const brand = {
  brandTop: 'POWERLIFTING UNITED',
  brandBottom: 'ARGENTINA',
  season: 'TEMPORADA 2026',
  footerLeft: 'powerliftingunited.ar',
  footerRight: '@powerlifting.united.ar',
}

// Datos de ejemplo (atleta ficticio, evento del calendario local).
const eventDesign = {
  id: 'event',
  label: 'Compito en Pitbull Classic',
  caption: 'Fecha, sede y tu categoría.',
  filename: 'plu-arg-historia-pitbull-classic-2026-juan-perez.png',
  shareText: 'Compito en Pitbull Classic @powerlifting.united.ar',
  data: {
    kind: 'event',
    athleteName: 'Juan Pérez',
    event: {
      title: 'Pitbull Classic',
      dateLine: '12–13 dic 2026',
      place: 'La Troupé multieventos · Banfield, Buenos Aires',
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
  shareText: 'Ya soy socio de PLU ARG @powerlifting.united.ar',
  data: {
    kind: 'plu',
    athleteName: 'Juan Pérez',
    labels: {
      ...brand,
      eyebrow: 'AFILIACIÓN ACTIVA',
      headlineTop: 'Soy atleta',
      headlineBottom: 'PLU Argentina',
      detail: 'Vigente hasta 31 de ene de 2027',
      validThrough: 'Vigente hasta',
    },
    membership: { season: '2026', validUntil: '2027-01-31' },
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

/**
 * Inscripta con la afiliación pendiente: solo la pieza del evento. Es un
 * único video (gala): sin diseño, cierre, estilo ni perfil para elegir. Sale
 * sin foto aunque haya foto de perfil; la foto se pide en el campo Foto.
 */
export const EventOnly = {
  args: { designs: [eventDesign], photoUrl: samplePhoto },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', { name: /Compartí tu temporada/i })
    await expect(
      await within(dialog).findByRole('img', { name: /Compito en Pitbull Classic/ }, { timeout: 8000 }),
    ).toBeInTheDocument()
    await expect(within(dialog).queryByRole('radio', { name: 'Obsidiana' })).toBeNull()
    await expect(within(dialog).queryByRole('switch', { name: 'Con mi foto' })).toBeNull()
    await expect(within(dialog).getByRole('tab', { name: /^Sin foto/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  },
}

/** "Compito en" con la foto de perfil: el mismo video, con el atleta. */
export const EventoConFoto = {
  args: { designs: [eventDesign], photoUrl: samplePhoto },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', { name: /Compartí tu temporada/i })
    await within(dialog).findByRole('img', { name: /Compito en Pitbull Classic/ }, { timeout: 8000 })
    await userEvent.click(within(dialog).getByRole('tab', { name: /^Con foto/ }))
    await expect(within(dialog).getByRole('tab', { name: /^Con foto/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(
      within(dialog).getByRole('button', { name: 'Usar otra imagen' }),
    ).toBeInTheDocument()
  },
}

/**
 * "Compartir que voy" (espectador o entrenador): solo la imagen, sin selector
 * de formato ni video. El video queda para quien compite.
 */
export const EntradaSoloImagen = {
  args: {
    title: 'Contá que vas',
    video: false,
    designs: [
      {
        ...eventDesign,
        id: 'ticket-pitbull-classic',
        label: 'Voy a Pitbull Classic',
        caption: 'Fecha y sede. Sin QR ni código de la entrada.',
        data: { ...eventDesign.data, kind: 'ticket', labels: { ...brand, eyebrow: 'TENGO MI ENTRADA' } },
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', { name: /Contá que vas/i })
    await expect(within(dialog).queryByRole('tablist', { name: /Formato/i })).toBeNull()
    await expect(
      await within(dialog).findByRole('img', { name: /Voy a Pitbull Classic/ }, { timeout: 8000 }),
    ).toBeInTheDocument()
  },
}

/**
 * "Soy atleta PLU" es la misma gala que "Compito en" (11/12): un solo video
 * con el escudo PLU, el atleta, la temporada y el afiche. Sin estilos ni
 * perfiles; sale sin foto y la de perfil se pide en el campo Foto.
 */
export const AfiliacionGala = {
  args: { designs: [pluDesign], photoUrl: samplePhoto },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', { name: /Compartí tu temporada/i })
    await expect(
      await within(dialog).findByRole('img', { name: /Soy atleta PLU/ }, { timeout: 8000 }),
    ).toBeInTheDocument()
    await expect(within(dialog).queryByRole('radio', { name: 'Obsidiana' })).toBeNull()
    await expect(within(dialog).queryByRole('switch', { name: 'Con mi foto' })).toBeNull()
    await expect(within(dialog).getByRole('tab', { name: /^Sin foto/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await userEvent.click(within(dialog).getByRole('tab', { name: /^Con foto/ }))
    await expect(within(dialog).getByRole('tab', { name: /^Con foto/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  },
}
