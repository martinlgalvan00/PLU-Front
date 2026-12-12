import { describe, expect, it, vi } from 'vitest'
import { runOpsWatchdogJob } from '../server/jobs/opsWatchdogJob.js'
import { describeJobs, opsAlerts, OPS_THRESHOLDS } from '../server/modules/ops/opsHealth.js'
import { jobSchedule } from '../server/routes/internalJobs.js'

const NOW = new Date('2026-12-12T21:30:00Z')
const ago = (minutes) => new Date(NOW.getTime() - minutes * 60_000).toISOString()

const quiet = {
  transferProofs: { count: 0, oldestMinutes: null },
  mercadoPagoPending: { count: 0, oldestMinutes: null },
  qrMail: { count: 0, recent: [] },
  database: { latencyMs: 40, connections: { used: 28, max: 60 } },
  jobs: [],
}

describe('alarmas operativas: umbrales', () => {
  it('todo en orden no dispara nada', () => {
    expect(opsAlerts(quiet)).toEqual([])
  })

  it('una foto de transferencia sin revisar avisa recién a los 20 minutos', () => {
    const early = { ...quiet, transferProofs: { count: 2, oldestMinutes: OPS_THRESHOLDS.transferProofMinutes - 1 } }
    const late = { ...quiet, transferProofs: { count: 2, oldestMinutes: 45 } }
    expect(opsAlerts(early)).toEqual([])
    expect(opsAlerts(late)).toEqual([expect.objectContaining({ key: 'transfer_proofs', line: expect.stringMatching(/2 transferencia.*45 min/) })])
  })

  it('pagos de Mercado Pago trabados, mails con QR sin entregar y la base cerca del límite', () => {
    const keys = opsAlerts({
      ...quiet,
      mercadoPagoPending: { count: 1, oldestMinutes: 90 },
      qrMail: { count: 1, recent: [{ reference: 'TORD-x', status: 'bounced', at: ago(5) }] },
      database: { latencyMs: 40, connections: { used: 50, max: 60 } },
    }).map((alert) => alert.key)
    expect(keys).toEqual(['mercado_pago_pending', expect.stringMatching(/^qr_mail:[0-9a-f]{12}$/), 'db_connections'])
  })

  it('una tarea crítica que falló o está atrasada avisa; una no crítica no', () => {
    const alerts = opsAlerts({
      ...quiet,
      jobs: [
        { key: 'ticket-reveal', critical: true, state: 'failing', lastError: 'brevo caído' },
        { key: 'payment-recovery', critical: true, state: 'late' },
        { key: 'shop-order-expiry', critical: false, state: 'late' },
      ],
    })
    expect(alerts).toEqual([
      expect.objectContaining({ key: 'jobs:payment-recovery,ticket-reveal', line: expect.stringMatching(/ticket-reveal \(falló: brevo caído\)/) }),
    ])
  })
})

describe('estado de las tareas desde job_runs', () => {
  const schedule = [
    { key: 'ticket-reveal', everyMs: 10 * 60_000, enabled: true },
    { key: 'payment-recovery', everyMs: 10 * 60_000, enabled: true },
    { key: 'email-dispatch', everyMs: 10 * 60_000, enabled: true },
    { key: 'membership-renewal', everyMs: 6 * 3_600_000, enabled: false },
    { key: 'domain-maintenance', everyMs: 0, enabled: true, cronOnly: true },
  ]
  it('ok, atrasada (más de 3 intervalos o 30 min), fallando y sin registro', () => {
    const runs = new Map([
      ['ticket-reveal', { last_status: 'completed', last_success_at: ago(12) }],
      ['payment-recovery', { last_status: 'completed', last_success_at: ago(31) }],
      ['email-dispatch', { last_status: 'failed', last_success_at: ago(5), last_error: 'x' }],
    ])
    const states = Object.fromEntries(describeJobs(schedule, runs, NOW).map((job) => [job.key, job.state]))
    expect(states).toEqual({ 'ticket-reveal': 'ok', 'payment-recovery': 'late', 'email-dispatch': 'failing' })
  })

  it('el calendario real incluye las alarmas cada 5 minutos', () => {
    expect(jobSchedule({})).toEqual(expect.arrayContaining([
      { key: 'ops-watchdog', everyMs: 5 * 60_000, cronOnly: false, enabled: true },
    ]))
  })
})

describe('mail de alarmas', () => {
  const recipients = [{ id: 'u1', email: 'admin-uno@plu.test' }, { id: 'u2', email: 'admin-dos@plu.test' }]

  it('sin alarmas no lee destinatarios ni manda nada', async () => {
    const send = vi.fn()
    const listRecipients = vi.fn()
    const result = await runOpsWatchdogJob({ readHealth: async () => quiet, listRecipients, send, now: NOW })
    expect(result).toEqual({ alerts: 0, sent: 0 })
    expect(listRecipients).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it('un mail por admin con todas las alarmas; la misma situación en la misma hora repite la clave', async () => {
    const send = vi.fn().mockResolvedValue({})
    const health = { ...quiet, transferProofs: { count: 3, oldestMinutes: 50 }, mercadoPagoPending: { count: 1, oldestMinutes: 70 } }
    const run = (now) =>
      runOpsWatchdogJob({ readHealth: async () => health, listRecipients: async () => recipients, send, now, appUrl: 'https://plu.test' })
    const result = await run(NOW)
    expect(result).toMatchObject({ alerts: 2, sent: 2 })
    const [type, input] = send.mock.calls[0]
    expect(type).toBe('admin_notification')
    expect(input).toMatchObject({
      to: 'admin-uno@plu.test',
      idempotencyKey: 'email:ops-alert:mercado_pago_pending@2026-12-12T21+transfer_proofs@2026-12-12T21:u1',
      params: expect.objectContaining({ actionUrl: 'https://plu.test/acceder' }),
    })
    expect(input.params.message).toMatch(/3 transferencia/)
    expect(input.params.message).toMatch(/Mercado Pago/)
    await run(new Date('2026-12-12T21:55:00Z'))
    expect(send.mock.calls[2][1].idempotencyKey).toBe(input.idempotencyKey)
  })

  it('sin administradores activos no manda nada y lo dice', async () => {
    const send = vi.fn()
    const result = await runOpsWatchdogJob({
      readHealth: async () => ({ ...quiet, transferProofs: { count: 1, oldestMinutes: 30 } }),
      listRecipients: async () => [],
      send,
      now: NOW,
    })
    expect(result).toMatchObject({ alerts: 1, sent: 0, skipped: 'no_recipients' })
    expect(send).not.toHaveBeenCalled()
  })

  it('un mail con QR que rebotó avisa una vez, no cada hora', async () => {
    const send = vi.fn().mockResolvedValue({})
    const health = { ...quiet, qrMail: { count: 1, recent: [{ reference: 'TORD-x', status: 'bounced', at: ago(30) }] } }
    const run = (now) => runOpsWatchdogJob({ readHealth: async () => health, listRecipients: async () => recipients.slice(0, 1), send, now })
    await run(NOW)
    await run(new Date('2026-12-13T03:30:00Z'))
    expect(send.mock.calls[0][1].idempotencyKey).toBe(send.mock.calls[1][1].idempotencyKey)
  })
})
