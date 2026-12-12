import { expect, within } from 'storybook/test'
import SystemStatusSection from './SystemStatusSection.jsx'
import { AdminPreviewShell, installAdminMockApi } from './adminPreviewShell.jsx'

/**
 * Estado del sistema dentro del shell real, con el endpoint interceptado.
 * Orden de lectura: si hay algo para revisar, cada chequeo en una línea y
 * las tareas automáticas.
 */

export default {
  title: 'Admin/Estado del sistema',
  parameters: { layout: 'fullscreen' },
}

const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString()

const job = (key, everyMinutes, overrides = {}) => ({
  key,
  everyMinutes,
  critical: true,
  state: 'ok',
  lastStatus: 'completed',
  lastTrigger: 'db',
  lastStartedAt: minutesAgo(3),
  lastSuccessAt: minutesAgo(3),
  lastError: null,
  ...overrides,
})

const HEALTHY = {
  checkedAt: new Date().toISOString(),
  database: { latencyMs: 140, connections: { used: 28, max: 60 } },
  scheduler: { cronSecretConfigured: true },
  transferProofs: { count: 0, oldestMinutes: null },
  mercadoPagoPending: { count: 0, oldestMinutes: null },
  qrMail: { count: 0, recent: [] },
  jobs: [
    job('payment-recovery', 10),
    job('ticket-reveal', 10),
    job('payment-order-expiry', 3),
    job('ticket-order-reminder', 10),
    job('ops-watchdog', 5, { critical: false }),
    job('email-dispatch', 10),
    job('audit-ledger-seal', 60, { critical: false, lastSuccessAt: minutesAgo(40) }),
  ],
  alerts: [],
}

const ATTENTION = {
  ...HEALTHY,
  database: { latencyMs: 1900, connections: { used: 51, max: 60 } },
  scheduler: { cronSecretConfigured: false },
  transferProofs: { count: 3, oldestMinutes: 47 },
  qrMail: { count: 1, recent: [{ reference: 'TORD-4c39dc76ce3ed136', status: 'bounced', at: minutesAgo(90) }] },
  jobs: HEALTHY.jobs.map((item) =>
    item.key === 'ticket-reveal'
      ? { ...item, state: 'failing', lastStatus: 'failed', lastTrigger: 'panel', lastError: 'Brevo respondió 502' }
      : item,
  ),
  alerts: [
    {
      key: 'transfer_proofs',
      line: '3 transferencia(s) con foto sin revisar; la más vieja espera hace 47 min. Se aprueban desde «Aprobar QRs» del puesto o Cobros → Entradas.',
    },
    {
      key: 'qr_mail:abc',
      line: '1 mail(s) con QR no se entregaron en las últimas 24 h: TORD-4c39dc76ce3ed136 (bounced). Corregí el mail del comprador y reenviá desde la compra.',
    },
    { key: 'jobs:ticket-reveal', line: 'Tareas programadas sin correr bien: ticket-reveal (falló: Brevo respondió 502).' },
  ],
}

function Screen() {
  return (
    <AdminPreviewShell section="system-status">
      <SystemStatusSection />
    </AdminPreviewShell>
  )
}

export const TodoEnOrden = {
  beforeEach: () => installAdminMockApi({ systemHealth: HEALTHY }),
  render: () => <Screen />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('heading', { name: 'Todo en orden' })).toBeTruthy()
    await expect(canvas.getByText('Mandar el QR por mail')).toBeTruthy()
  },
}

export const ParaRevisar = {
  beforeEach: () => installAdminMockApi({ systemHealth: ATTENTION }),
  render: () => <Screen />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('heading', { name: '3 para revisar' })).toBeTruthy()
    await expect(canvas.getByText(/Falta CRON_SECRET/)).toBeTruthy()
    await expect(canvas.getByText('Brevo respondió 502')).toBeTruthy()
  },
}
