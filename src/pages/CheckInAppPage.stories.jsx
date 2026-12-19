import { expect, userEvent, waitFor, within } from 'storybook/test'
import CheckInAppPage from './CheckInAppPage.jsx'
import { AppConfigProvider } from '../providers/AppConfigProvider.jsx'

const athletes = [
  { id: 'ath-1', fullName: 'Martina Rivas', documentId: '40111222' },
  { id: 'ath-2', fullName: 'Nicolás Aguirre', documentId: '36888999' },
  { id: 'ath-3', fullName: 'Lucía Fernández', documentId: '42555111' },
]

const registrations = [
  {
    id: 'reg-1',
    athleteId: 'ath-1',
    eventSlug: 'pitbull-classic-2026',
    category: 'Raw',
    division: 'Open',
    competitionDay: 'day1',
    status: 'confirmada',
  },
  {
    id: 'reg-2',
    athleteId: 'ath-2',
    eventSlug: 'pitbull-classic-2026',
    category: 'Raw With Wraps',
    division: 'Junior',
    competitionDay: 'day2',
    status: 'pendiente_pago',
  },
  {
    id: 'reg-3',
    athleteId: 'ath-3',
    eventSlug: 'pitbull-classic-2026',
    category: 'Raw',
    division: 'Open',
    competitionDay: 'day1',
    status: 'confirmada',
    checkedInAt: '2026-08-15T10:15:00.000Z',
  },
]

const eventDays = [
  { dayIndex: 0, label: 'Día 1' },
  { dayIndex: 1, label: 'Día 2' },
]

const ticketTypes = [
  { id: 'type-day1', name: 'Día 1', price: 12000, dayIndexes: [0], includedAddonIds: [] },
  { id: 'type-both', name: 'Ambos días', price: 20000, dayIndexes: [0, 1], includedAddonIds: [] },
]

const tickets = [
  {
    id: 'tkt-1',
    eventSlug: 'pitbull-classic-2026',
    attendeeName: 'Sofía López',
    attendeeDni: '39111444',
    ticketCode: 'PLU-D1-001',
    gateCode: 'K4M-7QP',
    qrToken: 'ticket-1',
    ticketTypeId: 'type-day1',
    ticketTypeName:
      'Público general 1 día (incluye el ingreso solamente para un día del evento, sea día 1 o día 2)',
    status: 'pagada',
  },
  {
    id: 'tkt-2',
    eventSlug: 'pitbull-classic-2026',
    attendeeName: 'Ramiro Díaz',
    attendeeDni: '35222888',
    ticketCode: 'PLU-2D-002',
    gateCode: 'R8T-2WX',
    qrToken: 'ticket-2',
    ticketTypeId: 'type-both',
    ticketTypeName: 'Ambos días',
    status: 'usada',
    checkedInAt: '2026-08-15T10:20:00.000Z',
  },
]

export default {
  title: 'Pages/CheckInAppPage',
  component: CheckInAppPage,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  // La ruta real monta la puerta dentro de AppConfigProvider (App.jsx). Sin
  // él la tabla toma el tema por defecto de antd y la captura no es fiel.
  decorators: [
    (Story) => (
      <AppConfigProvider>
        <Story />
      </AppConfigProvider>
    ),
  ],
  args: {
    athletes,
    canCheckIn: true,
    eventDays,
    eventSlug: 'pitbull-classic-2026',
    eventTitle: 'Pitbull Classic 2026',
    registrations,
    roleLabel: 'Seguridad',
    // Puesto asignado: es lo que le dice a quien escanea a qué sector está
    // habilitado y qué credenciales le van a abrir ahí.
    securityZone: { id: 'z-calentamiento', name: 'Calentamiento', scope: 'athletes_coaches' },
    ticketTypes,
    tickets,
    onCheckInRegistration: async () => ({ outcome: 'ok' }),
    onCheckInTicket: async () => ({ outcome: 'ok' }),
    onExit: () => {},
    onRedeemTicketAddon: async () => ({}),
    onRefreshTickets: async () => {},
  },
}

export const Scanner = {}

