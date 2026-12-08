import { describe, expect, it } from 'vitest'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'
import { fetchTicketOrderTrace } from '../server/modules/ticketing/ticketOrderTrace.js'

// Base sin 20271211 (sin `ticket_orders.needs_refund`): el panel de cobros del
// organizador y la traza de una orden se leen igual, sin esa marca.

const MISSING_REFUND = { data: null, error: { code: '42703', message: 'column ticket_orders.needs_refund does not exist' } }

function scriptedClient(answer) {
  const calls = []
  const client = {
    from(table) {
      const state = { table, columns: '' }
      const finish = () => {
        calls.push({ table, columns: state.columns })
        return Promise.resolve(answer(state))
      }
      const chain = {
        select(columns) {
          state.columns = columns
          return chain
        },
        eq: () => chain,
        in: () => chain,
        order: () => chain,
        limit: finish,
        maybeSingle: finish,
        then: (resolve, reject) => finish().then(resolve, reject),
      }
      return chain
    },
  }
  return { client, calls }
}

const answerWithoutRefundColumn = (row) => (state) => {
  if (/needs_refund|refund_flagged_at/.test(state.columns)) return MISSING_REFUND
  if (state.table === 'ticket_orders') return { data: row, error: null }
  return { data: [], error: null }
}

describe('órdenes de entradas sin la columna needs_refund', () => {
  it('el listado del evento conserva el rótulo de cortesía en vez de responder 500', async () => {
    const order = { id: 'o1', status: 'aprobado', courtesy_label: 'Invitado especial', reference: 'TORD-1' }
    const { client, calls } = scriptedClient(answerWithoutRefundColumn([order]))
    const rows = await createSupabaseTicketRepository(client).listOrdersForEvent('evt-1')
    expect(rows).toHaveLength(1)
    const used = calls.at(-1).columns
    expect(used).toContain('courtesy_label')
    expect(used).not.toContain('needs_refund')
  })

  it('la traza de una orden se arma sin el hito de reembolso', async () => {
    const order = { id: 'o1', event_id: 'evt-1', status: 'aprobado', reference: 'TORD-1', event: { slug: 'x', title: 'X' } }
    const { client, calls } = scriptedClient(answerWithoutRefundColumn(order))
    const result = await fetchTicketOrderTrace(client, 'o1')
    expect(result).not.toBeNull()
    const orderReads = calls.filter((call) => call.table === 'ticket_orders')
    expect(orderReads.at(-1).columns).not.toContain('needs_refund')
  })
})
