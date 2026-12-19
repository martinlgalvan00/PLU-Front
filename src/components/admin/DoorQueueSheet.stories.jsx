import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import '../../styles/pages/admin.css'
import DoorQueueSheet from './DoorQueueSheet.jsx'

// Comprobante de muestra: una "captura" de home banking en SVG, sin datos reales.
const PROOF = `data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640"><rect width="360" height="640" fill="#f4f6f9"/><rect x="24" y="40" width="312" height="64" rx="10" fill="#0b6bcb"/><text x="40" y="80" font-family="sans-serif" font-size="20" fill="#fff">Transferencia enviada</text><text x="40" y="170" font-family="sans-serif" font-size="16" fill="#334">Importe</text><text x="40" y="206" font-family="sans-serif" font-size="32" font-weight="700" fill="#111">$ 20.000,00</text><text x="40" y="270" font-family="sans-serif" font-size="16" fill="#334">Fecha</text><text x="40" y="298" font-family="sans-serif" font-size="20" fill="#111">12/12/2026 11:42</text><text x="40" y="360" font-family="sans-serif" font-size="16" fill="#334">Destino</text><text x="40" y="388" font-family="sans-serif" font-size="20" fill="#111">plu.argentina</text></svg>',
)}`

const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString()

const ORDERS = [
  {
    id: 'o-1',
    kind: 'proof',
    reference: 'TORD-AB12CD',
    buyerName: 'Camila Rearte',
    amount: 20000,
    currency: 'ARS',
    proofUploadedAt: minutesAgo(2),
    attendees: [{ name: 'Camila Rearte', dniTail: '•••222', ticketType: 'PÚBLICO GENERAL 2 DÍAS' }],
  },
  {
    id: 'o-2',
    kind: 'proof',
    reference: 'TORD-QW98ER',
    buyerName: 'Martín Olmedo',
    amount: 60000,
    currency: 'ARS',
    proofUploadedAt: minutesAgo(9),
    attendees: [
      { name: 'Martín Olmedo', dniTail: '•••481', ticketType: 'ENTRENADOR 2 DÍAS' },
      { name: 'Lucía Olmedo', dniTail: '•••905', ticketType: 'PÚBLICO GENERAL 1 DÍA' },
    ],
  },
  {
    id: 'o-3',
    kind: 'cash',
    reference: 'TORD-ZX55TY',
    buyerName: 'Sofía Benítez de la Fuente Aramburu',
    amount: 15000,
    currency: 'ARS',
    proofUploadedAt: null,
    createdAt: minutesAgo(31),
    attendees: [
      {
        name: 'Sofía Benítez de la Fuente Aramburu',
        dniTail: '•••017',
        ticketType: 'PÚBLICO GENERAL 1 DÍA',
      },
    ],
  },
  {
    id: 'o-4',
    kind: 'no_proof',
    reference: 'TORD-PL07MN',
    buyerName: 'Juan Pérez',
    amount: 25000,
    currency: 'ARS',
    proofUploadedAt: null,
    createdAt: minutesAgo(48),
    attendees: [{ name: 'Juan Pérez', dniTail: '•••234', ticketType: 'ENTRENADOR 1 DÍA' }],
  },
]

const APPROVED = {
  id: 'o-5',
  kind: 'approved',
  reference: 'TORD-HJ33KL',
  buyerName: 'Pablo Insaurralde',
  amount: 20000,
  currency: 'ARS',
  proofUploadedAt: minutesAgo(120),
  emailHint: 'pa•••@outlook.com.ar',
  attendees: [
    { name: 'Pablo Insaurralde', dniTail: '•••825', ticketType: 'PÚBLICO GENERAL 2 DÍAS' },
  ],
}

const base = {
  eventSlug: 'pitbull-classic-2026',
  eventTitle: 'Pitbull Classic 2026',
  onClose: () => {},
  loadQueue: async () => ({ orders: ORDERS, dniStatus: null }),
  enableOrder: async () => ({ approved: true }),
  proofUrl: () => PROOF,
  uploadProof: async (orderId) => `${orderId}/puerta.jpg`,
  resendOrder: async () => ({ mail: 'sent', emailHint: 'pa•••@outlook.com.ar' }),
  changeEmail: async (_orderId, email) => ({ emailHint: email, mail: 'sent' }),
}