/**
 * Cuenta que vende en la puerta: "Entrada" y "Del celular" en la cabecera. En
 * el teléfono bajan a su renglón sin empujar "Salir" fuera de la pantalla.
 */
export const ConVentaEnPuerta = {
  args: {
    onSellAtDoor: async () => ({ error: 'Demo: sin servidor.', stage: 'create', canDiscard: false }),
    onDiscardDoorSale: async () => ({ ok: true }),
    getDoorSaleDraft: () => null,
    onGrantDoorCourtesy: async () => ({ error: 'Demo: sin servidor.' }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: 'Entrada en puerta' })).toBeVisible()
  },
}

export const Kiosk = {
  args: { kiosk: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('button', { name: /lista completa en PDF/i })).not.toBeInTheDocument()
  },
}

export const DayOne = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const app = canvasElement.querySelector('.checkin-app')
    // Reproduce el viewport angosto donde la tabla de 960px se salía de la card.
    if (app) {
      app.style.width = '768px'
      app.style.maxWidth = '768px'
    }

    await userEvent.click(canvas.getByRole('button', { name: /día 1/i }))
    const list = await waitFor(() => {
      const section = canvasElement.querySelector('.checkin-app__list')
      expect(section).toBeTruthy()
      return section
    })

    await waitFor(() => {
      expect(canvas.getByRole('group', { name: /tipo/i })).toBeVisible()
      expect(canvas.getByRole('group', { name: /estado/i })).toBeVisible()
    })

    await waitFor(() => {
      const toolbar = canvasElement.querySelector('.checkin-app__list-toolbar')
      const tableShell = canvasElement.querySelector('.admin-data-table-shell')
      const listWidth = list.getBoundingClientRect().width
      expect(toolbar.getBoundingClientRect().width).toBeLessThanOrEqual(listWidth + 1)
      expect(tableShell.getBoundingClientRect().width).toBeLessThanOrEqual(listWidth + 1)
    })
  },
}

/** Carga un código a mano, como hace seguridad cuando la cámara no lee. */
async function typeDoorCode(canvasElement, code) {
  const canvas = within(canvasElement)
  await userEvent.click(await canvas.findByRole('tab', { name: /código|manual/i }))
  const input = await waitFor(() => {
    const field = canvasElement.querySelector('.admin-checkin-scanner__manual-input')
    expect(field).toBeTruthy()
    return field
  })
  await userEvent.type(input, `${code}{enter}`)
  await waitFor(() => expect(canvasElement.querySelector('.admin-checkin-result')).toBeTruthy())
}

// La búsqueda va primero: papel y descargas quedan plegados hasta pedirlos, y
// la búsqueda encuentra sin acentos y con el apellido adelante.
export const PapelPlegadoYBusqueda = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: /día 1/i }))
    const toggle = await canvas.findByText(/papel y exportar/i)
    // Plegado: el botón existe pero no se ve hasta abrir «Papel y exportar».
    await expect(canvas.getByRole('button', { name: /descargar excel/i, hidden: true })).not.toBeVisible()

    await userEvent.click(toggle)
    await expect(await canvas.findByRole('button', { name: /descargar excel/i })).toBeVisible()
    await expect(canvas.getByRole('button', { name: /lista completa en pdf/i })).toBeVisible()

    await userEvent.type(canvas.getByRole('searchbox'), 'fernandez lucia')
    await waitFor(() => expect(canvas.getByText(/1 persona visible/i)).toBeInTheDocument())
    await expect(canvas.getByText('Lucía Fernández')).toBeInTheDocument()
  },
}

/**
 * El veredicto a escala de puerta: banda del color del estado arriba.
 * La puerta resuelve contra la lista offline o el servidor, que la story no
 * tiene: un código desconocido muestra el rechazo, que es el caso a mirar.
 */
export const VeredictoNoEncontrada = {
  play: async ({ canvasElement }) => typeDoorCode(canvasElement, 'K4M-7QP'),
}

/**
 * El historial tiene su pestaña: debajo de la cámara cada escaneo corría la
 * pantalla. Tocar uno abre su ficha arriba de la lista; volver a Escanear la
 * cierra para que la cámara quede limpia.
 */
