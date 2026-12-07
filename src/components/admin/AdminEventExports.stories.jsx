import { expect, userEvent, within } from 'storybook/test'
import AdminEventExports from './AdminEventExports.jsx'
import { AdminPreviewShell } from '../../pages/admin/adminPreviewShell.jsx'

/**
 * Exportación de participantes del evento. El endpoint se intercepta a nivel
 * `fetch` para recorrer el camino real del panel (datos de ejemplo).
 */

export default {
  title: 'Admin/Evento/Exportar participantes',
  component: AdminEventExports,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <AdminPreviewShell section="events">
        <div style={{ maxWidth: 1040, margin: '0 auto', padding: '24px 16px' }}>
          <Story />
        </div>
      </AdminPreviewShell>
    ),
  ],
}

const FIRST = [
  'Martina',
  'Juan',
  'Lucía',
  'Bruno',
  'Ana',
  'Tomás',
  'Sofía',
  'Nicolás',
  'Valentina',
  'Ángel',
]
const LAST = [
  'Gómez',
  'Pérez',
  'Paz',
  'Sosa',
  'Torres',
  'Ruiz',
  'Díaz',
  'Romero',
  'Álvarez',
  'Benítez',
]
const CATEGORIES = ['Raw −63 kg', 'Raw −72 kg', 'Raw −83 kg', 'Equipped −93 kg']

function rows() {
  return Array.from({ length: 48 }, (_, index) => {
    const athlete = index % 3 !== 2
    const name = `${FIRST[index % FIRST.length]} ${LAST[(index * 7) % LAST.length]}`
    const checked = index % 4 === 0
    return athlete
      ? {
          kind: 'athlete',
          id: `r${index}`,
          ref: `INS-${String(index).padStart(8, '0')}`,
          name,
          docSuffix: String(1000 + index * 37).slice(-4),
          status: index % 5 === 0 ? 'pendiente_pago' : 'confirmada',
          division: 'Open',
          category: CATEGORIES[index % CATEGORIES.length],
          day: 'Sábado',
          firstCheckInAt: checked ? '2026-12-12T11:05:00.000Z' : null,
          gate: checked ? 'Puerta 1' : null,
          entries: checked ? 1 : 0,
        }
      : {
          kind: 'spectator',
          id: `t${index}`,
          ref: `TCK-${String(index).padStart(5, '0')}`,
          name,
          docSuffix: String(2000 + index * 53).slice(-4),
          status: index % 7 === 0 ? 'cancelada' : 'pagada',
          ticketType: index % 2 ? 'General' : 'VIP',
          firstCheckInAt: checked ? '2026-12-12T12:40:00.000Z' : null,
          gate: checked ? 'Puerta 2' : null,
          entries: checked ? 1 : 0,
        }
  })
}

function mockExport(status, body) {
  const original = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = String(typeof input === 'string' ? input : (input?.url ?? ''))
    if (url.includes('/api/exports/events/')) {
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return original(input, init)
  }
  return () => {
    globalThis.fetch = original
  }
}

const snapshot = (over = {}) => ({
  event: { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' },
  dataset: 'participants',
  cutoff: '2026-12-12T14:02:00.000Z',
  total: 48,
  truncated: false,
  rows: rows(),
  ...over,
})

export const Abierto = {
  args: { eventSlug: 'pitbull-classic-2026' },
  beforeEach: () => mockExport(200, snapshot()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Abrir exportaciones' }))
    await expect(await canvas.findByText('48 de 48 registros')).toBeVisible()
    await userEvent.selectOptions(canvas.getByLabelText('Recorte'), 'not_accredited')
    await expect(await canvas.findByText(/de 48 registros/)).toBeVisible()
  },
}

export const Cortado = {
  args: { eventSlug: 'pitbull-classic-2026' },
  beforeEach: () => mockExport(200, snapshot({ total: 26500, truncated: true })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Abrir exportaciones' }))
    await expect(await canvas.findByRole('alert')).toHaveTextContent('26500')
  },
}

export const SinMigracion = {
  args: { eventSlug: 'pitbull-classic-2026' },
  beforeEach: () =>
    mockExport(503, {
      error: 'Las exportaciones todavía no están habilitadas.',
      code: 'EXPORTS_UNAVAILABLE',
    }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Abrir exportaciones' }))
    await expect(await canvas.findByText(/todavía no están habilitadas en esta base/)).toBeVisible()
  },
}
