import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

const fetchSystemHealth = vi.fn()
vi.mock('../src/services/adminMaintenanceService.js', () => ({
  fetchSystemHealth: (...args) => fetchSystemHealth(...args),
}))

const { default: SystemStatusSection } = await import('../src/pages/admin/SystemStatusSection.jsx')

beforeAll(() => {
  window.matchMedia ??= (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })
})

afterEach(() => {
  cleanup()
  fetchSystemHealth.mockReset()
})

const now = new Date()
const minutesAgo = (minutes) => new Date(now.getTime() - minutes * 60_000).toISOString()

const HEALTHY = {
  checkedAt: now.toISOString(),
  database: { latencyMs: 120, connections: { used: 28, max: 60 } },
  scheduler: { cronSecretConfigured: true },
  transferProofs: { count: 0, oldestMinutes: null },
  mercadoPagoPending: { count: 0, oldestMinutes: null },
  qrMail: { count: 0, recent: [] },
  jobs: [
    {
      key: 'ticket-reveal',
      everyMinutes: 10,
      critical: true,
      state: 'ok',
      lastStatus: 'completed',
      lastTrigger: 'db',
      lastSuccessAt: minutesAgo(4),
      lastError: null,
    },
  ],
  alerts: [],
}

function renderSection() {
  return render(
    <I18nProvider>
      <SystemStatusSection />
    </I18nProvider>,
  )
}

function checkRow(name) {
  return screen.getByText(name, { selector: 'dt' }).closest('div')
}

describe('Estado del sistema', () => {
  it('todo en orden: ninguna alarma, cada chequeo en verde y las tareas con su nombre', async () => {
    fetchSystemHealth.mockResolvedValue(HEALTHY)
    renderSection()

    expect(await screen.findByRole('heading', { name: 'Todo en orden' })).toBeTruthy()
    expect(within(checkRow('Base de datos')).getByText('Responde en 120 ms · 28 de 60 conexiones').className).toContain('is-ok')
    expect(within(checkRow('Tareas automáticas')).getByText('Corren solas y al día').className).toContain('is-ok')
    expect(within(checkRow('Mails con el QR')).getByText('Todos entregados en las últimas 24 h').className).toContain('is-ok')
    expect(screen.getByText('Mandar el QR por mail')).toBeTruthy()
    expect(screen.getByText('Reloj de la base')).toBeTruthy()
  })

  it('con problemas: lista las alarmas y marca cada chequeo', async () => {
    fetchSystemHealth.mockResolvedValue({
      ...HEALTHY,
      scheduler: { cronSecretConfigured: false },
      transferProofs: { count: 3, oldestMinutes: 45 },
      qrMail: { count: 1, recent: [{ reference: 'TORD-abc', status: 'bounced', at: minutesAgo(30) }] },
      jobs: [{ ...HEALTHY.jobs[0], state: 'failing', lastStatus: 'failed', lastError: 'brevo caído' }],
      alerts: [
        { key: 'transfer_proofs', line: '3 transferencia(s) con foto sin revisar.' },
        { key: 'qr_mail:x', line: '1 mail(s) con QR no se entregaron.' },
      ],
    })
    renderSection()

    expect(await screen.findByRole('heading', { name: '2 para revisar' })).toBeTruthy()
    expect(screen.getByText('3 transferencia(s) con foto sin revisar.')).toBeTruthy()
    expect(within(checkRow('Transferencias con foto')).getByText(/3 esperando · la más vieja hace 45 min/).className).toContain('is-warn')
    expect(within(checkRow('Tareas automáticas')).getByText(/Falta CRON_SECRET/).className).toContain('is-warn')
    expect(within(checkRow('Mails con el QR')).getByText('1 sin entregar: TORD-abc').className).toContain('is-bad')
    expect(screen.getByText('brevo caído')).toBeTruthy()
  })

  it('sin el registro de tareas lo dice, y Actualizar vuelve a leer', async () => {
    fetchSystemHealth.mockResolvedValue({ ...HEALTHY, jobs: null })
    renderSection()

    expect(await screen.findAllByText('Falta aplicar la migración del registro de tareas')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }))
    await waitFor(() => expect(fetchSystemHealth).toHaveBeenCalledTimes(2))
  })

  it('si la lectura falla, avisa sin romper la pantalla', async () => {
    fetchSystemHealth.mockRejectedValue(new Error('La base de datos tardó en responder.'))
    renderSection()

    expect((await screen.findByRole('alert')).textContent).toContain('La base de datos tardó en responder.')
    expect(screen.getByRole('button', { name: 'Actualizar' }).disabled).toBe(false)
  })
})