export const Escaneos = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await typeDoorCode(canvasElement, 'K4M-7QP')
    await expect(canvasElement.querySelector('.admin-checkin-history')).toBeNull()

    await userEvent.click(canvas.getByRole('button', { name: /escaneos/i }))
    const history = await waitFor(() => {
      const section = canvasElement.querySelector('.checkin-app__history .admin-checkin-history')
      expect(section).toBeTruthy()
      return section
    })
    await expect(canvasElement.querySelector('.admin-checkin-result')).toBeNull()

    await userEvent.click(within(history).getAllByRole('button')[1])
    await waitFor(() =>
      expect(canvasElement.querySelector('.checkin-app__history-verdict .admin-checkin-result')).toBeTruthy(),
    )

    await userEvent.click(canvas.getByRole('button', { name: /^escanear$/i }))
    await waitFor(() => expect(canvasElement.querySelector('.admin-checkin-scanner')).toBeTruthy())
    await expect(canvasElement.querySelector('.admin-checkin-result')).toBeNull()
    await expect(canvasElement.querySelector('.admin-checkin-history')).toBeNull()
  },
}

export const Tickets = {
  play: async ({ canvasElement }) => {
    canvasElement.querySelectorAll('.checkin-app__tab')[3]?.click()
  },
}

/**
 * La víspera del torneo: las entradas pagas valen desde mañana. Dicen
 * "Habilitado" (decisión del usuario, 11/12) con "Vale desde sáb 12/12" bajo
 * el botón, no el rojo de "No pueden entrar". La cancelada no figura; la
 * vencida sí.
 */
const DAY_MS = 24 * 60 * 60 * 1000
const startOfArgDay = (offsetDays) => {
  const now = new Date()
  const argMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 3)
  return new Date(argMidnight + offsetDays * DAY_MS).toISOString()
}
const eveTickets = [
  ...Array.from({ length: 6 }, (_, index) => ({
    id: `tkt-eve-${index}`,
    eventSlug: 'pitbull-classic-2026',
    attendeeName: ['Lucía Ferrer', 'Tomás Ibarra', 'Valentina Ríos', 'Joaquín Paz', 'Martina Sol', 'Bruno Vega'][index],
    attendeeDni: `3${index}123456`,
    ticketCode: `TCK-${String(5100 + index).padStart(8, '0')}`,
    qrToken: `eve-ticket-${index}`,
    ticketTypeId: index % 2 ? 'type-day1' : 'type-both',
    ticketTypeName: index % 2 ? 'Público general 1 día' : 'Ambos días',
    status: 'pagada',
    validFrom: startOfArgDay(index === 5 ? 2 : 1),
    validUntil: startOfArgDay(3),
    // Horas desde la compra, desordenadas a propósito: "Últimas vendidas" las ordena.
    createdAt: new Date(Date.now() - [30, 2, 50, 5, 12, 1][index] * 3600_000).toISOString(),
  })),
  {
    id: 'tkt-eve-expired',
    eventSlug: 'pitbull-classic-2026',
    attendeeName: 'Elena Vencida',
    attendeeDni: '30999000',
    ticketCode: 'TCK-00005200',
    qrToken: 'eve-expired',
    ticketTypeId: 'type-day1',
    ticketTypeName: 'Público general 1 día',
    status: 'pagada',
    validFrom: startOfArgDay(-2),
    validUntil: startOfArgDay(-1),
  },
  {
    id: 'tkt-eve-unpaid',
    eventSlug: 'pitbull-classic-2026',
    attendeeName: 'Diego Sinpago',
    attendeeDni: '31888000',
    ticketCode: 'TCK-00005201',
    qrToken: 'eve-unpaid',
    ticketTypeId: 'type-day1',
    ticketTypeName: 'Público general 1 día',
    status: 'pendiente_pago',
  },
  {
    id: 'tkt-eve-cancelled',
    eventSlug: 'pitbull-classic-2026',
    attendeeName: 'Carla Cancelada',
    attendeeDni: '32777000',
    ticketCode: 'TCK-00005202',
    qrToken: 'eve-cancelled',
    ticketTypeId: 'type-day1',
    ticketTypeName: 'Público general 1 día',
    status: 'cancelada',
  },
]

