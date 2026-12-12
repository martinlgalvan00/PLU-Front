import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { claimJob, finishJob, readJobRuns } from '../server/lib/jobRuns.js'

/**
 * Supabase mínimo para `job_runs`: guarda las filas en memoria y aplica el
 * UPDATE condicional de la reserva (null o anterior al corte).
 */
function jobRunsDouble({ failWith = null } = {}) {
  const rows = new Map()
  const writes = []
  const client = {
    rows,
    writes,
    from(table) {
      expect(table).toBe('job_runs')
      return {
        upsert: async (row) => {
          if (failWith) return { error: failWith }
          if (!rows.has(row.job_key)) rows.set(row.job_key, { job_key: row.job_key, last_started_at: null })
          return { error: null }
        },
        update(patch) {
          const filters = {}
          const chain = {
            eq: (_column, value) => ((filters.key = value), chain),
            or: (expression) => ((filters.cutoff = expression.split('lte.')[1]), chain),
            select: async () => {
              const row = rows.get(filters.key)
              const free = !row?.last_started_at || row.last_started_at <= filters.cutoff
              if (!row || !free) return { data: [], error: null }
              Object.assign(row, patch)
              writes.push({ key: filters.key, ...patch })
              return { data: [{ job_key: filters.key }], error: null }
            },
            then: (resolve) => {
              const row = rows.get(filters.key)
              if (row) Object.assign(row, patch)
              writes.push({ key: filters.key, ...patch })
              resolve({ error: null })
            },
          }
          return chain
        },
        select: async () => ({ data: [...rows.values()], error: null }),
      }
    },
  }
  return client
}

const at = (iso) => new Date(iso)

describe('registro de tareas programadas (job_runs)', () => {
  it('reserva la corrida y la segunda instancia, dentro del intervalo, no corre', async () => {
    const client = jobRunsDouble()
    const first = await claimJob(client, { key: 'ticket-reveal', everyMs: 600_000, trigger: 'db', now: at('2026-12-12T21:00:00Z') })
    const second = await claimJob(client, { key: 'ticket-reveal', everyMs: 600_000, trigger: 'panel', now: at('2026-12-12T21:03:00Z') })
    const later = await claimJob(client, { key: 'ticket-reveal', everyMs: 600_000, trigger: 'panel', now: at('2026-12-12T21:11:00Z') })
    expect([first, second, later]).toEqual([true, false, true])
    expect(client.rows.get('ticket-reveal')).toMatchObject({ last_status: 'running', last_trigger: 'panel' })
  })

  it('sin tabla o sin cliente corre igual (null), como antes del registro', async () => {
    const broken = jobRunsDouble({ failWith: { message: 'relation "job_runs" does not exist' } })
    expect(await claimJob(broken, { key: 'ticket-reveal', everyMs: 1, trigger: 'db' })).toBeNull()
    expect(await claimJob({ kind: 'supabase-double' }, { key: 'ticket-reveal', everyMs: 1, trigger: 'db' })).toBeNull()
    expect(await readJobRuns(null)).toBeNull()
  })

  it('una corrida exitosa marca el último éxito; una fallida guarda el error corto', async () => {
    const client = jobRunsDouble()
    await claimJob(client, { key: 'email-dispatch', everyMs: 0, trigger: 'db' })
    await finishJob(client, { key: 'email-dispatch', status: 'completed', now: at('2026-12-12T21:00:00Z') })
    expect(client.rows.get('email-dispatch')).toMatchObject({ last_status: 'completed', last_success_at: '2026-12-12T21:00:00.000Z', last_error: null })
    await finishJob(client, { key: 'email-dispatch', status: 'failed', error: new Error('x'.repeat(400)), now: at('2026-12-12T21:10:00Z') })
    const row = client.rows.get('email-dispatch')
    expect(row).toMatchObject({ last_status: 'failed', last_success_at: '2026-12-12T21:00:00.000Z' })
    expect(row.last_error).toHaveLength(300)
  })
})

describe('GET /api/internal/jobs/due (reloj de la base)', () => {
  const SECRET = 'secret-for-tests'
  function listen(app) {
    const server = app.listen(0)
    const { port } = server.address()
    return { url: `http://127.0.0.1:${port}`, close: () => new Promise((resolve) => server.close(resolve)) }
  }
  const call = (target, secret = SECRET) =>
    fetch(`${target.url}/api/internal/jobs/due`, { headers: { Authorization: `Bearer ${secret}` } })

  it('sin CRON_SECRET no existe, y con un secreto equivocado no corre nada', async () => {
    const paymentRecovery = vi.fn()
    const closed = listen(createApp({ env: {}, jobRunners: { paymentRecovery } }))
    const open = listen(createApp({ env: { CRON_SECRET: SECRET }, jobRunners: { paymentRecovery } }))
    try {
      expect((await call(closed)).status).toBe(503)
      expect((await call(open, 'otro')).status).toBe(401)
      expect(paymentRecovery).not.toHaveBeenCalled()
    } finally {
      await closed.close()
      await open.close()
    }
  })

  it('corre las tareas que tocan, deja el registro y saltea las que otra instancia ya corrió', async () => {
    const client = jobRunsDouble()
    // La recuperación de pagos corrió hace un minuto en otra instancia.
    client.rows.set('payment-recovery', { job_key: 'payment-recovery', last_started_at: new Date(Date.now() - 60_000).toISOString() })
    const ok = (value) => vi.fn().mockResolvedValue(value)
    const runners = {
      paymentRecovery: ok({}),
      paymentRevalidation: ok({}),
      paymentOrderExpiry: ok({}),
      ticketReveal: ok({ sent: 1 }),
      ticketOrderReminder: ok({}),
      emailDispatch: vi.fn().mockRejectedValue(new Error('brevo caído')),
      shopOrderExpiry: ok({}),
      securityUserLifecycle: ok({}),
      auditLedgerSeal: ok({}),
      paymentProofRetention: ok({}),
      mercadoPagoOAuthRefresh: ok({ status: 'disabled' }),
      membershipRenewal: ok({}),
      domainMaintenance: ok({}),
    }
    const target = listen(createApp({ env: { CRON_SECRET: SECRET }, supabaseAdmin: client, jobRunners: runners }))
    try {
      const response = await call(target)
      const body = await response.json()
      expect(response.status).toBe(200)
      expect(runners.paymentRecovery).not.toHaveBeenCalled()
      expect(runners.ticketReveal).toHaveBeenCalledOnce()
      // Sólo-cron no corre por acá.
      expect(runners.domainMaintenance).not.toHaveBeenCalled()
      expect(body.jobs).toEqual(
        expect.arrayContaining([
          { job: 'ticket-reveal', status: 'completed' },
          { job: 'email-dispatch', status: 'failed' },
        ]),
      )
      expect(client.rows.get('ticket-reveal')).toMatchObject({ last_status: 'completed', last_trigger: 'db' })
      expect(client.rows.get('email-dispatch')).toMatchObject({ last_status: 'failed', last_error: 'brevo caído' })
    } finally {
      await target.close()
    }
  })
})