const page = (canvasElement) => within(canvasElement.ownerDocument.body)

export default {
  title: 'Admin/DoorQueueSheet',
  component: DoorQueueSheet,
  parameters: { layout: 'fullscreen' },
}

export const ConCompras = { args: base }

export const Vacia = { args: { ...base, loadQueue: async () => ({ orders: [], dniStatus: null }) } }

export const ComprobanteAbierto = {
  args: base,
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.click(await screen.findByRole('button', { name: /Martín Olmedo/ }))
    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'Comprobante de Martín Olmedo' })).toBeVisible(),
    )
  },
}

const DUPLICATE = {
  id: 'o-dup',
  kind: 'cash',
  reference: 'TORD-DUP001',
  buyerName: 'Rocío Ledesma',
  amount: 15000,
  currency: 'ARS',
  createdAt: minutesAgo(60 * 30),
  attendees: [{ name: 'Rocío Ledesma', dniTail: '•••845', ticketType: 'PÚBLICO GENERAL 1 DÍA' }],
  duplicateOf: {
    reference: 'TORD-7f3a9c21e0b44d18',
    createdAt: minutesAgo(60 * 29),
    total: 1,
    entered: 1,
  },
}

/** 13/12: la misma compra ya aprobada; va al final y se rechaza con el motivo listo. */
export const PosibleDuplicada = {
  args: { ...base, loadQueue: async () => ({ orders: [...ORDERS, DUPLICATE], dniStatus: null }) },
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.click(await screen.findByRole('button', { name: /Rocío Ledesma/ }))
    await waitFor(() => expect(screen.getByRole('note')).toBeVisible())
    await expect(screen.getByRole('button', { name: 'Rechazar como duplicada' })).toBeVisible()
  },
}

export const Habilitada = {
  args: base,
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.click(await screen.findByRole('button', { name: /Camila Rearte/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Aprobar y enviar QR' }))
    const done = await screen.findByText(
      'Camila Rearte: aprobada. El QR le llega por mail; ya puede pasar.',
    )
    await waitFor(() => expect(done).toBeVisible())
  },
}

export const Efectivo = {
  args: base,
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.click(await screen.findByRole('button', { name: 'Efectivo 1' }))
    await userEvent.click(await screen.findByRole('button', { name: /Sofía Benítez/ }))
    const cobre = await screen.findByRole('button', { name: /^Cobré .* · aprobar$/ })
    await waitFor(() => expect(cobre).toBeVisible())
  },
}

// 12/12: quien compró para su familia se presenta con su propio DNI.
const FAMILY = {
  id: 'o-familia',
  kind: 'cash',
  reference: 'TORD-f00dcafe12345678',
  buyerName: 'Bruno Ferreyra',
  amount: 75000,
  currency: 'ARS',
  createdAt: minutesAgo(26 * 60),
  boughtByQuery: true,
  attendees: [
    'Lucía Ferreyra',
    'Ana Rossi',
    'Tomás Ferreyra',
    'Martina Ferreyra',
    'Julia Rossi',
  ].map((name, index) => ({ name, dniTail: `•••0${index}9`, ticketType: 'PÚBLICO GENERAL 1 DÍA' })),
}

const familyArgs = {
  ...base,
  initialQuery: '30999888',
  loadQueue: async (_slug, query) => ({ orders: query ? [FAMILY] : ORDERS, dniStatus: null }),
}

export const EfectivoDeUnGrupo = {
  args: familyArgs,
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    const cobre = await screen.findByRole('button', {
      name: /^Cobré .*75\.000.* · habilitar 5 entradas$/,
    })
    await waitFor(() => expect(cobre).toBeVisible())
  },
}

export const GrupoHabilitado = {
  args: familyArgs,
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.click(
      await screen.findByRole('button', { name: /^Cobré .*75\.000.* · habilitar 5 entradas$/ }),
    )
    const done = await screen.findByText(/^5 entradas habilitadas: Lucía Ferreyra/)
    await waitFor(() => expect(done).toBeVisible())
  },
}

export const SinComprobante = {
  args: base,
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.click(await screen.findByRole('button', { name: /Juan Pérez/ }))
    const camera = await screen.findByText('Sacar foto')
    await waitFor(() => expect(camera).toBeVisible())
  },
}

