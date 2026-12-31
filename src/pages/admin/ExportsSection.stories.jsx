import ExportsSection from './ExportsSection.jsx'
import { AdminPreviewShell } from './adminPreviewShell.jsx'

const EVENTS = [
  { id: 'e1', slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026', dateISO: '2026-12-12' },
  { id: 'e2', slug: 'barbell-submission', title: 'Barbell Submission', dateISO: '2026-11-20' },
]

const HISTORY = [
  {
    id: 'h1',
    action: 'memberships.roster_exported',
    actor: 'maximalstrengthcorp',
    createdAt: '2026-12-21T12:15:00Z',
    format: 'pdf',
    rows: 75,
  },
  {
    id: 'h2',
    action: 'dashboard.executive_report_exported',
    actor: 'maximalstrengthcorp',
    createdAt: '2026-12-20T19:40:00Z',
    format: 'pdf',
    period: '30d',
  },
  {
    id: 'h3',
    action: 'event.dashboard_exported',
    actor: 'plu.ops',
    createdAt: '2026-12-19T14:22:00Z',
    format: 'xlsx',
    rows: 184,
    eventSlug: 'pitbull-classic-2026',
  },
]

function mockPeopleCount() {
  const original = globalThis.fetch
  globalThis.fetch = async (input, init) =>
    String(input).includes('/api/exports/people')
      ? new Response(JSON.stringify({ total: 273 }), {
          headers: { 'Content-Type': 'application/json' },
        })
      : original(input, init)
  window.localStorage.removeItem('plu-admin-people-export')
  return () => {
    globalThis.fetch = original
  }
}

export default {
  title: 'Admin/Centro de Exportaciones',
  component: ExportsSection,
  beforeEach: mockPeopleCount,
  parameters: { layout: 'fullscreen' },
}

export const Completo = {
  render: () => (
    <AdminPreviewShell section="exports">
      <ExportsSection
        events={EVENTS}
        canExportAdmin
        canExportPluUsa
        onExportAdmin={() => {}}
        onExportPluUsa={() => {}}
        onExportLifters={() => {}}
        initialHistory={HISTORY}
      />
    </AdminPreviewShell>
  ),
}
