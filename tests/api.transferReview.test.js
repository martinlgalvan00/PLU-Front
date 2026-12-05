import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import {
  authHeaders,
  buildStaffUser,
  createPrismaDouble,
  loginStaff,
} from './integration/helpers/staffSession.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * Revisión de transferencias (20271212100000): cancelar una orden abierta,
 * marcar el comprobante como falso, anular una aprobación y el contexto de
 * revisión que se pide al abrir el diálogo. Las guardas de negocio viven en las
 * RPC (probadas contra Postgres local); acá se fija el contrato HTTP: qué RPC se
 * llama con qué argumentos, qué se valida antes y cómo vuelve un error de guarda.
 */
const ORDER = '55555555-5555-4555-8555-555555555551'
const OTHER = '55555555-5555-4555-8555-555555555552'
const SHA = 'b'.repeat(64)

function createSupabase({ rpcResults = {}, proofBytes = 'comprobante-png' } = {}) {
  const tables = {
    athlete_payment_orders: [
      {
        id: ORDER,
        organization_id: '00000000-0000-4000-8000-000000000001',
        concept: 'membership',
        method: 'manual_link',
        status: 'validacion_manual',
        amount: 30000,
        currency: 'ARS',
      },
    ],
  }
  const rpc = vi.fn(async (name) => {
    const result = rpcResults[name]
    if (typeof result === 'function') return result()
    return result ?? { data: { order: { id: ORDER, status: 'cancelado' }, duplicate: false }, error: null }
  })
  // Forma del Blob que devuelve supabase-js en Node (el Blob de jsdom no trae arrayBuffer).
  const bytes = Buffer.from(proofBytes)
  const download = vi.fn(async () => ({
    data: { size: bytes.length, arrayBuffer: async () => bytes },
    error: null,
  }))
  const from = vi.fn((name) => {
    let rows = [...(tables[name] ?? [])]
    const query = {
      select: () => query,
      order: () => query,
      limit: () => query,
      insert: () => query,
      upsert: () => query,
      update: () => query,
      eq: (column, value) => ((rows = rows.filter((row) => String(row[column]) === String(value))), query),
      in: (column, values) => ((rows = rows.filter((row) => values.includes(row[column]))), query),
      not: () => query,
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      single: async () => ({ data: rows[0] ?? null, error: null }),
      then: (resolve, reject) => Promise.resolve({ data: rows, error: null }).then(resolve, reject),
    }
    return query
  })
  return {
    client: { from, rpc, storage: { from: () => ({ download }) } },
    rpc,
    download,
  }
}

async function setup(options) {
  const user = await buildStaffUser({ email: 'finanzas@plu.test' })
  const supabase = createSupabase(options)
  const target = listen(
    createApp({ prisma: createPrismaDouble([user]), supabaseAdmin: supabase.client }),
  )
  const { cookie } = await loginStaff(target.url, { email: user.email })
  supabase.rpc.mockClear()
  return { target, cookie, supabase }
}

