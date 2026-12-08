import { expect, userEvent, waitFor, within } from 'storybook/test'
import SearchableTicketWallets from './SearchableTicketWallets.jsx'

const pitbull = {
  title: 'Pitbull Classic 2026',
  slug: 'pitbull-classic-2026',
  date: '12 de diciembre',
  venue: 'Maximal Strength Club',
}
const copa = {
  title: 'Copa Otoño 2027',
  slug: 'copa-otono-2027',
  date: '18 de abril',
  venue: 'Club Atlético River',
}

const day1 = [{ label: 'Día 1', date: '2026-12-12', dayIndex: 0 }]

function live(id, event, overrides = {}) {
  return {
    id,
    attendeeName: 'Camila Rearte',
    attendeeDni: '30111222',
    ticketCode: `TCK-${id}`,
    gateCode: 'K7M-2QD',
    qrToken: `00000000-0000-4000-8000-0000000000${String(id.length).padStart(2, '0')}`,
    credentialState: 'live',
    status: 'pagada',
    eventSlug: event.slug,
    eventTitle: event.title,
    accessDays: day1,
    bundleId: id,
    isPrimaryCredential: true,
    ticketTypeName: 'PÚBLICO GENERAL 1 DÍA',
    credentialScopes: ['gate_tickets'],
    ...overrides,
  }
}

const wallets = [
  {
    key: 'pitbull',
    event: pitbull,
    order: { status: 'aprobado' },
    tickets: [
      live('fam-1', pitbull, { ticketCode: 'TCK-00021', gateCode: 'R8T-2WX' }),
      live('fam-2', pitbull, {
        attendeeName: 'Juan Rearte',
        attendeeDni: '28123456',
        ticketCode: 'TCK-00022',
        gateCode: 'K7W-3PN',
        qrToken: '00000000-0000-4000-8000-000000000022',
      }),
      live('fam-3', pitbull, {
        attendeeName: 'Sofía Núñez',
        attendeeDni: '41222333',
        ticketCode: 'TCK-00023',
        gateCode: 'H6N-4KV',
        qrToken: '00000000-0000-4000-8000-000000000023',
      }),
      live('fam-4', pitbull, {
        attendeeName: 'José Rearte',
        attendeeDni: '27888999',
        ticketCode: 'TCK-00024',
        gateCode: 'M2P-8RT',
        qrToken: '00000000-0000-4000-8000-000000000024',
      }),
    ],
  },
  {
    key: 'copa',
    event: copa,
    order: { status: 'aprobado' },
    tickets: [
      live('copa-1', copa, {
        ticketCode: 'TCK-00101',
        gateCode: 'Z9Q-1LM',
        qrToken: '00000000-0000-4000-8000-000000000101',
        accessDays: [{ label: 'Día 1', date: '2027-04-18', dayIndex: 0 }],
      }),
    ],
  },
]

export default {
  title: 'Cuenta/Mis entradas: búsqueda',
  component: SearchableTicketWallets,
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 760 }}>
        <Story />
      </div>
    ),
  ],
  args: { wallets, className: 'account-tickets__list' },
}

/** Cinco entradas en dos eventos: el buscador aparece arriba con el total. */
export const Todas = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('searchbox', { name: 'Buscar entradas' })).toBeVisible()
    await expect(canvas.getByText('5 entradas')).toBeVisible()
  },
}

/** Un nombre en dos eventos: quedan las dos billeteras, con el nombre marcado. */
export const PorNombre = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.type(canvas.getByRole('searchbox', { name: 'Buscar entradas' }), 'camila')
    await expect(await canvas.findByText('2 entradas en 2 eventos')).toBeVisible()
    await expect(canvas.getAllByText('Copa Otoño 2027').length).toBeGreaterThan(0)
  },
}

/** Por código de puerta, escrito sin guion. */
export const PorCodigo = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.type(canvas.getByRole('searchbox', { name: 'Buscar entradas' }), 'h6n4kv')
    await expect(await canvas.findByText('1 entrada')).toBeVisible()
  },
}

/** Apellido compartido: la lista para repartir baja las tres en un PDF. */
export const PorApellido = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.type(
      canvas.getByRole('searchbox', { name: 'Buscar entradas' }),
      'rearte pitbull',
    )
    await expect(await canvas.findByText('3 entradas')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Las 3 entradas en un PDF' })).toBeVisible()
  },
}

/** Sin resultados: lo dice y ofrece volver a todas; Escape también limpia. */
export const SinResultados = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const field = canvas.getByRole('searchbox', { name: 'Buscar entradas' })
    await userEvent.type(field, 'zzz')
    const empty = await canvas.findByText('Ninguna entrada coincide')
    // Entra con un fundido corto: se espera a que termine.
    await waitFor(() => expect(empty).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await expect(field).toHaveValue('')
    await expect(await canvas.findByText('5 entradas')).toBeVisible()
  },
}

/** La fila abre el pase de esa persona; la lista de resultados va arriba. */
export const VerDesdeResultados = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.type(canvas.getByRole('searchbox', { name: 'Buscar entradas' }), 'rearte')
    const results = await canvas.findByRole('region', { name: 'Entradas encontradas' })
    await expect(within(results).getAllByRole('listitem')).toHaveLength(4)
    await userEvent.click(
      within(results).getByRole('button', { name: 'Ver la entrada de José Rearte' }),
    )
    // La billetera entra con un fundido corto: se espera a que termine.
    const chip = await canvas.findByRole('button', { name: /José Rearte/, pressed: true })
    await waitFor(() => expect(chip).toBeVisible())
  },
}
