import { expect, userEvent, waitFor, within } from 'storybook/test'
import '../../styles/pages/admin.css'
import DoorSaleSheet from './DoorSaleSheet.jsx'

// Los cuatro tipos reales del Pitbull, con su precio de puerta (manual).
const TICKET_TYPES = [
  {
    id: 'tt-pg-2d',
    name: 'PÚBLICO GENERAL 2 DÍAS (Incluye el ingreso los dos días del evento)',
    price: 24000,
    manualPrice: 20000,
    active: true,
  },
  {
    id: 'tt-coach-2d',
    name: 'ENTRENADOR 2 DÍAS (Incluye el ingreso los dos días del evento)',
    price: 37000,
    manualPrice: 35000,
    active: true,
  },
  {
    id: 'tt-pg-1d',
    name: 'PÚBLICO GENERAL 1 DÍA (Incluye el ingreso solamente para un día del evento, sea día 1 o día 2)',
    price: 17000,
    manualPrice: 15000,
    active: true,
  },
  {
    id: 'tt-coach-1d',
    name: 'ENTRENADOR 1 DÍA (Incluye el ingreso solamente para un día del evento, sea día 1 o día 2)',
    price: 27000,
    manualPrice: 25000,
    active: true,
  },
]

const SOLD = {
  approved: true,
  order: { id: 'order-demo', amount: 20000, currency: 'ARS' },
  tickets: [
    {
      id: 'ticket-demo',
      attendeeName: 'Juana Pérez',
      ticketTypeId: 'tt-pg-2d',
      ticketCode: 'PLU-7KQ2',
      gateCode: 'K7Q-2MX',
      qrToken: 'demo-qr-token',
    },
  ],
}

const never = () => new Promise(() => {})

const base = {
  eventSlug: 'pitbull-classic-2026',
  eventTitle: 'Pitbull Classic 2026',
  ticketTypes: TICKET_TYPES,
  onClose: () => {},
  onDiscard: async () => ({ ok: true }),
  getDraft: () => null,
  onSell: async () => SOLD,
  findPerson: async () => null,
}

// La hoja va en un portal sobre `document.body`, fuera del canvas.
const page = (canvasElement) => within(canvasElement.ownerDocument.body)

async function fillPerson(screen) {
  await userEvent.type(screen.getByLabelText('DNI'), '30111222')
  await userEvent.type(screen.getByLabelText('Nombre y apellido'), 'Juana Pérez')
  await userEvent.type(screen.getByLabelText('Email'), 'juana@example.com')
}

export default {
  title: 'Admin/DoorSaleSheet',
  component: DoorSaleSheet,
  parameters: { layout: 'fullscreen' },
}

export const Vacia = { args: base }

export const UnSoloTipo = { args: { ...base, ticketTypes: [TICKET_TYPES[0]] } }

export const ConErrores = {
  args: base,
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.type(screen.getByLabelText('DNI'), '12')
    await userEvent.click(screen.getByRole('button', { name: /Habilitar entrada/ }))
    // La hoja entra con una animación: se espera a que los errores se vean.
    // La foto de la transferencia es opcional (12/12): no da error.
    await waitFor(() => expect(screen.getByText('Elegí la entrada.')).toBeVisible())
    await expect(screen.queryByText('Falta la foto del comprobante.')).toBeNull()
  },
}

// El DNI ya figura en el evento: se completa el nombre, se avisa qué pasa y
// el mail mal tipeado se corrige con un toque.
export const DniConocido = {
  args: {
    ...base,
    ticketTypes: [TICKET_TYPES[0], TICKET_TYPES[2]],
    findPerson: async () => ({
      status: 'transfer_no_proof',
      name: 'Lucía Paz',
      emailHint: 'lu•••@gmail.com',
    }),
  },
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.type(screen.getByLabelText('DNI'), '40999888')
    await waitFor(() => expect(screen.getByLabelText('Nombre y apellido')).toHaveValue('Lucía Paz'))
    await expect(screen.getByText('Lucía Paz ya compró por transferencia')).toBeVisible()
    await userEvent.type(screen.getByLabelText('Email'), 'lucia.paz@gmial.com')
    await userEvent.click(screen.getByRole('button', { name: /lucia\.paz@gmail\.com/ }))
    await expect(screen.getByLabelText('Email')).toHaveValue('lucia.paz@gmail.com')
  },
}