async function call(ctx, method, path, body) {
  const response = await fetch(`${ctx.target.url}${path}`, {
    method,
    headers: authHeaders(ctx.cookie),
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try {
    json = await response.json()
  } catch {
    // sin cuerpo JSON
  }
  return { status: response.status, body: json }
}

const rpcCall = (ctx, name) => ctx.supabase.rpc.mock.calls.find(([called]) => called === name)

describe('acciones de revisión sobre una orden de atleta', () => {
  it('cancelar llama a la RPC con el motivo y quién lo hizo', async () => {
    const ctx = await setup()
    try {
      const result = await call(ctx, 'POST', `/api/athletes/admin/payment-orders/${ORDER}/cancel`, {
        reason: '  Orden duplicada  ',
      })
      expect(result.status, JSON.stringify(result.body)).toBe(200)
      const [, args] = rpcCall(ctx, 'staff_cancel_athlete_payment_order')
      expect(args).toMatchObject({ p_order_id: ORDER, p_reason: 'Orden duplicada' })
      expect(args.p_actor).toContain('finanzas@plu.test')
    } finally {
      await ctx.target.close()
    }
  })

  it('marcar el comprobante como falso usa su propia RPC', async () => {
    const ctx = await setup()
    try {
      const result = await call(
        ctx,
        'POST',
        `/api/athletes/admin/payment-orders/${ORDER}/flag-proof`,
        { reason: 'Captura adulterada' },
      )
      expect(result.status, JSON.stringify(result.body)).toBe(200)
      expect(rpcCall(ctx, 'staff_flag_athlete_payment_proof')[1]).toMatchObject({
        p_order_id: ORDER,
        p_reason: 'Captura adulterada',
      })
    } finally {
      await ctx.target.close()
    }
  })

  it('anular una aprobación pasa la marca de comprobante falso solo si se pidió', async () => {
    const ctx = await setup()
    try {
      await call(ctx, 'POST', `/api/athletes/admin/payment-orders/${ORDER}/revoke-approval`, {
        reason: 'La plata nunca llegó',
        flagProof: true,
      })
      await call(ctx, 'POST', `/api/athletes/admin/payment-orders/${ORDER}/revoke-approval`, {
        reason: 'La plata nunca llegó',
      })
      const calls = ctx.supabase.rpc.mock.calls.filter(
        ([name]) => name === 'staff_revoke_athlete_payment_approval',
      )
      expect(calls.map(([, args]) => args.p_flag_proof)).toEqual([true, false])
    } finally {
      await ctx.target.close()
    }
  })

  it('sin motivo o con un id inválido corta antes de tocar la base', async () => {
    const ctx = await setup()
    try {
      const shortReason = await call(
        ctx,
        'POST',
        `/api/athletes/admin/payment-orders/${ORDER}/cancel`,
        { reason: 'no' },
      )
      expect(shortReason.status).toBe(400)
      const badId = await call(ctx, 'POST', '/api/athletes/admin/payment-orders/nope/cancel', {
        reason: 'Orden duplicada',
      })
      expect(badId.status).toBe(400)
      expect(ctx.supabase.rpc.mock.calls.map(([name]) => name)).not.toContain(
        'staff_cancel_athlete_payment_order',
      )
    } finally {
      await ctx.target.close()
    }
  })

  it('una guarda de la RPC vuelve como 409 con su mensaje', async () => {
    const ctx = await setup({
      rpcResults: {
        staff_revoke_athlete_payment_approval: {
          data: null,
          error: {
            code: 'PLU36',
            message: 'El torneo de esta inscripción ya empezó: corregila desde la inscripción.',
          },
        },
      },
    })
    try {
      const result = await call(
        ctx,
        'POST',
        `/api/athletes/admin/payment-orders/${ORDER}/revoke-approval`,
        { reason: 'La plata nunca llegó' },
      )
      expect(result.status).toBe(409)
      expect(JSON.stringify(result.body)).toContain('ya empezó')
    } finally {
      await ctx.target.close()
    }
  })
})

describe('GET /api/athletes/admin/payment-orders/:orderId/review', () => {
  const context = (sha256) => ({
    order: {
      id: ORDER,
      concept: 'registration',
      status: 'validacion_manual',
      amount: 30000,
      currency: 'ARS',
      manualPaymentChannel: 'bank_transfer',
    },
    athlete: { id: 'a', fullName: 'Atleta Prueba' },
    event: {
      id: 'e',
      title: 'Torneo',
      slug: 'torneo',
      startsAt: '2027-12-30T12:00:00Z',
      bankTransferAlias: 'plu.torneo',
      bankTransferCbu: '0000003100000000000001',
      bankTransferHolder: 'PLU ARG',
      bankTransferProfileId: null,
    },
    proof: { bucket: 'athlete-payment-proofs', path: `${ORDER}/1-c.png`, sha256, bytes: 15 },
    duplicates: sha256 ? [{ source: 'athlete', orderId: OTHER, athleteName: 'Otra', flagged: true }] : [],
    history: { counts: { approved: 2, flagged: 1 }, recent: [] },
  })

  it('devuelve lo esperado al lado del comprobante, con la cuenta del evento', async () => {
    const ctx = await setup({
      rpcResults: { staff_athlete_payment_review_context: { data: context(SHA), error: null } },
    })
    try {
      const result = await call(ctx, 'GET', `/api/athletes/admin/payment-orders/${ORDER}/review`)
      expect(result.status, JSON.stringify(result.body)).toBe(200)
      expect(result.body.account).toMatchObject({ alias: 'plu.torneo', holder: 'PLU ARG' })
      expect(result.body.duplicates).toHaveLength(1)
      expect(result.body.proof).toEqual({ sha256: SHA, bytes: 15 })
      // Las columnas crudas del evento no salen: la cuenta ya viene resuelta.
      expect(result.body.event).not.toHaveProperty('bankTransferCbu')
      expect(ctx.supabase.download).not.toHaveBeenCalled()
    } finally {
      await ctx.target.close()
    }
  })

  it('sin huella todavía, la calcula bajando el archivo y relee los repetidos', async () => {
    let reads = 0
    const ctx = await setup({
      rpcResults: {
        staff_athlete_payment_review_context: () => {
          reads += 1
          return { data: context(reads === 1 ? null : SHA), error: null }
        },
        staff_record_payment_proof_fingerprint: { data: true, error: null },
      },
    })
    try {
      const result = await call(ctx, 'GET', `/api/athletes/admin/payment-orders/${ORDER}/review`)
      expect(result.status).toBe(200)
      expect(ctx.supabase.download).toHaveBeenCalledTimes(1)
      const [, args] = rpcCall(ctx, 'staff_record_payment_proof_fingerprint')
      expect(args.p_sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(args.p_bucket).toBe('athlete-payment-proofs')
      expect(reads).toBe(2)
      expect(result.body.duplicates).toHaveLength(1)
    } finally {
      await ctx.target.close()
    }
  })
})
