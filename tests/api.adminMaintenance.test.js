import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import {
  authHeaders,
  buildStaffUser,
  createPrismaDouble,
  loginStaff,
} from './integration/helpers/staffSession.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

const ENV = { AUTH_SECRET: 'admin-maintenance-test-secret', APP_URL: 'http://localhost:5173' }

function allRunners() {
  const ok = (value) => vi.fn().mockResolvedValue(value)
  return {
    paymentRecovery: ok({ recovered: 0 }),
    paymentRevalidation: ok({ summary: {} }),
    paymentOrderExpiry: ok({}),
    ticketReveal: ok({}),
    emailDispatch: ok({}),
    shopOrderExpiry: ok({ expired: 0 }),
    securityUserLifecycle: ok({}),
    auditLedgerSeal: ok({}),
    paymentProofRetention: ok({}),
    mercadoPagoOAuthRefresh: ok({ status: 'disabled' }),
    membershipRenewal: ok({}),
    domainMaintenance: ok({}),
  }
}

async function withApp({ role = 'admin_maximal', email, env = ENV, runners }, fn) {
  const staff = await buildStaffUser({ role, email })
  const target = listen(
    createApp({
      prisma: createPrismaDouble([staff]),
      supabaseAdmin: { kind: 'supabase-double' },
      jobRunners: runners,
      env,
    }),
  )
  try {
    const { cookie } = await loginStaff(target.url, { email: staff.email })
    const runOnce = () =>
      fetch(`${target.url}/api/admin-maintenance/run`, {
        method: 'POST',
        headers: authHeaders(cookie),
        body: '{}',
      })
    await fn({ target, runOnce })
  } finally {
    await target.close()
  }
}

describe('Tareas programadas disparadas desde el panel (sin CRON_SECRET)', () => {
  it('sin sesión no corre nada', async () => {
    const runners = allRunners()
    const target = listen(
      createApp({ prisma: createPrismaDouble([]), jobRunners: runners, env: ENV }),
    )
    try {
      const response = await fetch(`${target.url}/api/admin-maintenance/run`, {
        method: 'POST',
        headers: authHeaders(),
        body: '{}',
      })
      expect(response.status).toBe(401)
      expect(runners.paymentRecovery).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('una cuenta sin el permiso del panel no puede dispararlas', async () => {
    const runners = allRunners()
    await withApp(
      { role: 'operador_plu_arg', email: 'mant-operador@plu.test', runners },
      async ({ runOnce }) => {
        const response = await runOnce()
        expect(response.status).toBe(403)
        expect(runners.paymentRecovery).not.toHaveBeenCalled()
      },
    )
  })

  it('corre las tareas habilitadas una vez y respeta su intervalo y sus flags', async () => {
    const runners = allRunners()
    await withApp({ email: 'mant-admin@plu.test', runners }, async ({ runOnce }) => {
      const first = await runOnce()
      expect(first.status).toBe(200)
      const body = await first.json()
      const ran = Object.fromEntries(body.jobs.map((entry) => [entry.job, entry.status]))

      expect(ran['payment-recovery']).toBe('completed')
      expect(ran['payment-order-expiry']).toBe('completed')
      expect(ran['security-user-lifecycle']).toBe('completed')
      expect(ran['mercado-pago-oauth-refresh']).toBe('disabled')
      // Opt-in sin flag y fuera del cron: no corren.
      expect(ran['membership-renewal']).toBeUndefined()
      expect(ran['domain-maintenance']).toBeUndefined()
      expect(runners.membershipRenewal).not.toHaveBeenCalled()
      expect(runners.domainMaintenance).not.toHaveBeenCalled()
      // El resultado de cada tarea no sale al navegador.
      expect(JSON.stringify(body)).not.toContain('recovered')

      // Un segundo pulso enseguida no repite nada.
      const second = await (await runOnce()).json()
      expect(second.jobs).toEqual([])
      expect(runners.paymentRecovery).toHaveBeenCalledOnce()
    })
  })

  it('una tarea que falla no corta las demás', async () => {
    const runners = allRunners()
    runners.paymentRecovery = vi.fn().mockRejectedValue(new Error('Mercado Pago caído'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await withApp({ email: 'mant-falla@plu.test', runners }, async ({ runOnce }) => {
        const body = await (await runOnce()).json()
        const ran = Object.fromEntries(body.jobs.map((entry) => [entry.job, entry.status]))
        expect(ran['payment-recovery']).toBe('failed')
        expect(ran['payment-revalidation']).toBe('completed')
        expect(runners.emailDispatch).toHaveBeenCalledOnce()
      })
    } finally {
      error.mockRestore()
    }
  })

  it('el cron sigue cerrado sin CRON_SECRET aunque el panel ande', async () => {
    const runners = allRunners()
    const target = listen(createApp({ env: ENV, jobRunners: runners }))
    try {
      const response = await fetch(`${target.url}/api/internal/jobs/payment-recovery`)
      expect(response.status).toBe(503)
      expect(runners.paymentRecovery).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })
})

describe('Estado del sistema (GET /api/admin-maintenance/health)', () => {
  async function readHealth({ role, env = ENV }) {
    const staff = await buildStaffUser({ role })
    const target = listen(
      createApp({
        prisma: createPrismaDouble([staff]),
        supabaseAdmin: { kind: 'supabase-double' },
        jobRunners: allRunners(),
        env,
      }),
    )
    try {
      const { cookie } = await loginStaff(target.url, { email: staff.email })
      const response = await fetch(`${target.url}/api/admin-maintenance/health`, {
        headers: authHeaders(cookie),
      })
      return { status: response.status, body: await response.json() }
    } finally {
      await target.close()
    }
  }

  it('un administrador ve la foto; sin base legible cada parte sale vacía, sin romper', async () => {
    const { status, body } = await readHealth({ role: 'admin_maximal' })
    expect(status).toBe(200)
    expect(body).toMatchObject({
      database: null,
      jobs: null,
      transferProofs: null,
      scheduler: { cronSecretConfigured: false },
      alerts: [],
    })
  })

  it('dice si hay CRON_SECRET sin mostrar el valor', async () => {
    const { body } = await readHealth({ role: 'admin_maximal', env: { ...ENV, CRON_SECRET: 'secreto-de-prueba' } })
    expect(body.scheduler).toEqual({ cronSecretConfigured: true })
    expect(JSON.stringify(body)).not.toContain('secreto-de-prueba')
  })

  it('sin el permiso de auditoría responde 403', async () => {
    const { status } = await readHealth({ role: 'viewer_plu_usa' })
    expect(status).toBe(403)
  })
})