export const EntradasVispera = {
  args: { tickets: eveTickets },
  play: async ({ canvasElement }) => {
    canvasElement.querySelectorAll('.checkin-app__tab')[3]?.click()
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvas.getAllByText(/^Vale desde /).length).toBe(6))
    await expect(canvas.queryAllByText('Sin habilitar')).toHaveLength(0)
    await expect(canvas.queryByText('Carla Cancelada')).toBeNull()
  },
}

/**
 * Seguridad busca por nombre, mail o DNI y resuelve desde la fila: sin pagar,
 * «Aprobar su compra»; paga, «Reenviar» y «Compartir». Los dos abren «Aprobar QRs» con
 * esa compra (12/12).
 */
const purchaseTickets = eveTickets.map((ticket, index) => ({
  ...ticket,
  orderId: `order-${index}`,
  order: {
    id: `order-${index}`,
    reference: `TORD-0000ab${String(index).padStart(2, '0')}`,
    buyerName: ticket.attendeeName,
    buyerEmail: `persona${index}@example.com`,
  },
}))

export const ResolverCompras = {
  args: {
    tickets: purchaseTickets,
    onSellAtDoor: async () => ({ error: 'Demo: sin servidor.', stage: 'create', canDiscard: false }),
    onDiscardDoorSale: async () => ({ ok: true }),
    getDoorSaleDraft: () => null,
    onGrantDoorCourtesy: async () => ({ error: 'Demo: sin servidor.' }),
  },
  play: async ({ canvasElement }) => {
    canvasElement.querySelectorAll('.checkin-app__tab')[3]?.click()
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: 'Aprobar su compra' })).toBeVisible()
    await expect(canvas.getAllByRole('button', { name: 'Reenviar' }).length).toBeGreaterThan(0)
    await expect(canvas.getAllByRole('button', { name: /^Compartir la entrada de / }).length).toBeGreaterThan(0)
    await userEvent.type(canvas.getByRole('searchbox'), 'persona7@')
    await waitFor(() =>
      expect(canvasElement.querySelectorAll('.data-table__identity-name').length).toBeGreaterThan(0),
    )
    const names = [...canvasElement.querySelectorAll('.data-table__identity-name')]
      .map((node) => node.textContent.trim())
      .filter(Boolean)
    await expect(names).toEqual(['Diego Sinpago'])
    await expect(canvas.getByText(/persona7@example\.com/)).toBeVisible()
  },
}

/** Seguridad ordena la pestaña Entradas por las últimas vendidas. */
export const UltimasVendidas = {
  args: { tickets: eveTickets },
  play: async ({ canvasElement }) => {
    canvasElement.querySelectorAll('.checkin-app__tab')[3]?.click()
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: /últimas vendidas/i }))
    await waitFor(() => expect(canvas.getAllByText(/comprada /).length).toBeGreaterThan(0))
    const names = [...canvasElement.querySelectorAll('.data-table__identity-name')]
      .map((node) => node.textContent.trim())
      .filter(Boolean)
    await expect(names.slice(0, 3)).toEqual(['Bruno Vega', 'Tomás Ibarra', 'Joaquín Paz'])
  },
}

/** Tutorial de la puerta: capítulos, video y glosario de estados. */
export const Tutorial = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: /tutorial/i }))
    await waitFor(() =>
      expect(canvas.getByRole('heading', { level: 1, name: /cómo trabajar en la puerta/i })).toBeVisible(),
    )
    await userEvent.click(canvas.getByRole('button', { name: /cuando el qr no se lee/i }))
    await expect(
      canvas.getByRole('heading', { level: 2, name: /cuando el qr no se lee/i }),
    ).toBeVisible()
    // Al terminar un video, el siguiente capítulo queda a un toque y el
    // anterior se marca como visto.
    // El capítulo arranca solo: si el video empezara a reproducirse después
    // del "ended" simulado, onPlay escondería el cierre. Se frena antes.
    // Un "play" ya encolado puede llegar igual: se repite el final hasta que
    // el cierre queda en pantalla.
    const video = canvasElement.querySelector('.door-guide__video')
    video.autoplay = false
    video.pause()
    const next = await waitFor(() => {
      video.dispatchEvent(new Event('ended'))
      return canvas.getByRole('button', { name: /siguiente.*buscar en la lista/i })
    })
    await userEvent.click(next)
    await expect(
      canvas.getByRole('heading', { level: 2, name: /buscar en la lista/i }),
    ).toBeVisible()
    await expect(canvas.getByRole('button', { name: /cuando el qr no se lee \(visto\)/i })).toBeVisible()
    window.localStorage.removeItem('plu:door-tutorial:watched')
  },
}

