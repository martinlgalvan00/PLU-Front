import { expect, userEvent, waitFor, within } from 'storybook/test'
import MembershipShirtsPanel from './MembershipShirtsPanel.jsx'
import { AdminPreviewShell } from '../../pages/admin/adminPreviewShell.jsx'
import PeopleSection from '../../pages/admin/PeopleSection.jsx'

const PEOPLE = [
  ['Ana Torres', 'Strength Club', 'S', null],
  ['Bruno Díaz', 'Power House', 'XL', null],
  ['Carla Méndez', '', null, null],
  ['Diego Ferreyra', 'La Cápsula', '3XL', '2026-11-20T15:00:00Z'],
  ['Elena Sosa', 'Strength Club', 'M', null],
  ['Franco Ruiz', 'Saiyangym', 'L', '2026-11-22T15:00:00Z'],
  ['Gabriela Paz', 'Power House', 'M', null],
  ['Hernán Molina', 'La Cápsula', '4XL', null],
]

function buildRows() {
  return PEOPLE.map(([fullName, gym, size, deliveredAt], index) => ({
    athleteId: `ath-${index}`,
    fullName,
    documentId: String(30111222 + index * 1111),
    gym,
    memberCode: `PLU-ARG-2026-000000${10 + index}`,
    eligible: true,
    scheduled: index === 6,
    shirtId: size ? `shirt-${index}` : null,
    size,
    deliveredAt,
  }))
}

function buildMixedRows() {
  const rows = buildRows().map((row, index) => ({
    ...row,
    season: index % 3 === 0 ? '2027' : '2026',
  }))
  return [
    rows[0],
    { ...rows[0], season: '2026', shirtId: 'shirt-old', size: 'M', eligible: false },
    ...rows.slice(1),
  ]
}

const NO_SIZE = [
  ['Inés Vera', 0, false],
  ['Julián Castro', 1, false],
  ['Karen Ortiz', 0, true],
]

function buildReminderRows() {
  const extra = NO_SIZE.map(([fullName], index) => ({
    ...buildRows()[2],
    athleteId: `sin-talle-${index}`,
    fullName,
    memberCode: `PLU-ARG-2026-000000${30 + index}`,
  }))
  return [...buildRows(), ...extra]
}

const REMINDERS = {
  available: true,
  automatic: false,
  rows: [
    { athleteId: 'ath-2', season: '2026', sent: 2, lastSentAt: '2026-12-20T15:00:00Z' },
    ...NO_SIZE.map(([, sent, undeliverable], index) => ({
      athleteId: `sin-talle-${index}`,
      season: '2026',
      sent,
      lastSentAt: sent ? '2026-12-29T15:00:00Z' : null,
      undeliverable,
    })),
  ].map((row) => ({
    undeliverable: false,
    canSend: ['ath-2', 'sin-talle-0'].includes(row.athleteId),
    ...row,
  })),
}

function mockApi({
  available = true,
  rows = buildRows(),
  fail = false,
  mixed = false,
  reminders,
} = {}) {
  return () => {
    const original = globalThis.fetch
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
    globalThis.fetch = async (input, init = {}) => {
      const url = String(input)
      if (!url.includes('/membership-shirts')) return original(input, init)
      if (fail) return json({ error: 'Error' }, 400)
      if (init.method === 'POST') return json({ sent: 2, failed: 0, remaining: 0 })
      if (init.method === 'PUT') {
        const body = JSON.parse(init.body)
        const target = rows.find((row) => row.shirtId && url.includes(`/${row.shirtId}/`))
        return json({
          shirt: {
            id: target?.shirtId ?? 'shirt-new',
            season: body.season ?? target?.season ?? '2026',
            size: body.size,
            deliveredAt: body.delivered ? '2026-12-01T15:00:00Z' : null,
          },
        })
      }
      const allSeasons = mixed || url.includes('scope=all')
      return json({
        available,
        allSeasons,
        season: available && !allSeasons ? '2026' : null,
        seasons: available ? ['2027', '2026'] : [],
        rows: available ? rows : [],
        truncated: false,
        reminders,
      })
    }
    return () => {
      globalThis.fetch = original
    }
  }
}

// El aviso entra animado desde opacidad 0: recién aparecido todavía no es visible.
async function expectNotice(canvas, text) {
  const notice = await canvas.findByText(text)
  await waitFor(() => expect(notice).toBeVisible())
}

export default {
  title: 'Admin/MembershipShirtsPanel',
  component: MembershipShirtsPanel,
  args: { canManage: true, canExport: true, onBack: () => {} },
  beforeEach: mockApi(),
  decorators: [
    (Story) => (
      <AdminPreviewShell section="people">
        <PeopleSection
          navDriven
          activeTab="memberships"
          tabs={[
            { id: 'athletes', label: 'Atletas' },
            { id: 'memberships', label: 'Afiliaciones' },
          ]}
        >
          <Story />
        </PeopleSection>
      </AdminPreviewShell>
    ),
  ],
}

export const Padron = {}

export const Entregar = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const [deliver] = await canvas.findAllByRole('button', {
      name: 'Entregar la remera a Ana Torres',
    })
    await userEvent.click(deliver)
    await expectNotice(canvas, 'Remera S entregada a Ana Torres.')
  },
}

export const Avisos = { beforeEach: mockApi({ rows: buildReminderRows(), reminders: REMINDERS }) }

export const AvisarATodos = {
  beforeEach: mockApi({ rows: buildReminderRows(), reminders: REMINDERS }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Avisar por mail' }))
    await expect(canvas.getByRole('button', { name: 'Cancelar' })).toHaveFocus()
    await userEvent.click(canvas.getByRole('button', { name: 'Enviar mails' }))
    await expectNotice(canvas, 'Avisos enviados: 2.')
  },
}

export const TodasLasTemporadas = { beforeEach: mockApi({ rows: buildMixedRows(), mixed: true }) }

export const EntregarEnTodas = {
  beforeEach: mockApi({ rows: buildMixedRows(), mixed: true }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const [deliver] = await canvas.findAllByRole('button', {
      name: 'Entregar la remera a Ana Torres (2026)',
    })
    await userEvent.click(deliver)
    await expectNotice(canvas, 'Remera M entregada a Ana Torres (2026).')
    await expect(
      canvas.getAllByRole('button', { name: 'Entregar la remera a Ana Torres (2027)' })[0],
    ).toBeVisible()
  },
}

export const SoloLectura = { args: { canManage: false, canExport: false } }
export const Vacio = { beforeEach: mockApi({ rows: [] }) }
export const SinMigracion = { beforeEach: mockApi({ available: false }) }
export const ErrorDeCarga = { beforeEach: mockApi({ fail: true }) }