export const AprobadaReenviar = {
  args: {
    ...base,
    loadQueue: async (_slug, query) => ({ orders: query ? [APPROVED] : ORDERS, dniStatus: null }),
  },
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.type(await screen.findByLabelText('DNI, nombre, mail o código'), 'pablo')
    await userEvent.click(await screen.findByRole('button', { name: /Pablo Insaurralde/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Reenviar QR' }))
    const sent = await screen.findByText(
      'QR reenviado a pa•••@outlook.com.ar. Que revise también spam.',
    )
    await waitFor(() => expect(sent).toBeVisible())
  },
}

// Compartir entrada (12/12): si el mail no llega, la entrada (imagen o PDF)
// sale por WhatsApp. Se arma y se envía con un toque aparte; acá no se arma
// el archivo de verdad.
export const CompartirEntrada = {
  args: {
    ...base,
    loadQueue: async (_slug, query) => ({ orders: query ? [APPROVED] : ORDERS, dniStatus: null }),
    fetchPasses: async () => [
      {
        orderId: APPROVED.id,
        ticketId: 'tkt-compartir',
        attendeeName: 'Ana Prueba',
        attendeeDni: '30111222',
        ticketCode: 'TCK-00000412',
        gateCode: 'PHU-SUA',
        qrToken: 'qr-compartir',
        accessDays: [{ label: 'Día 1', date: '2026-12-12', dayIndex: 0 }],
      },
    ],
    prepareFiles: fn(async () => [
      { blob: new Blob(['img'], { type: 'image/png' }), filename: 'entrada-ana-prueba.png' },
    ]),
    shareReady: fn(async () => true),
    saveFiles: fn(async () => {}),
    canShare: () => true,
  },
  play: async ({ args, canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.type(await screen.findByLabelText('DNI, nombre, mail o código'), 'pablo')
    await userEvent.click(await screen.findByRole('button', { name: /Pablo Insaurralde/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Compartir entrada' }))
    const panel = await screen.findByRole('region', { name: 'Compartir entrada' })
    await userEvent.click(await within(panel).findByRole('button', { name: 'Enviar por WhatsApp' }))
    await waitFor(() => expect(args.shareReady).toHaveBeenCalledTimes(1))
  },
}

// Para el tutorial grabado de Seguridad: lo mismo que «Compartir entrada»,
// sin `play` (el grabador hace los toques) y con la espera de armar.
export const CompartirParaTutorial = {
  args: {
    ...CompartirEntrada.args,
    prepareFiles: async () => {
      await new Promise((resolve) => setTimeout(resolve, 1400))
      return [{ blob: new Blob(['img'], { type: 'image/png' }), filename: 'entrada-ana-prueba.png' }]
    },
    shareReady: async () => true,
    saveFiles: async () => {},
  },
}

// Dar de baja (12/12): el motivo abierto sobre una aprobada.
export const DarDeBajaMotivo = {
  args: {
    ...base,
    loadQueue: async (_slug, query) => ({ orders: query ? [APPROVED] : ORDERS, dniStatus: null }),
    cancelOrder: async () => ({ status: 'cancelado' }),
    reinstateOrder: async () => ({ status: 'aprobado', mail: 'sent' }),
  },
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.type(await screen.findByLabelText('DNI, nombre, mail o código'), 'pablo')
    await userEvent.click(await screen.findByRole('button', { name: /Pablo Insaurralde/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Dar de baja' }))
    await userEvent.type(
      screen.getByLabelText('Motivo (le llega por mail a quien compró)'),
      'Vendida dos veces',
    )
    const confirm = screen.getByRole('button', { name: 'Dar de baja las entradas' })
    await waitFor(() => expect(confirm).toBeEnabled())
  },
}

export const DadaDeBaja = {
  args: DarDeBajaMotivo.args,
  play: async (context) => {
    await DarDeBajaMotivo.play(context)
    const screen = page(context.canvasElement)
    await userEvent.click(screen.getByRole('button', { name: 'Dar de baja las entradas' }))
    const undo = await screen.findByRole('button', { name: 'Deshacer' })
    await waitFor(() => expect(undo).toBeVisible())
  },
}

/**
 * Un DNI entero que no está en la fila: el servidor dice qué pasa con esa
 * persona y la hoja la manda a donde corresponde. Uno por caso.
 */
const dniCase = (dniStatus) => ({
  args: {
    ...base,
    loadQueue: async (_slug, query) =>
      query ? { orders: [], dniStatus } : { orders: ORDERS, dniStatus: null },
  },
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.type(await screen.findByLabelText('DNI, nombre, mail o código'), '40999888')
    await expect(await screen.findByRole('group', { name: /DNI 40999888/ })).toBeVisible()
  },
})

export const DniEfectivoEnElLugar = dniCase({
  status: 'cash_pending',
  name: 'Lucía Paz',
  amount: 25000,
  currency: 'ARS',
})

export const DniTransferenciaSinFoto = dniCase({
  status: 'transfer_no_proof',
  name: 'Lucía Paz',
  amount: 40000,
  currency: 'ARS',
})

export const DniYaTieneEntrada = dniCase({ status: 'has_ticket', name: 'Lucía Paz' })

export const DniCompetidor = dniCase({ status: 'athlete', name: 'Tomás Gil' })

export const DniCompraNoVigente = dniCase({ status: 'closed', name: 'Lucía Paz' })

export const DniSinCompras = dniCase({ status: 'none' })

export const DniTransferenciaVencida = dniCase({
  status: 'expired_transfer',
  name: 'Lucía Paz',
  amount: 40000,
  currency: 'ARS',
})

const EXPIRED = {
  id: 'o-6',
  kind: 'expired',
  channel: 'bank_transfer',
  reference: 'TORD-VX81QP',
  buyerName: 'Martina Sosa',
  amount: 40000,
  currency: 'ARS',
  proofUploadedAt: null,
  createdAt: minutesAgo(60 * 26),
  emailHint: null,
  attendees: [{ name: 'Martina Sosa', dniTail: '•••517', ticketType: 'PÚBLICO GENERAL 2 DÍAS' }],
}

/**
 * La transferencia venció porque no subió el comprobante: buscándola por mail,
 * la puerta la ve y sabe que se carga desde «Entrada» con la foto.
 */
export const TransferenciaVencidaPorMail = {
  args: {
    ...base,
    loadQueue: async (_slug, query) => ({ orders: query ? [EXPIRED] : ORDERS, dniStatus: null }),
  },
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.type(
      await screen.findByLabelText('DNI, nombre, mail o código'),
      'martina@example.com',
    )
    await userEvent.click(await screen.findByRole('button', { name: /Martina Sosa/ }))
    await expect(await screen.findByText(/no le cobres de nuevo/)).toBeVisible()
    await expect(screen.queryByRole('button', { name: /Aprobar/ })).toBeNull()
  },
}

const person = (name, dniTail, extra = {}) => ({
  name,
  dniTail,
  ticketType: 'PÚBLICO GENERAL 2 DÍAS',
  entered: false,
  ...extra,
})

/** Lo que devuelve `view=all` para el Administrador de Seguridad. */
const ALL_ORDERS = [
  {
    id: 'all-a',
    kind: 'approved',
    status: 'aprobado',
    reference: 'TORD-4c39dc76ce3ed136',
    buyerName: 'Magali Villalba',
    amount: 15000,
    currency: 'ARS',
    createdAt: minutesAgo(30),
    emailHint: 'magali.villalba@gmail.com',
    mailIssue: { status: 'bounced', at: minutesAgo(29) },
    reinstatable: false,
    attendees: [person('Magali Villalba', '•••763', { gateCode: '8X3-JW2' })],
  },
  {
    id: 'all-b',
    kind: 'approved',
    status: 'aprobado',
    reference: 'TORD-b',
    buyerName: 'Familia Rearte',
    amount: 45000,
    currency: 'ARS',
    createdAt: minutesAgo(90),
    emailHint: 'camila.rearte@example.com',
    mailIssue: null,
    reinstatable: false,
    attendees: [
      person('Camila Rearte', '•••222', { gateCode: 'K4M-7QP', entered: true }),
      person('Juan Rearte', '•••223', { gateCode: 'P2Q-8RS', entered: true }),
      person('Perla Rearte', '•••224', { gateCode: 'T5V-1WX' }),
    ],
  },
  {
    id: 'all-c',
    kind: 'proof',
    status: 'pendiente',
    reference: 'TORD-c',
    buyerName: 'Lucas Maique',
    amount: 15000,
    currency: 'ARS',
    createdAt: minutesAgo(12),
    proofUploadedAt: minutesAgo(10),
    emailHint: 'maiquelucas@gmail.com',
    reinstatable: false,
    attendees: [person('Lucas Maique', '•••111', { ticketType: 'ENTRENADOR 1 DÍA' })],
  },
  {
    id: 'all-d',
    kind: 'online',
    status: 'creado',
    reference: 'TORD-d',
    buyerName: 'Rocío Basualdo',
    amount: 15000,
    currency: 'ARS',
    createdAt: minutesAgo(200),
    reinstatable: false,
    attendees: [person('Rocío Basualdo', '•••666')],
  },
  {
    id: 'all-e',
    kind: 'closed',
    status: 'cancelado',
    reference: 'TORD-e',
    buyerName: 'Sofía Ramírez',
    amount: 15000,
    currency: 'ARS',
    createdAt: minutesAgo(400),
    reinstatable: true,
    attendees: [person('Sofía Ramírez', '•••441')],
  },
]

const SUMMARY = {
  approved: 412,
  tickets: 538,
  entered: 301,
  pending: 25,
  closed: 37,
  mailIssues: 3,
}

const allArgs = {
  ...base,
  initialView: 'all',
  loadQueue: async (_slug, query, { view } = {}) => ({
    orders: view === 'all' ? ALL_ORDERS : ORDERS,
    dniStatus: null,
    summary: view === 'all' ? SUMMARY : null,
  }),
}

/** «Todas las entradas»: resumen del evento, filtros y todo lo vendido. */
export const TodasLasEntradas = { args: allArgs }

/** El mail rebotó: aviso, código de puerta para dictar y «Reenviar igual». */
export const TodasMailRebotado = {
  args: allArgs,
  play: async ({ canvasElement }) => {
    const canvas = page(canvasElement)
    ;(await canvas.findByRole('button', { name: /Magali Villalba/ })).click()
    await expect(
      await canvas.findByRole('button', { name: 'Copiar el código de puerta 8X3-JW2' }),
    ).toBeTruthy()
    await expect(canvas.getByRole('button', { name: 'Reenviar igual' })).toBeTruthy()
    // 13/12: compartir por WhatsApp es la acción principal con el mail rebotado.
    await expect(canvas.getByRole('button', { name: 'Compartir entrada' }).className).not.toContain(
      'btn--secondary',
    )
  },
}

/** Un grupo: quién ya entró y el código de cada uno. */
export const TodasGrupoConIngresos = {
  args: allArgs,
  play: async ({ canvasElement }) => {
    const canvas = page(canvasElement)
    ;(await canvas.findByRole('button', { name: /Camila Rearte/ })).click()
    await expect(
      await canvas.findByRole('button', { name: 'Copiar el código de puerta T5V-1WX' }),
    ).toBeTruthy()
  },
}

/**
 * 13/12: efectivo abandonado de alguien que ya pagó por transferencia. Se
 * marca «Ya tiene entrada», no muestra el monto a cobrar y no deja aprobar.
 */
export const YaTieneEntrada = {
  args: {
    ...base,
    loadQueue: async () => ({
      orders: [
        {
          id: 'o-dup',
          kind: 'cash',
          reference: 'TORD-EF01AB',
          buyerName: 'Persona Duplicada',
          amount: 15000,
          currency: 'ARS',
          proofUploadedAt: null,
          createdAt: minutesAgo(180),
          alreadyCovered: true,
          coveredBy: '…PAGA99',
          attendees: [{ name: 'Persona Duplicada', dniTail: '•••999', ticketType: 'PÚBLICO GENERAL 1 DÍA' }],
        },
        ...ORDERS,
      ],
      dniStatus: null,
    }),
  },
  play: async ({ canvasElement }) => {
    const screen = page(canvasElement)
    await userEvent.click(await screen.findByRole('button', { name: /Persona Duplicada/ }))
    await waitFor(() => expect(screen.getByRole('note')).toBeVisible())
    await expect(screen.getByRole('button', { name: /^Cobré/ })).toBeDisabled()
  },
}