/*
 * Puerta de demostración para los videos del tutorial
 * (scripts/record-door-tutorial.mjs). Personas ficticias; sin puesto
 * asignado, como una puerta general. El script simula la API con
 * `page.route`, así que el escaneo resuelve como en el evento.
 */
const DEMO_PEOPLE = [
  ['Valentina Sosa', '41203558'],
  ['Joaquín Herrera', '39876120'],
  ['Camila Benítez', '43110987'],
  ['Tomás Medina', '40555231'],
  ['Florencia Ruiz', '38992014'],
  ['Matías Castro', '42760345'],
  ['Agustina Romero', '44012876'],
  ['Facundo Molina', '37654109'],
  ['Julieta Acosta', '41877230'],
  ['Lautaro Giménez', '40321765'],
  ['Micaela Torres', '43987512'],
  ['Santiago Vera', '39123456'],
]

// Uno por persona: el puesto sin señal busca por código en la lista guardada.
const DEMO_GATE_CODES = [
  'K4M-7QP', 'R8T-2WX', 'H3N-9RD', 'P7C-4VB', 'M2K-8TR', 'D9F-3HX',
  'B6W-5QN', 'T4J-7MC', 'X8K-2PD', 'C3R-6VK', 'N5H-9BT', 'F7Q-4WM',
]

const demoTickets = DEMO_PEOPLE.map(([name, dni], index) => ({
  id: `demo-tkt-${index + 1}`,
  eventSlug: 'pitbull-classic-2026',
  attendeeName: name,
  attendeeDni: dni,
  ticketCode: `TCK-${String(4100 + index).padStart(8, '0')}`,
  gateCode: DEMO_GATE_CODES[index],
  qrToken: `demo-ticket-${index + 1}`,
  ticketTypeId: index % 3 === 0 ? 'type-both' : 'type-day1',
  ticketTypeName: index % 3 === 0 ? 'Ambos días' : 'Público general 1 día',
  credentialLabel: 'Espectador',
  credentialScopes: ['general'],
  status: index === 4 || index === 9 ? 'pendiente_pago' : index === 2 || index === 7 ? 'usada' : 'pagada',
  checkedInAt: index === 2 || index === 7 ? '2026-12-06T13:05:00.000Z' : null,
}))

const demoAthletes = [
  { id: 'demo-ath-1', fullName: 'Martina Rivas', documentId: '40111222' },
  { id: 'demo-ath-2', fullName: 'Nicolás Aguirre', documentId: '36888999' },
  { id: 'demo-ath-3', fullName: 'Lucía Fernández', documentId: '42555111' },
  { id: 'demo-ath-4', fullName: 'Bruno Paz', documentId: '38444777' },
]

const demoRegistrations = demoAthletes.map((athlete, index) => ({
  id: `demo-reg-${index + 1}`,
  athleteId: athlete.id,
  eventSlug: 'pitbull-classic-2026',
  category: index % 2 ? 'Raw With Wraps' : 'Raw',
  division: index === 1 ? 'Junior' : 'Open',
  competitionDay: index % 2 ? 'day2' : 'day1',
  status: 'confirmada',
}))

export const DemoPuerta = {
  args: {
    athletes: demoAthletes,
    registrations: demoRegistrations,
    tickets: demoTickets,
    securityZone: null,
    roleLabel: 'Puerta principal',
  },
}

// Para el tutorial grabado de Seguridad: la lista sin `play` (el grabador busca).
export const ResolverComprasParaTutorial = { args: ResolverCompras.args }
