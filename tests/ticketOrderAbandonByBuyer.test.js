import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'
import { canSwitchTicketPaymentMethod } from '../src/services/ticketPassWatch.js'
import { createPrismaDouble } from './integration/helpers/staffSession.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * Cambiar el medio de pago desde la pestaña de la compra: la orden de
 * transferencia o efectivo sin comprobante se cancela (libera el cupo y no
 * queda duplicada en la Caja ni en la puerta). Mercado Pago no entra.
 */
const ORDER_ID = '22222222-2222-4222-8222-222222222222'
const TOKEN = 'a'.repeat(64)
// Una mutación desde el navegador lleva el origen y el header de mutación
// confiable (server/lib/security.js), como manda apiPost.
const BROWSER = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

function scriptedClient(order, { rpcError = null } = {}) {
  const rpc = vi.fn(async () =>
    rpcError ? { data: null, error: rpcError } : { data: { order: { ...order, status: 'cancelado' } }, error: null },
  )
  function builder() {
    const api = {
      select: () => api,
      eq: () => api,
      maybeSingle: () => Promise.resolve({ data: order, error: null }),
    }
    return api
  }
  return { rpc, from: () => builder() }
}

const open = (extra = {}) => ({
  id: ORDER_ID,
  provider: 'manual',
  status: 'pendiente',
  manual_payment_channel: 'bank_transfer',
  payment_proof_path: null,
  ...extra,
})

describe('abandonOrderForBuyer', () => {
  it('cancela la transferencia sin comprobante, sin motivo y como comprador', async () => {
    const client = scriptedClient(open())
    const result = await createSupabaseTicketRepository(client).abandonOrderForBuyer(ORDER_ID, TOKEN)
    expect(result).toEqual({ status: 'cancelado' })
    expect(client.rpc).toHaveBeenCalledWith('staff_cancel_ticket_order', {
      p_order_id: ORDER_ID,
      p_reason: null,
      p_actor: 'comprador:cambio-de-medio',
    })
  })

  it.each([
    ['con comprobante cargado', open({ payment_proof_path: 'proofs/x.jpg' })],
    ['de Mercado Pago', open({ provider: 'mercado_pago', manual_payment_channel: null })],
    ['ya acreditada', open({ status: 'aprobado' })],
    ['de Wise', open({ manual_payment_channel: 'wise_transfer' })],
  ])('no toca una compra %s', async (_label, order) => {
    const client = scriptedClient(order)
    await expect(
      createSupabaseTicketRepository(client).abandonOrderForBuyer(ORDER_ID, TOKEN),
    ).rejects.toMatchObject({ status: 409 })
    expect(client.rpc).not.toHaveBeenCalled()
  })

  it('si Finanzas la acreditó en el medio, responde que ya no se puede cambiar', async () => {
    const client = scriptedClient(open(), {
      rpcError: { message: 'Indicá el motivo: el comprador lo recibe por mail.', code: 'PLU01' },
    })
    await expect(
      createSupabaseTicketRepository(client).abandonOrderForBuyer(ORDER_ID, TOKEN),
    ).rejects.toMatchObject({ status: 409, message: expect.stringContaining('ya no se puede cambiar') })
  })

  it('una orden ya cancelada responde lo mismo sin volver a cancelar', async () => {
    const client = scriptedClient(open({ status: 'cancelado' }))
    const result = await createSupabaseTicketRepository(client).abandonOrderForBuyer(ORDER_ID, TOKEN)
    expect(result).toEqual({ status: 'cancelado' })
    expect(client.rpc).not.toHaveBeenCalled()
  })
})

describe('POST /api/tickets/orders/:orderId/abandon', () => {
  function appWith(abandonOrderForBuyer) {
    return createApp({
      prisma: createPrismaDouble([]),
      supabaseAdmin: null,
      ticketRepository: { abandonOrderForBuyer },
      env: { ...process.env, NODE_ENV: 'test' },
    })
  }

  it('sin el token de la compra no hace nada', async () => {
    const abandon = vi.fn()
    const server = listen(appWith(abandon))
    try {
      const response = await fetch(`${server.url}/api/tickets/orders/${ORDER_ID}/abandon`, {
        method: 'POST',
        headers: BROWSER,
        body: '{}',
      })
      expect(response.status).toBe(401)
      expect(abandon).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('con el token, cancela y devuelve el estado', async () => {
    const abandon = vi.fn(async () => ({ status: 'cancelado' }))
    const server = listen(appWith(abandon))
    try {
      const response = await fetch(`${server.url}/api/tickets/orders/${ORDER_ID}/abandon`, {
        method: 'POST',
        headers: { ...BROWSER, 'X-Order-Access-Token': TOKEN },
        body: '{}',
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ status: 'cancelado' })
      expect(abandon).toHaveBeenCalledWith(ORDER_ID, TOKEN)
    } finally {
      await server.close()
    }
  })
})

describe('canSwitchTicketPaymentMethod', () => {
  const order = {
    orderAccessToken: TOKEN,
    status: 'pendiente',
    manualPaymentChannel: 'cash_pitbull',
    paymentProofUploadedAt: null,
  }

  it('ofrece cambiar efectivo o transferencia sin comprobante', () => {
    expect(canSwitchTicketPaymentMethod(order)).toBe(true)
    expect(canSwitchTicketPaymentMethod({ ...order, manualPaymentChannel: 'bank_transfer' })).toBe(true)
  })

  it('no lo ofrece con comprobante, sin token, acreditada o por Mercado Pago', () => {
    expect(canSwitchTicketPaymentMethod({ ...order, paymentProofUploadedAt: '2026-12-12' })).toBe(false)
    expect(canSwitchTicketPaymentMethod({ ...order, orderAccessToken: null })).toBe(false)
    expect(canSwitchTicketPaymentMethod({ ...order, status: 'aprobado' })).toBe(false)
    expect(canSwitchTicketPaymentMethod({ ...order, manualPaymentChannel: null })).toBe(false)
  })
})
