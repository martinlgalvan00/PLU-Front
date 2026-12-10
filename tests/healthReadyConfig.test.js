import express from 'express'
import { describe, expect, it, vi } from 'vitest'
import { createHealthRoutes, missingProductionConfig } from '../server/routes/health.js'

const COMPLETE = {
  VERCEL_ENV: 'production',
  AUTH_SECRET: 'x',
  CRON_SECRET: 'x',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'x',
  BREVO_API_KEY: 'x',
  MERCADO_PAGO_ACCESS_TOKEN: 'x',
  MERCADO_PAGO_WEBHOOK_SECRET: 'x',
}

const healthyDeps = {
  getPrisma: () => ({ $queryRaw: async () => [{ value: 1 }] }),
  getSupabaseAdmin: () => ({
    from: () => ({ select: () => ({ limit: async () => ({ error: null }) }) }),
  }),
}

async function ready(env) {
  const app = express().use(createHealthRoutes({ ...healthyDeps, env }))
  const server = app.listen(0)
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/ready`)
    return { status: response.status, body: await response.json() }
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

describe('/ready y la configuración de producción', () => {
  it('fuera de producción no exige nada', () => {
    expect(missingProductionConfig({ VERCEL_ENV: 'preview' })).toEqual([])
    expect(missingProductionConfig({})).toEqual([])
  })

  it('en producción lista lo que falta, y con pagos simulados no pide Mercado Pago', () => {
    expect(missingProductionConfig(COMPLETE)).toEqual([])
    expect(missingProductionConfig({ ...COMPLETE, BREVO_API_KEY: ' ' })).toEqual(['BREVO_API_KEY'])
    // Sin CRON_SECRET las tareas las dispara el panel: no frena el /ready.
    expect(missingProductionConfig({ ...COMPLETE, CRON_SECRET: '' })).toEqual([])
    const { MERCADO_PAGO_ACCESS_TOKEN: _token, ...withoutMp } = COMPLETE
    expect(missingProductionConfig(withoutMp)).toEqual(['MERCADO_PAGO_ACCESS_TOKEN'])
    expect(missingProductionConfig({ ...withoutMp, PAYMENTS_MOCK: 'true' })).toEqual([])
  })

  it('una variable faltante da 503 sin decir cuál en la respuesta pública', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { status, body } = await ready({ ...COMPLETE, BREVO_API_KEY: '' })

    expect(status).toBe(503)
    expect(body).toMatchObject({ status: 'not_ready', failing: ['config'] })
    expect(body.checks).toEqual({ prisma: true, supabase: true, config: false })
    expect(JSON.stringify(body)).not.toContain('BREVO_API_KEY')
    expect(error).toHaveBeenCalledWith('[ready] config: faltan variables', 'BREVO_API_KEY')
    error.mockRestore()
  })

  it('con todo cargado responde 200', async () => {
    const { status, body } = await ready(COMPLETE)
    expect(status).toBe(200)
    expect(body.checks.config).toBe(true)
  })
})