// Fila de la puerta: Enter pasa de campo en campo y el mail se completa con
// un toque en el dominio.
export const MailConAtajos = {
  args: { ...base, ticketTypes: [TICKET_TYPES[0]] },
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.type(screen.getByLabelText('DNI'), '30111222{Enter}')
    await expect(screen.getByLabelText('Nombre y apellido')).toHaveFocus()
    await userEvent.type(screen.getByLabelText('Nombre y apellido'), 'Juana Pérez{Enter}')
    await expect(screen.getByLabelText('Email')).toHaveFocus()
    await userEvent.type(screen.getByLabelText('Email'), 'juana')
    await userEvent.click(screen.getByRole('button', { name: '@gmail.com' }))
    await expect(screen.getByLabelText('Email')).toHaveValue('juana@gmail.com')
  },
}

export const Enviando = {
  args: { ...base, ticketTypes: [TICKET_TYPES[0]], onSell: never },
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await fillPerson(screen)
    await userEvent.click(screen.getByRole('radio', { name: /Efectivo/ }))
    await userEvent.click(screen.getByRole('button', { name: /Habilitar entrada/ }))
    const working = await screen.findByText('Habilitando entrada…')
    await waitFor(() => expect(working).toBeVisible())
  },
}

export const ErrorConOrdenCreada = {
  args: {
    ...base,
    ticketTypes: [TICKET_TYPES[0]],
    onSell: async () => ({
      error: 'No se pudo subir el comprobante. Revisá la señal y volvé a intentar.',
      stage: 'upload',
      canDiscard: true,
    }),
  },
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await fillPerson(screen)
    await userEvent.click(screen.getByRole('radio', { name: /Efectivo/ }))
    await userEvent.click(screen.getByRole('button', { name: /Habilitar entrada/ }))
    const alert = await screen.findByRole('alert')
    await waitFor(() =>
      expect(within(alert).getByRole('button', { name: 'Descartar venta' })).toBeVisible(),
    )
  },
}

export const VentaSinTerminar = {
  args: {
    ...base,
    getDraft: () => ({
      payload: {
        eventSlug: 'pitbull-classic-2026',
        attendees: [{ fullName: 'Juana Pérez', dni: '30111222', ticketTypeId: 'tt-coach-1d' }],
        buyer: { name: 'Juana Pérez', email: 'juana@example.com' },
        manualPaymentChannel: 'bank_transfer',
      },
      created: true,
      proofUploaded: true,
    }),
  },
}

export const Lista = {
  args: { ...base, ticketTypes: [TICKET_TYPES[0]] },
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await fillPerson(screen)
    await userEvent.click(screen.getByRole('radio', { name: /Efectivo/ }))
    await userEvent.click(screen.getByRole('button', { name: /Habilitar entrada/ }))
    // El pase entra con una animación corta: se espera a que termine.
    const code = await screen.findByText('K7Q-2MX')
    await waitFor(() => expect(code).toBeVisible())
  },
}

const COURTESY_COACH = {
  approved: true,
  order: { id: 'order-cortesia', amount: 0, currency: 'ARS', manualPaymentChannel: 'courtesy' },
  tickets: [
    {
      id: 'ticket-espectador',
      attendeeName: 'Sofía Entrenadora',
      ticketTypeId: 'tt-coach-2d',
      ticketCode: 'PLU-8RT3',
      gateCode: 'R8T-3QW',
      qrToken: 'demo-qr-espectador',
      credentialLabel: 'Espectador',
      isPrimaryCredential: true,
    },
    {
      id: 'ticket-entrenador',
      attendeeName: 'Sofía Entrenadora',
      ticketTypeId: 'tt-coach-2d',
      ticketCode: 'PLU-8RT4',
      gateCode: 'R8T-4ZX',
      qrToken: 'demo-qr-entrenador',
      credentialLabel: 'ENTRENADOR',
      isPrimaryCredential: false,
    },
  ],
}

