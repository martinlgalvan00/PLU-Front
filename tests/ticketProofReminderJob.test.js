import { describe, expect, it, vi } from 'vitest'
import { runTicketProofReminderJob } from '../server/jobs/ticketProofReminderJob.js'

const NOW = new Date('2026-12-13T12:00:00Z')

function order(id, minutesAgo, eventId = 'ev-1') {
  return {
    id,
    event_id: eventId,
    status: 'pendiente',
    reference: `TORD-${id}abcdef012345`,
    buyer_name: `Comprador ${id}`,
    amount: 20000,
    currency: 'ARS',
    manual_payment_channel: 'bank_transfer',
    payment_proof_uploaded_at: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(),
    event: { id: eventId, title: 'Pitbull Classic 2026', slug: 'pitbull-classic-2026' },
  }
}

/** Doble de supabase-js: registra los filtros de la consulta y devuelve `rows`. */
function clientWith(rows, { error = null } = {}) {
  const calls = []
  const builder = {
    select: (...args) => (calls.push(['select', ...args]), builder),
    eq: (...args) => (calls.push(['eq', ...args]), builder),
    lte: (...args) => (calls.push(['lte', ...args]), builder),
    gte: (...args) => (calls.push(['gte', ...args]), builder),
    order: (...args) => (calls.push(['order', ...args]), builder),
    limit: async (...args) => (calls.push(['limit', ...args]), { data: rows, error }),
  }
  return { client: { from: vi.fn(() => builder) }, calls }
}

const EMA = { id: 'u-ema', email: 'ema@plu.test', onEventTeam: true }

describe('recordatorio de fotos de transferencia sin aprobar', () => {
  it('busca fotos pendientes de entre 30 min y 48 h, sólo de transferencias', async () => {
    const { client, calls } = clientWith([])
    const result = await runTicketProofReminderJob({ client, now: NOW, send: vi.fn() })
    expect(result).toEqual({ orders: 0, sent: 0 })
    expect(client.from).toHaveBeenCalledWith('ticket_orders')
    expect(calls).toContainEqual(['eq', 'status', 'pendiente'])
    expect(calls).toContainEqual(['eq', 'manual_payment_channel', 'bank_transfer'])
    expect(calls).toContainEqual(['lte', 'payment_proof_uploaded_at', '2026-12-13T11:30:00.000Z'])
    expect(calls).toContainEqual(['gte', 'payment_proof_uploaded_at', '2026-12-11T12:00:00.000Z'])
  })

  it('manda un recordatorio por compra y persona, con la clave propia del recordatorio', async () => {
    const { client } = clientWith([order('a1', 40), order('b2', 95)])
    const send = vi.fn(async () => ({ status: 'sent' }))
    const listRecipients = vi.fn(async () => [EMA])
    const result = await runTicketProofReminderJob({
      client,
      now: NOW,
      send,
      listRecipients,
      appUrl: 'https://plu.test',
    })
    expect(result).toEqual({ orders: 2, requested: 2 })
    expect(send.mock.calls.map(([, input]) => input.idempotencyKey)).toEqual([
      'email:door-proof-reminder:a1:u-ema',
      'email:door-proof-reminder:b2:u-ema',
    ])
    expect(send.mock.calls[1][1].params.subject).toBe(
      'Sigue sin aprobar · Transferencia de Comprador b2 (hace 95 min)',
    )
    // Un evento: los destinatarios se leen una sola vez.
    expect(listRecipients).toHaveBeenCalledTimes(1)
  })

  it('una compra que falla no frena a las demás', async () => {
    const { client } = clientWith([order('a1', 40, 'ev-1'), order('b2', 40, 'ev-2')])
    const send = vi.fn(async () => ({ status: 'sent' }))
    const listRecipients = vi.fn(async (_prisma, eventId) => {
      if (eventId === 'ev-1') throw new Error('base caída')
      return [EMA]
    })
    const result = await runTicketProofReminderJob({ client, now: NOW, send, listRecipients })
    expect(result).toEqual({ orders: 2, requested: 1 })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('sin mail configurado no intenta mandar', async () => {
    const { client } = clientWith([order('a1', 40)])
    const result = await runTicketProofReminderJob({ client, now: NOW, env: {} })
    expect(result).toEqual({ orders: 1, sent: 0, skipped: 'mail_not_configured' })
  })

  it('si la consulta falla, el job falla (queda en job_runs)', async () => {
    const { client } = clientWith(null, { error: new Error('timeout') })
    await expect(runTicketProofReminderJob({ client, now: NOW, send: vi.fn() })).rejects.toThrow(
      'timeout',
    )
  })
})