// Alta sin cargo: un entrenador con sus dos QR, sin mail (el mail es opcional).
export const AltaSinCargoEntrenador = {
  args: { ...base, onCourtesy: async () => COURTESY_COACH },
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.click(screen.getByRole('radio', { name: /^Entrenador/ }))
    await userEvent.click(screen.getByRole('radio', { name: /^ENTRENADOR 2 DÍAS/ }))
    await userEvent.type(screen.getByLabelText('Nombre y apellido'), 'Sofía Entrenadora')
    await userEvent.type(screen.getByLabelText('DNI'), '28444555')
    await userEvent.click(screen.getByRole('radio', { name: /Sin cargo/ }))
    await userEvent.click(screen.getByRole('button', { name: /Habilitar entrada/ }))
    // Los QR entran con una animación corta: se espera a que estén a la vista.
    await waitFor(() => expect(screen.getByText('QR ENTRENADOR')).toBeVisible())
    await waitFor(() => expect(screen.getByText('QR Espectador')).toBeVisible())
  },
}

// Antes de habilitar: "Sin cargo" elegido, sin precios ni comprobante.
export const AltaSinCargoCargando = {
  args: { ...base, onCourtesy: async () => COURTESY_COACH },
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.click(screen.getByRole('radio', { name: /^Entrenador/ }))
    await userEvent.click(screen.getByRole('radio', { name: /^ENTRENADOR 2 DÍAS/ }))
    await userEvent.click(screen.getByRole('radio', { name: /Sin cargo/ }))
    await waitFor(() => expect(screen.queryByText('Sacar foto')).toBeNull())
  },
}

// «¿Quién entra?» → Entrenador: sólo sus dos entradas, con el precio de puerta.
export const Entrenador = {
  args: { ...base, onCourtesy: async () => COURTESY_COACH },
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.click(screen.getByRole('radio', { name: /^Entrenador/ }))
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: /^ENTRENADOR 1 DÍA/ })).toBeVisible(),
    )
    await expect(screen.queryByRole('radio', { name: /^PÚBLICO GENERAL/ })).toBeNull()
  },
}

// Atletas de muestra: uno por estado que la puerta puede encontrar.
const DOOR_ATHLETES = [
  {
    registrationId: 'reg-ok',
    fullName: 'Valeria Ortiz',
    dniTail: '222',
    division: 'Open',
    category: '-63 kg',
    status: 'confirmada',
    membershipOk: true,
    hasEmail: true,
    emailHint: 'va•••@gmail.com',
  },
  {
    registrationId: 'reg-obs',
    fullName: 'Valentín Funes',
    dniTail: '418',
    division: 'Junior',
    category: '-93 kg',
    status: 'observada',
    membershipOk: true,
    hasEmail: true,
    emailHint: 'fu•••@hotmail.com',
  },
  {
    registrationId: 'reg-nomem',
    fullName: 'Valeria Moyano',
    dniTail: '903',
    division: 'Open',
    category: '-72 kg',
    status: 'confirmada',
    membershipOk: false,
    hasEmail: true,
    emailHint: 'mo•••@gmail.com',
  },
]

// «¿Quién entra?» → Atleta: busca por DNI o nombre; el observado se abre para
// habilitarlo con un motivo.
export const Atleta = {
  args: {
    ...base,
    findAthletes: async () => DOOR_ATHLETES,
    enableAthlete: async () => ({ athlete: DOOR_ATHLETES[1], mail: 'sent' }),
  },
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.click(screen.getByRole('radio', { name: /^Atleta/ }))
    await userEvent.type(screen.getByRole('searchbox', { name: 'DNI o nombre' }), 'val')
    await userEvent.click(await screen.findByRole('button', { name: /Valentín Funes/ }))
    await waitFor(() => expect(screen.getByLabelText('Motivo')).toBeVisible())
  },
}
